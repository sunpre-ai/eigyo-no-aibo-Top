const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const html = require('node:fs').readFileSync('app/index.html','utf8');
const source = html.slice(html.indexOf('function receiptActions()'), html.indexOf('function paint(html)',html.indexOf('function receiptActions()')));
const base = 'https://docs.google.com/spreadsheets/d/test_book-1/';
const links = {alias:'a',manage:base+'edit?gid=42#gid=42',print:base+'export?format=pdf&gid=42&portrait=true'};
const render = (values=links,extra={},previewSelection=null) => vm.runInNewContext(source+'receiptActions()',{
  data:{user:{alias:'a'},quoteBoard:{receiptLinks:values},...extra},previewSelection,esc:s=>s.replaceAll('&','&amp;')
});
test('専用の受付票は本人だけにアプリ内ボタンを出し、代理表示や閲覧用には出さない',()=>{
  const app={inApp:true,alias:'a'};
  assert.match(render(app),/data-receipts="print".*data-receipts="manage"/);
  assert.doesNotMatch(render(app),/href|https:/);
  for(const extra of [{user:{alias:'b'}},{adminPreview:{}},{readOnlyReview:true}]) assert.equal(render(app,extra),'');
  assert.equal(render(app,{},{}),'');
});
test('印刷は専用のA4縦で表示項目だけを使い、受付順と文字の安全性を維持する',()=>{
  const src=require('node:fs').readFileSync('app/quote-receipts.js','utf8');
  const ctx=vm.createContext({});
  vm.runInContext(src,ctx);
  const rows=Array.from({length:10},(_,i)=>({number:'番号'+i,site:'<試験>',received:'本日',customer:'架空',deadline:'1/8',other:'非表示'}));
  const page=ctx.quoteReceiptDocument(rows,s=>s.replaceAll('<','&lt;'));
  assert.match(page,/@page\{size:A4 portrait/);
  assert.equal((page.match(/<article>/g)||[]).length,10);
  assert.match(page,/番号0.*&lt;試験>.*番号9/);
  assert.doesNotMatch(page,/非表示|<試験>|<button/);
});
test('本人の見積見出しから印刷と管理を別タブに開く',()=>{
  const out=render();
  assert.match(out,/受付票を印刷/);
  assert.match(out,/受付票を管理/);
  assert.equal((out.match(/target="_blank" rel="noopener noreferrer"/g)||[]).length,2);
  assert.ok(out.includes(links.print.replaceAll('&','&amp;')) && out.includes(links.manage));
});
test('旧版、他人、画面確認、異なる台帳、危険なリンクでは両方を隠す',()=>{
  for(const extra of [{quoteBoard:{}},{user:{alias:'b'}},{adminPreview:{}},{readOnlyReview:true}])
    assert.equal(render(links,extra),'');
  assert.equal(render(links,{},{alias:'a'}),'');
  for(const invalid of [{manage:'javascript:alert(1)'},{print:'https://example.test/'},{print:links.print.replace('42','43')},{manage:links.manage.replace('test_book','another')}])
    assert.equal(render({...links,...invalid}),'');
});
