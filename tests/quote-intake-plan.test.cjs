const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const html = readFileSync(join(__dirname, '../app/index.html'), 'utf8');
const code = html.slice(html.indexOf('function intakePlanNotice('), html.indexOf('function officeCalendar('));

test('概算中は日程確認と提出期限の件数から外し、通常に戻すと再表示する',()=>{
  const rows=[{id:'a',customer:'試験',site:'北棟'},{id:'b',customer:'試験',site:'南棟'}];
  const workModes={a:{rough:true},b:{rough:false}};
  const ctx=vm.createContext({data:{quoteBoard:{rows,workModes}},esc:String});
  vm.runInContext(code,ctx);
  const render=()=>ctx.intakePlanNotice({started:true,items:[{id:'a',reason:'要確認'}],
    deadlines:rows.map(p=>({id:p.id,day:'2026-12-23'}))});
  assert.doesNotMatch(render(),/北棟|要確認/);
  assert.match(render(),/提出期限（1件）.*南棟/);
  workModes.a.rough=false;
  assert.match(render(),/要確認.*提出期限（2件）.*北棟/);
});

test('見積の注意と提出期限は共有一覧に含まれる物件だけ表示する', () => {
  const ctx = vm.createContext({
    data: { quoteBoard: { rows: [{ id: 'a', customer: '工務店', site: '<現場>' }] } },
    esc: v => String(v).replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
  });
  vm.runInContext(code, ctx);
  const notice = ctx.intakePlanNotice({
    started: true,
    items: [{ id: 'a', reason: '空き枠不足' }, { id: 'a', third: true, day: '2026-12-08' }, { id: 'b', reason: '対象外理由' }],
    deadlines: [{ id: 'a', day: '2026-12-10' }, { id: 'b', day: '2026-12-11' }],
  });
  assert.match(notice, /日程調整が必要：空き枠不足/);
  assert.match(notice, /3件になりました/);
  assert.match(notice, /この期間の提出期限（1件）/);
  assert.match(notice, /工務店 ／ &lt;現場&gt;/);
  assert.doesNotMatch(notice, /対象外理由|2026-12-11/);
  assert.match(ctx.intakePlanNotice({ started: false }), /初回の確認待ち/);
  assert.match(ctx.intakePlanNotice({ paused: true }), /停止中/);
});

test('見積書提出の期限超過だけを外し、未提出・別の警告・提出期限一覧を保つ', () => {
  const rows = [{id:'a',stage:'見積書提出',site:'提出済棟'}, {id:'b',stage:'図面提出',site:'進行棟'}];
  const ctx = vm.createContext({data:{quoteBoard:{rows}},esc:String});
  vm.runInContext(code,ctx);
  const overdue = {id:'a',reason:'期限を過ぎています'};
  const render = items => ctx.intakePlanNotice({started:true,items,deadlines:[{id:'a',day:'2026-12-10'}]});
  assert.doesNotMatch(render([overdue]),/見積の日程確認|期限を過ぎています/);
  assert.match(render([overdue]),/2026-12-10.*提出済棟/);
  const notice = render([overdue,{...overdue,id:'b'},{id:'a',reason:'別の理由'}]);
  assert.equal((notice.match(/期限を過ぎています/g)||[]).length,1);
  assert.match(notice,/進行棟 — 日程調整が必要：期限を過ぎています/);
  assert.match(notice,/提出済棟 — 日程調整が必要：別の理由/);
});
