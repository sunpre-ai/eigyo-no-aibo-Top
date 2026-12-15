const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('app/index.html','utf8');
const source=html.slice(html.indexOf('let quoteAssignmentRevision='),html.indexOf('},true);',html.indexOf('let quoteAssignmentRevision='))+9);

function setup(){
  const reads=[],writes=[],messages=[],selects=[];
  const results={contains:()=>false,querySelector:()=>null,querySelectorAll:()=>selects};
  let submit;
  const snapshot=cad=>({activeRole:'CAD',user:{alias:'担'},quoteBoard:{rows:[]},projects:[{id:'p',cad}]});
  const ctx=vm.createContext({
    data:snapshot(''),role:'CAD',token:'test',selected:'',tab:'quotes',busy:false,
    pwaDashboardRead:0,pwaViewKey:()=>ctx.tab,quoteTagsSaving:new Set(),quoteListCalendar:null,
    window:{addEventListener(){}},document:{addEventListener:(type,fn)=>{submit=fn;}},
    task:async fn=>{ctx.busy=true;try{await fn()}catch(e){ctx.error=e}finally{ctx.busy=false}},
    message:s=>messages.push(s),$:()=>results,
    rpc:async(...args)=>{writes.push(args);return {saved:true,changed:true,cad:args[3].cad}},
    pwaReadDashboard:()=>new Promise((resolve,reject)=>reads.push({resolve,reject})),
    visible:()=>ctx.data.projects,quoteBoardProjects:p=>p,
    renderQuoteListRows:rows=>({html:rows[0].cad,count:rows.length})
  });
  vm.runInContext(source,ctx);
  ctx.applyQuoteCadAssignment=(form,id,cad)=>{ctx.data.projects[0].cad=cad;return true};
  async function save(cad){
    const form={dataset:{quoteAssignment:'p'},matches:()=>true,hasAttribute:()=>true,closest:()=>true,
      elements:{cad:{value:cad,selectedOptions:[{dataset:{cadCode:'Z'}}]},
        expected:{value:JSON.stringify({cad:ctx.data.projects[0].cad,sales:'営',version:1})}}};
    submit({target:form,preventDefault(){},stopImmediatePropagation(){}});
    await tick();
  }
  return {ctx,save,writes,reads,results,selects,messages,snapshot};
}
const tick=()=>new Promise(r=>setImmediate(r));
test('保存の成功で操作を戻し、連続保存の古い一覧は採用しない',async()=>{
  const f=setup();
  await f.save('甲');
  assert.equal(f.ctx.busy,false);
  assert.equal(f.ctx.data.projects[0].cad,'甲');
  assert.equal(f.reads.length,1);
  await f.save('乙');
  assert.equal(f.writes[1][4].cad,'甲');
  f.reads[1].resolve({snapshot:f.snapshot('乙')});await tick();
  f.reads[0].resolve({snapshot:f.snapshot('甲')});await tick();
  assert.equal(f.results.innerHTML,'乙');
  assert.equal(f.ctx.data.projects[0].cad,'乙');
});
test('選択途中・画面切替・別セッション・ほかの保存中の再描画を防ぐ',async()=>{
  for(const change of [f=>f.selects.push({elements:{cad:{value:'乙'},expected:{value:'{"cad":""}'}}}),
    f=>f.ctx.tab='home', f=>f.ctx.token='other',f=>f.ctx.busy=true,f=>f.ctx.pwaDashboardRead++]){
    const f=setup();await f.save('甲');change(f);
    f.reads[0].resolve({snapshot:f.snapshot('甲')});await tick();
    assert.equal(f.results.innerHTML,undefined);
  }
});
test('担当の保存失敗と保存後の再取得失敗を区別し、再送しない',async()=>{
  const f=setup();
  f.ctx.rpc=async()=>({saved:false});
  await f.save('甲');
  assert.match(f.ctx.error.message,/保存結果/);
  assert.equal(f.ctx.data.projects[0].cad,'');
  assert.equal(f.reads.length,0);
  const g=setup();await g.save('乙');g.reads[0].reject(Error());await tick();
  assert.equal(g.writes.length,1);
  assert.equal(g.ctx.data.projects[0].cad,'乙');
  assert.match(g.messages.at(-1),/保存済み/);
});
test('保存結果が届く前に担当を変えず、別の画面に戻ったら反映しない',async()=>{
  const f=setup();
  let finish;
  f.ctx.rpc=()=>new Promise(resolve=>{finish=resolve});
  await f.save('甲');
  assert.equal(f.ctx.busy,true);
  assert.equal(f.ctx.data.projects[0].cad,'');
  f.ctx.tab='home';
  finish({saved:true,changed:true,cad:'甲'});await tick();
  assert.equal(f.ctx.data.projects[0].cad,'');
  assert.equal(f.reads.length,0);
});
