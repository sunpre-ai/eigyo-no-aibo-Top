const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = require('node:fs').readFileSync('app/index.html','utf8');
const start = html.indexOf('let salesQuoteDraft');
function setup() {
  const handlers = {};
  const env = vm.createContext({
    role:'営業',token:'test',crypto:require('node:crypto'),escape:String,canSales:()=>true,
    document:{addEventListener(k,fn){ handlers[k]=fn; }},
    data:{user:{alias:'甲',name:'架空営業'},today:'2026-12-14'}
  });
  vm.runInContext(html.slice(start,html.indexOf('</script>',start)),env);
  assert.match(env.salesQuoteEntryPanel(),/data-quote-received-date>2026-12-14</);
  return {handlers,env};
}
test('受付日を戻してから再度進めても、表示と期限の下限をそろえて入力済み期限を維持する',()=>{
  const {handlers,env}=setup();
  const label={}, deadline={value:'2026-12-11'};
  const form={elements:{deadline},querySelector:()=>label};
  for(const [type,value] of [['input','2026-12-10'],['change','2026-12-13'],['input','']]){
    handlers[type]({type,target:{name:'receivedDate',value,closest:()=>form}});
    assert.equal(label.textContent,value);
    assert.equal(deadline.min,value);
    assert.equal(deadline.value,'2026-12-11');
    assert.ok(env.salesQuoteEntryPanel().includes('required min="'+value+'"'));
  }
});
test('折りたたんだ受付項目に不備があるときだけ該当欄を開く',()=>{
  const {handlers}=setup();
  const section={open:false};
  handlers.invalid({target:{closest:()=>null}});
  assert.equal(section.open,false);
  handlers.invalid({target:{closest:s=>s==='#sales-quote-entry-form details'?section:null}});
  assert.equal(section.open,true);
});
