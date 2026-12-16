const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('app/index.html','utf8');
function fixture(){
  const p={id:'Q1',source:'見積',customer:'架空社',site:'テスト邸',outcome:'失注',sales:'甲',stage:'見積書提出',
    receiptNumber:'0012',quoteVersion:2,quoteLostDate:'2026-12-10',quoteLostReason:'<script>',quoteLossRevision:'rev'};
  const calls=[],c=vm.createContext({data:{projects:[p],user:{roles:['営業'],alias:'甲'}},role:'営業',
    token:'t',selected:p.id,previewSelection:null,pwaLoadedView:{},pwaViewKey:()=>c.selected,escape:s=>String(s).replace(/</g,'&lt;'),
    rpc:async(...args)=>{calls.push(args);return {saved:true,message:'完了'};},load:async()=>{},message:s=>c.notice=s});
  vm.runInContext(html.match(/^function canSales\(p\).*$/m)[0],c);
  vm.runInContext(html.slice(html.indexOf('function quoteLossRecord('),html.indexOf('function quoteExclusionBadge(')),c);
  const form={isConnected:true,dataset:{restoreQuote:p.id,revision:'rev'},elements:{confirm:{checked:true}}};
  return {p,c,form,calls};
}
test('失注詳細は会社・現場・受付番号・失注理由と確認欄を表示し、担当外には復活操作を出さない',()=>{
 const {p,c}=fixture(),view=c.quoteLossPanel(p);
 for(const text of ['架空社','テスト邸','0012','見積書提出','見積に戻す','name="confirm" required'])assert.ok(view.includes(text));
 assert.doesNotMatch(view,/<script>/);
 for(const extra of [{linkedId:'O'},{sales:'乙'},{archived:true},{cancelled:true},{quoteLossRevision:''},{sourceMissing:true}])
   assert.doesNotMatch(c.quoteLossPanel({...p,...extra}),/data-restore-quote/);
 c.pwaLoadedView.preparedDetail=true;
 assert.match(c.quoteLossPanel(p),/data-check-loss/);
 assert.doesNotMatch(c.quoteLossPanel(p),/data-restore-quote/);
 c.pwaLoadedView={};c.role='CAD';assert.doesNotMatch(c.quoteLossPanel(p),/data-restore-quote/);
 c.role='営業';c.data.readOnlyReview=true;assert.doesNotMatch(c.quoteLossPanel(p),/data-restore-quote/);
});
test('対象と版を照合してから復活し、見積一覧を再取得する',async()=>{
 const {c,form,calls}=fixture();
 await c.restoreLostQuote(form);
 assert.equal(JSON.stringify(calls),JSON.stringify([['restoreQuoteLoss','t','Q1',{confirm:true,revision:'rev'},2]]));
 assert.equal(c.tab,'cases');assert.equal(c.filter,'見積');assert.equal(c.selected,'');assert.equal(c.notice,'完了');
});
test('未確認・表示切替・古い控え・失注変更のときは送信しない',async()=>{
 for(const change of [f=>f.form.elements.confirm.checked=false,f=>f.c.selected='Q2',f=>f.p.outcome='受注',
    f=>f.p.quoteLossRevision='new',f=>f.c.pwaLoadedView.preparedDetail=true,f=>f.form.isConnected=false]){
   const f=fixture();change(f);await assert.rejects(f.c.restoreLostQuote(f.form));assert.equal(f.calls.length,0);
 }
});
