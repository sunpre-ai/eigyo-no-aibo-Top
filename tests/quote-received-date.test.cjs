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
test('漢字の姓名に半角区切りの候補を用意し、姓だけの邸名や記号入りの現場はそのままにする',()=>{
  const {env}=setup();
  for(const name of ['山田 太郎邸','林 明子様邸','長谷川 健','佐々木 太郎']) {
    assert.ok(env.quoteNameChoices(name.replace(' ','')).includes('data-quote-split="'+name+'"'));
    assert.equal(env.quoteSiteSpacing(name.replace(' ','　')),name);
    assert.equal(env.quoteSiteSpacing(name),name);
  }
  for(const v of ['山下邸','試験物件','第二倉庫','山田様邸','東棟A-1','あおい邸','<山田>','山田 太郎邸']){
    assert.equal(env.quoteNameChoices(v),'');
    assert.equal(env.quoteSiteSpacing(v),v);
  }
});
test('平屋スタンプは既存の階数に連動し、未選択や未確定では点灯しない',()=>{
  const {env}=setup();
  for(const v of ['平屋','平屋建','平屋建て','１階建て','1階建','1F','１Ｆ','1f']) assert.equal(env.quoteFlatFloor(v),true);
  for(const v of ['','2階建て','平屋か未定']) assert.equal(env.quoteFlatFloor(v),false);
  vm.runInContext("salesQuoteDraft.floor='平屋'",env);
  assert.match(env.salesQuoteEntryPanel(),/data-quote-flat aria-pressed="true"/);
});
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
