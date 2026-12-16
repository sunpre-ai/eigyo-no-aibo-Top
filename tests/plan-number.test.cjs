const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const html=require('node:fs').readFileSync('app/index.html','utf8');
test('再見積の受付番号を版別に表示し、CADには金額を出さない',()=>{
 const c=vm.createContext({role:'CAD',data:{},escape:String,canSales:()=>false,canRequestRequote:()=>false,quoteRequestInfo:()=>''});
 vm.runInContext(html.match(/^function quoteRevisionPanel\(p\).*$/m)[0],c);
 const p={source:'見積',receiptNumber:'9444',quoteVersions:[{number:1,label:'初回見積',receiptNumber:'9111',amount:50000},{number:2,label:'再見積1回目'}]};
 const view=c.quoteRevisionPanel(p);
 assert.match(view,/初回見積 ｜ 受付番号 9111/);
 assert.match(view,/再見積1回目 ｜ 受付番号 9444/);
 assert.doesNotMatch(view,/金額：|50,000|data-requote/);
 c.role='管理者';c.canRequestRequote=()=>true;
 assert.match(c.quoteRevisionPanel(p),/新しい受付番号を発行/);
});
test('再見積の保存後は新しい物件を選択し、再取得が失敗しても再登録させない',async()=>{
 let ctx;
 const run=vm.runInNewContext('(async (f,v)=>{'+html.slice(html.indexOf('if(f.dataset.requote){'),html.indexOf('if(f.dataset.quoteSubmit){'))+'})',
  ctx={token:'t',selected:'old',rpc:async()=>({id:'new',receiptNumber:'9444'}),load:async()=>{},message:s=>ctx.notice=s});
 const form={dataset:{requote:'old'},querySelectorAll:()=>[]},v=new Proxy({}, {get:()=>({value:'1'})});
 await run(form,v);assert.equal(ctx.selected,'new');assert.match(ctx.notice,/9444/);
 ctx.load=async()=>{throw Error('再読込失敗')};await run(form,v);
 assert.match(ctx.notice,/9444.*再登録せず/);
});
