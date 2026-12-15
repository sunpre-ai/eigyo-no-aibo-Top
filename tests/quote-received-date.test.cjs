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
test('アプリ採番時は受付日の変更だけ残し、旧APIの手入力・Excel採番表示も維持する',()=>{
  const {env}=setup();
  assert.match(env.salesQuoteEntryPanel(),/name="receiptNumber"/);
  env.data.quoteBoard={autoReceiptNumbers:true};
  const panel=env.salesQuoteEntryPanel();
  assert.match(panel,/受付番号は登録時に自動で発行します/);
  assert.match(panel,/受付日を変更する/);
  assert.doesNotMatch(panel,/受付番号を変更|name="receiptNumber"|Excel/);
  env.data.quoteBoard={excelReceiptNumbers:true};
  assert.match(env.salesQuoteEntryPanel(),/受付番号はExcel/);
});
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
test('見積の登録時は候補を押さなくてもプレビューどおりに姓名を区切る',()=>{
  const {env}=setup();
  for(const expected of ['山田 太郎邸','佐藤 健','林 明子様邸','森 一郎','森田 翔様','長谷川 健','佐々木 太郎','五十嵐 美咲邸','勅使河原 翔邸','髙木 健一邸','吉田 𠮷郎邸']) {
    const raw=expected.replace(' ','');
    assert.equal(env.quoteSiteSpacing(raw),expected);
    assert.ok(env.quoteNameChoices(raw).includes('<strong>'+expected+'</strong>'));
    assert.equal(env.quoteSiteSpacing(expected),expected);
    assert.equal(env.quoteSiteSpacing(raw,true),raw);
    assert.ok(env.quoteNameChoices(raw,true).includes('<strong>'+raw+'</strong>'));
  }
  assert.equal(env.quoteSiteSpacing('  森　 田翔様  '),'森 田翔様');
});
test('姓のみ・物件名・記号混じり・区切りが不明な表記を自動変更しない',()=>{
  const {env}=setup();
  for(const name of ['佐々木邸','小野寺様邸','勅使河原邸','五十嵐','小林邸','山田建設','山田邸新築','田中工務店','南倉庫','森田第二工場','駅前南棟','第六号地','あおい邸','林太郎・花子邸','山田太郎A棟','山田花子邸改修工事','東広島','森田公民館','山田商会','田中南棟','山本第一']) {
    assert.equal(env.quoteSiteSpacing(name),name);
  }
});
test('変換中の候補を隠し、区切らない指定は同じ下書きの同じ現場名だけに適用する',()=>{
  const {handlers,env}=setup();
  const box={},form={querySelector:()=>box};
  const target={name:'site',value:'山田太郎邸',closest:()=>form,matches:s=>s.includes('"site"'),focus(){}};
  form.elements={site:target};
  handlers.input({type:'input',target,isComposing:true});
  assert.equal(box.innerHTML,'');
  handlers.compositionend({type:'compositionend',target});
  assert.match(box.innerHTML,/<strong>山田 太郎邸</);
  const keep={form,hasAttribute:k=>k==='data-quote-keep'};
  handlers.click({target:{closest:s=>s.includes('data-quote-keep')?keep:null}});
  assert.match(env.salesQuoteEntryPanel(),/<strong>山田太郎邸</);
  target.value='田中太郎様';
  handlers.input({type:'input',target});
  target.value='山田太郎邸';
  handlers.input({type:'input',target});
  assert.match(env.salesQuoteEntryPanel(),/<strong>山田 太郎邸</);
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
