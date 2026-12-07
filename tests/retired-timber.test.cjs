const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('app/index.html', 'utf8');

function fixture(role = 'CAD') {
  const c = vm.createContext({
    role, data: { today: '2026-12-07', user: { alias: '担当', cadLeader: true }, questions: [], reports: [] },
  });
  for (const name of ['confirmedErection', 'inErectionBucket', 'caseVisualState', 'shipmentProgressState', 'progressChoices', 'todayWorkItems']) {
    const start = html.indexOf('function ' + name + '('), end = html.indexOf('\nfunction ', start + 1);
    assert.ok(start >= 0 && end > start, name);
    vm.runInContext(html.slice(start, end), c);
  }
  return c;
}
const order = extra => ({
  id: 'retired-test', source: 'データ', outcome: '受注', customer: '架空工務店', site: '確認用住宅',
  sales: '担当', cad: '担当', shipping: '2026-12-18', erection: '2026-12-25',
  spec: '済', approval: '承', initial: '済', complete: true, materialInstruction: true, hardwareOrdered: true,
  timberSubmitted: false, timberReminder: true, timberDue: '2026-12-01',
  ...extra,
});

test('古い控えに仮木取の未提出・期限超過が残っていても工程と今日の仕事に出さない', () => {
  for (const role of ['CAD', '営業', '管理者']) {
    const c = fixture(role), p = order();
    const state = c.shipmentProgressState(p);
    assert.equal(state.items.some(item => item.key === 'timber'), false);
    assert.ok(state.items.some(item => item.key === 'hardware'));
    assert.ok(state.items.some(item => item.key === 'material'));
    assert.equal(state.urgent, false);
    assert.equal(c.todayWorkItems([p]).some(item => /木取/.test(item.title + item.note)), false);
  }
});

test('旧仮木取の進捗を催促せず、現在も必要な金物・準備材の仕事は残す', () => {
  const c = fixture(), p = order({ complete: false, hardwareOrdered: false, materialInstruction: false,
    cadProgress: { stage: '仮木取表作成中', nextAction: '仮木取表を提出する', due: '2026-12-01' } });
  const items = c.todayWorkItems([p]);
  assert.ok(items.some(item => /金物/.test(item.title)));
  assert.ok(items.some(item => /準備材/.test(item.title)));
  assert.equal(items.some(item => /木取/.test(item.title + item.note)), false);
  assert.equal(c.progressChoices('データ', 'CAD').some(stage => /仮木取/.test(stage)), false);
});

test('詳細の仮木取フォームと保存操作を削除し、他の入力操作は残す', () => {
  assert.doesNotMatch(html, /data-timber|saveProvisionalTimber|timberPanel\(|timberReminderHome\(/);
  assert.match(html, /data-special-material/);
  assert.match(html, /saveSpecialMaterials/);
  assert.match(html, /金物発注待ち/);
});
