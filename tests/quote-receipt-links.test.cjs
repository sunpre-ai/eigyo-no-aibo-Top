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
