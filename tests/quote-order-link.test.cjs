const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function setup(role='営業',extra={}){const ctx=vm.createContext({window:{},document:{addEventListener(){}},data:{user:{alias:'A'},...extra},role});vm.runInContext(fs.readFileSync('app/quote-order-link.js','utf8'),ctx);return ctx.window.aiboQuoteOrderLink;}
test('担当営業と管理者だけに紐付け入口を出し、CADと閲覧画面を変更しない',()=>{
 const p={id:'q1',source:'見積',sales:'A',outcome:'見積'};assert.match(setup().panel(p),/data-quote-order-open="q1"/);assert.match(setup('管理者').panel({...p,sales:'B'}),/紐付ける/);assert.equal(setup().panel({...p,sales:'B'}),'');assert.equal(setup('CAD').panel(p),'');assert.equal(setup('営業',{adminPreview:{}}).panel(p),'');assert.equal(setup('管理者',{readOnlyReview:true}).panel(p),'');assert.equal(setup().panel({...p,archived:true}),'');
});
test('旧名と現在名を表示し、HTMLを実行せず、元の履歴・実績の保持を案内する',()=>{
 const api=setup(),p={id:'o1',site:'正式名<script>',quoteOrigin:{site:'旧名<img>',receiptNumber:'<123>'}};
 const html=api.origin(p);assert.match(html,/旧名&lt;img&gt;/);assert.match(html,/正式名&lt;script&gt;/);assert.match(html,/CAD実績/);assert.equal(api.origin({}),'');assert.match(api.searchPanel([p]),/旧名・現在名/);
});
test('新しい読取と保存を分離し、同一物件の確認を必須にする',()=>{
 const js=fs.readFileSync('app/quote-order-link.js','utf8'),config=fs.readFileSync('app/configuration.js','utf8');assert.match(config,/"getQuoteOrderLinkOptions"/);assert.doesNotMatch(config,/"saveQuoteOrderLink"/);assert.match(js,/name="confirmed" required/);assert.match(js,/form\)\.onsubmit|querySelector\('form'\)\.onsubmit/);assert.match(js,/rpc\('saveQuoteOrderLink'/);
});
