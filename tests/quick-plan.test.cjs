const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const html=require('node:fs').readFileSync('app/index.html','utf8');
function setup(){
 const p={id:'Q-demo',customer:'架空社',site:'架空邸',sales:'営',cad:'図',source:'見積',outcome:'見積',quoteVersion:1};
 const calls=[],button={isConnected:true,dataset:{nextPlan:p.id,planVersion:'1'}};
 const form={dataset:{quickQuote:p.id},entries:()=>Object.entries({note:'',cad:'図',deadline:'2026-12-23',floor:'',area:'',spec:'',drawing:''})};
 const c=vm.createContext({window:{},document:{addEventListener(){}},FormData:class {constructor(f){return f.entries()}},
  tab:'quotes',token:'t',role:'営業',escape:String,visible:()=>[p],quoteBoardProjects:ps=>ps,
  data:{today:'2026-12-16',user:{alias:'営',roles:['営業']},quoteBoard:{autoReceiptNumbers:true}},
  rpc:async(...args)=>{calls.push(args);return {id:'new',receiptNumber:'9345'}},load:async()=>{},message:s=>c.notice=s});
 for(const k of ['canSales','canRequestRequote'])vm.runInContext(html.split('\n').find(l=>l.startsWith('function '+k+'(')),c);
 vm.runInContext(html.slice(html.indexOf('function nextQuotePlanLabel('),html.indexOf("document.addEventListener('toggle'",html.indexOf('function nextQuotePlanLabel('))),c);
 return {c,p,form,button,calls};
}
test('見積用から次の版を表示し、開くだけでは受付しない',()=>{
 const {c,p,calls}=setup();
 for(const [v,next] of [[1,'②'],[2,'③'],[3,'④'],[4,'⑤'],[5,'⑥'],[20,'21']]){
  assert.ok(c.quickQuoteButton(p,v).includes('プラン'+next+'で受付'));
  assert.match(c.quickQuotePanel(p,v),/新しい番号で受付/);
 }
 assert.equal(calls.length,0);
});
test('他の営業・閲覧者・削除・失注・受注・古い版では再見積に進めない',async()=>{
 const {c,p,form,button,calls}=setup();
 for(const extra of [{sales:'別'},{outcome:'失注'},{outcome:'受注'},{archived:true},{cancelled:true},{linkedId:'D'}])
  assert.equal(c.quickQuoteButton({...p,...extra},1),'');
 for(const key of ['adminPreview','readOnlyReview']){
  c.data[key]=true;assert.equal(c.quickQuoteButton(p,1),'');delete c.data[key];
 }
 c.data.quoteBoard.trash={[p.id]:{deleted:true}};assert.equal(c.quickQuoteButton(p,1),'');delete c.data.quoteBoard.trash;
 c.role='CAD';assert.equal(c.quickQuoteButton(p,1),'');
 c.role='管理者';assert.match(c.quickQuoteButton(p,1),/プラン②/);
 p.quoteVersion=2;await assert.rejects(c.saveQuickQuote(form,button),/状態が変わり/);
 assert.equal(calls.length,0);
});
test('同じ案件IDと現在の版を渡し、受付番号は保存応答だけを使う',async()=>{
 const {c,p,form,button,calls}=setup();
 p.quoteVersion=4;button.dataset.planVersion='4';
 c.load=async()=>{throw Error('更新失敗')};await c.saveQuickQuote(form,button);
 const [method,token,id,input,version]=calls[0];
 assert.equal(method,'requestRequote');assert.equal(id,p.id);assert.equal(version,4);
 assert.equal(input.note,'プラン⑤');assert.equal(input.receiptNumber,undefined);
 assert.equal(button.disabled,true);assert.match(c.notice,/9345.*再登録せず/);
});
