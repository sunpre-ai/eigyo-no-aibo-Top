const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const html = readFileSync(join(__dirname, '../app/index.html'), 'utf8');
const code = html.slice(html.indexOf('function intakePlanNotice('), html.indexOf('function officeCalendar('));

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
