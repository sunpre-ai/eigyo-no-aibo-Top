const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function setup(tab='cases'){
  const ctx=vm.createContext({tab,document:{addEventListener(){}},window:{}});
  vm.runInContext(fs.readFileSync('app/quote-order-link.js','utf8'),ctx);
  return ctx.window.aiboQuoteOrderLink;
}
const item=(id,props={})=>({id,customer:'架空建設㈱',site:'架空町１号地',sales:'甲',source:'見積',outcome:'見積',...props});
const a=item('a',{receiptNumber:'1001',receivedDate:'2026-10-01',quoteDeadline:'2026-10-12'});
const b=item('b',{receiptNumber:'1002',site:'架空町 1号地',activity:{unread:true},stage:'入力完了'});
const show=p=>'<button data-case="'+p.id+'">開く</button>';
test('同名の別受付を一組に表示し、日付・期限・未確認の印・双方の案件IDを保つ',()=>{
  const api=setup(),other=item('x',{site:'架空町2号地'}),ps=[a,other,b],source=JSON.stringify(ps);
  const groups=api.caseGroups(ps);
  assert.equal(groups.length,2);
  assert.equal(groups[1][0],other);
  const card=api.caseGroup(groups[0],show);
  assert.match(card,/同名 2件.*1001.*2026-10-01.*2026-10-12.*1002.*入力完了.*変更あり/);
  assert.match(card,/data-case="a".*data-case="b"/);
  const row=api.caseGroup(groups[0],show,'<thead></thead>');
  assert.match(row,/^<tr><td colspan="6"><details.*<thead>.*data-case="a".*data-case="b"/);
  assert.equal(api.caseGroup(groups[1],show),show(other));
  assert.equal(source,JSON.stringify(ps));
});
test('別会社・別営業・異なる商談結果・空欄・他タブは別々に保つ',()=>{
  for(const diff of [{customer:'別会社'},{sales:'乙'},{outcome:'失注'},{customer:''},{sales:''},{site:''},{id:''},{cancelled:true}])
    assert.equal(setup().caseGroups([a,item('x',diff)]).length,2);
  assert.equal(setup('quotes').caseGroups([a,b]).length,2);
});
test('支店表記を含む受注は未連携の一組だけ比較し、紐付けを作らない',()=>{
  const api=setup(),q={...a,outcome:'受注'},o={...b,outcome:'受注',source:'データ',customer:a.customer+'・西支店'};
  const groups=api.caseGroups([o,q]);
  assert.equal(groups.length,1);
  assert.match(api.caseGroup(groups[0],show),/西支店.*未連携/);
  assert.equal(q.linkedId,undefined);
  for(const d of [{quoteOrigin:{id:'x'}},{source:'見積'},{sales:'乙'},{archived:true},{customer:'別会社・西支店'}])
    assert.equal(api.caseGroups([q,{...o,...d}]).length,2);
  assert.equal(api.caseGroups([q,o,{...o,id:'y',customer:a.customer+'・東支店'}]).length,3);
});
test('同名の控えと現行記録の売上状態を別々に表示し、特殊文字を無害化する',()=>{
  const api=setup(),o=item('o',{site:'<棟>',outcome:'受注',source:'データ'}),p={...o,id:'p',archived:true,salesRecorded:true};
  const html=api.caseGroup(api.caseGroups([o,p])[0],show,'',true);
  assert.match(html,/&lt;棟&gt;.*売上未確認.*受注の控え.*売上済/);
  assert.doesNotMatch(html,/<棟>/);
  assert.equal(api.origin({...o,quoteOrderDetection:{},quoteOrigin:{site:o.site}}),'');
});