const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const html=require('node:fs').readFileSync('app/claims.html','utf8');
function functions(...names) {
  return names.map(name=>{
    const start=html.indexOf('function '+name+'(');
    assert.ok(start>=0,name);
    return html.slice(start,html.indexOf('\n}',start)+2);
  }).join('\n');
}
test('邸別明細は確認済み別名と工務店の組で照合し、別号地や曖昧な紐付けを防ぐ',()=>{
  const rows=[{id:1,site:'工務店 ／ 試験邸',aliases:['工務店 ／ ３丁目１号地']},
    {id:2,site:'工務店 ／ 3丁目2号地'}];
  const data={originalRows:rows, autoStock:{}, reports:[], builderName:s=>s, no:r=>'明細'+r.id,
    siteCatalog:[['明細1','材A'],['明細2','材B']]};
  vm.runInNewContext(functions('companyKey','siteParts','materialKey','checkSite','forSite','stockMatches')+
    '\n'+html.match(/^function searchKey.*$/m)[0],data);
  data.draft={site:'工務店 ／ 3丁目 1号地',mat:[['材',1,1,'本','','明細1 A']]};
  assert.equal(data.forSite()[0][1],'材A');
  assert.ok(data.stockMatches(data.draft));
  data.draft.site='工務店 ／ 3丁目2号地';
  assert.equal(data.forSite()[0][1],'材B');
  assert.ok(!data.stockMatches(data.draft));
  assert.equal(data.checkSite({site:'ほか ／ 試験邸'}),null);
  rows.push({id:3,site:'工務店 ／ 試験様邸'});
  assert.equal(data.checkSite({site:'工務店 ／ 試験邸'}),null);
  const stock={id:1000010,site:'試験 ／ 東邸',date:'2026-12-01',salesName:'営業A',lines:[['明細1000010','候補']]};
  data.autoStock[200]=stock;
  data.draft={...stock,id:200,mat:[]};
  assert.equal(data.forSite()[0][1],'候補');
  for(const change of [{id:201},{site:'試験 ／ 西邸'},{salesName:'営業B'},{date:'2026-12-03'}]){
    assert.equal(data.checkSite({...data.draft,...change}),null);
  }
  data.autoStock[200]=null;
  assert.equal(data.forSite().length,0);
});
test('候補は直近から表示し、選択した過去月と表示中の月を保持、印刷は発生日順',()=>{
  const data={month:0,periods:[['','2026-10-01']],selected:new Set([1]),multiPrint:true,
    printMonthLimit:2,monthName:k=>k,printRow:r=>r.date, costChoices:[],no:r=>r.id,
    incidentDetail:()=>'',sum:()=>0,materialAmount:()=>'',reports:
    ['2026-03-01','2027-01-09','2026-10-30','2026-12-24','2026-01-01','2027-01-03']
      .map((date,i)=>({date,id:i+1,mat:[]}))};
  vm.runInNewContext(functions('printData','printMonths','candidateRows','printSelectionList'),data);
  const all=data.printData();
  const shown=data.candidateRows(all);
  assert.deepEqual(Array.from(shown,x=>x.id),[1,3,4,6,2]);
  const out=data.printSelectionList(shown);
  assert.deepEqual(Array.from(out.matchAll(/data-batch="([^"]+)"/g),m=>m[1]),['2027-01','2026-12','2026-10','2026-03']);
  assert.ok(out.indexOf('2027-01-03')<out.indexOf('2027-01-09'));
  assert.deepEqual(Array.from(all,x=>x.id),[5,1,3,4,6,2]);
  data.printMonthLimit+=3;
  assert.equal(data.candidateRows(all).length,6);
});
