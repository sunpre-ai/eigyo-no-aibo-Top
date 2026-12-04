const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const html = fs.readFileSync('app/index.html','utf8');
const part = html.slice(html.indexOf('function quotePropertyCards('),html.indexOf('function renderPage()'));
test('見積の取得を待つ間にカレンダーだけを表示し、予定登録は待つ', () => {
  const jobs = [];
  const data = {today:'2026-12-05', quoteTabStart:{calendarId:'office@example.test'}};
  const context = vm.createContext({data, token:'token', role:'CAD', previewSelection:null,
    document:{getElementById:()=>({}),addEventListener(){}},setInterval(){},
    URLSearchParams,escape:String,queueMicrotask:job=>jobs.push(job)});
  const start = html.indexOf('const quoteWorkspace =');
  vm.runInContext(html.slice(start,html.indexOf('</script>',start)), context);
  const first = vm.runInContext('quoteWorkspace.view()',context);
  assert.match(first,/<iframe[^>]+calendar\.google\.com/);
  assert.match(first,/data-q="office-new"[^>]+disabled/);
  assert.doesNotMatch(first,/この期間に営業の相棒から登録した予定はありません/);
  assert.equal(jobs.length,1);
  delete data.quoteTabStart;
  assert.doesNotMatch(vm.runInContext('quoteWorkspace.view()',context),/<iframe/);
});
test('同じ現場名でも案件IDで自分の予定を表示し、版、受付番号、役割に応じた操作を保つ',()=>{
  const sandbox = {document:{addEventListener(){}},escape:s=>String(s).replaceAll('<','&lt;'),
    role:'CAD',token:'試験',previewSelection:null,selected:'',caseVisualState:()=>({title:'作図中'})};
  for(const fn of ['caseActivityBadge','receiptDate','caseActivityHint','customerMistakeHistory','customerGuidanceHint','caseDates','quoteOrderDetectionPanel','caseVisualProgress'])
    sandbox[fn]=()=>'';
  vm.createContext(sandbox); vm.runInContext(part,sandbox);
  const base={source:'見積',outcome:'見積',customer:'受注先',site:'同じ現場',cad:'A'};
  const cases=[{...base,id:'1',quoteVersion:2,receiptNumber:'0012'},
    {...base,id:'2',receiptNumber:'0013'},{...base,id:'3',outcome:'受注'}];
  const cal={caseEntries:[{projectId:'1',title:'確認',start:'2027-02-01T09:00:00+09:00',end:'2027-02-01T10:00:00+09:00'}]};
  const view=sandbox.legacyQuotePage(cases,cal);
  assert.equal((view.match(/class="quote-property"/g)||[]).length,2);
  assert.match(view,/受付番号<\/dt><dd>0012/);
  assert.match(view,/プラン番号<\/dt><dd>2/);
  assert.match(view,/プラン番号<\/dt><dd>1/);
  assert.match(view,/data-q-id="1">予定を変更/);
  assert.match(view,/data-q-id="2">予定を登録/);
  assert.doesNotMatch(sandbox.legacyQuotePage(cases,null),/data-q="office-case"/);
  vm.runInContext("quoteListFilter.search='0013'",sandbox);
  assert.equal(sandbox.renderQuoteListRows(cases,cal).count,1);
  vm.runInContext("quoteListFilter.search='';quoteListFilter.orders=true",sandbox);
  const withOrders=sandbox.renderQuoteListRows(cases,cal);
  assert.equal(withOrders.count,3);
  assert.doesNotMatch(withOrders.html,/data-q-id="3"/);
});
