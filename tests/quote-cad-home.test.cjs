const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('app/index.html', 'utf8');
const data = { today: '2026-12-01', user: { alias: '甲' }, reports: [], questions: [] };
const ui = vm.createContext({ role: 'CAD', data });
for (const name of ['caseVisualState', 'quoteCadDrawingPending', 'todayWorkItems']) {
  const start = html.indexOf('function ' + name + '(');
  vm.runInContext(html.slice(start, html.indexOf('\nfunction ', start + 1)), ui);
}
function tasks(extra) {
  const quote = { id: '架空', source: '見積', outcome: '見積', cad: '甲', quoteDeadline: '2026-11-10', ...extra };
  return ui.todayWorkItems([quote]).filter(item => item.id === '架空|quote-cad');
}

test('営業の先方確認待ちだけでは消さず、同じ版の提出記録があれば期限超過から除く', () => {
  const waiting = { stage: '先方確認待ち' };
  assert.equal(tasks(waiting)[0].group, 'overdue');
  assert.equal(tasks({ ...waiting, quoteCadTask: { version: 1, pending: false } }).length, 0);
  assert.equal(tasks({ stage: '図面提出済' }).length, 0);
  assert.equal(tasks({ stage: '図面入力完了' }).length, 0);
});

test('新しい版と同じ版の訂正は再表示し、完了登録直後にも再度催促しない', () => {
  const old = { quoteCadTask: { version: 1, pending: false } };
  assert.equal(tasks({ ...old, quoteVersion: 2 }).length, 1);
  assert.equal(tasks({ ...old, stage: '訂正' }).length, 1);
  assert.equal(tasks({ stage: '図面入力完了', quoteCadTask: { version: 1, pending: true } }).length, 0);
  assert.equal(tasks({ quoteVersions: [{number: 1, drawingCompleted: '2026-10-12'}] }).length, 0);
});
