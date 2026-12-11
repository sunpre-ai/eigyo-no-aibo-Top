const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const html=require('node:fs').readFileSync('app/index.html','utf8');
function fixture(){
  const slots=[{dataset:{quoteHistory:'a',full:'0'}},{dataset:{quoteHistory:'b',full:'1'}}];
  const requests=[];
  const context=vm.createContext({
    data:{projects:[{id:'a'},{id:'b'}],quoteHistoryDeferred:true},
    tab:'quotes',token:'test',previewSelection:null,scope:'初回',
    document:{querySelectorAll:()=>slots,addEventListener(){}},
    rpc:(...args)=>new Promise((resolve,reject)=>requests.push({args,resolve,reject})),
    customerMistakeHistory:(p,full)=>p.id+full,
  });
  vm.runInContext('function pwaDisplayScope(){return scope;}\n'+html.slice(html.indexOf('const quoteHistoryRequests='),html.indexOf('function customerMistakeHistory(')),context);
  return {slots,requests,context,load:()=>context.loadQuoteHistory(context.data,context.scope)};
}
test('複数の注意欄を一度の通信で更新し、選んだ担当と役割を維持する',async()=>{
  const {context,slots,requests,load}=fixture();
  context.previewSelection={alias:'役',role:'営業'};
  const first=load();await load();
  assert.equal(requests.length,1);
  assert.deepEqual(requests[0].args,['getDashboardView','test','quotes','quote-history-v1','役','営業']);
  requests[0].resolve({customerMistakeHistory:[]});await first;
  assert.equal(context.data.quoteHistoryDeferred,false);
  assert.deepEqual(slots.map(s=>s.outerHTML),['afalse','btrue']);
});
test('画面更新や役割変更後の遅い応答は破棄する',async()=>{
  for(const change of [c=>c.scope='次',c=>c.data={...c.data},c=>c.tab='home']){
    const {context,slots,requests,load}=fixture();
    const first=load();change(context);
    requests[0].resolve({customerMistakeHistory:[{}]});await first;
    assert.equal(context.data.customerMistakeHistory,undefined);
    assert.ok(slots.every(s=>!s.outerHTML));
  }
});
test('通信失敗は再試行でき、事例なしと混同しない',async()=>{
  const {context,slots,requests,load}=fixture();
  const first=load();requests[0].reject(Error());await first;
  assert.ok(slots.every(s=>s.innerHTML.includes('再試行')));
  assert.ok(context.data.quoteHistoryDeferred);
  const retry=load();requests[1].resolve({customerMistakeHistory:[]});await retry;
  assert.equal(context.data.quoteHistoryDeferred,false);
});
