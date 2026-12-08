const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const html = readFileSync('app/index.html', 'utf8');
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

function loadFunction(context, name, next) {
  const start = html.indexOf('function ' + name + '(');
  const end = html.indexOf('\nfunction ' + next + '(', start);
  assert.ok(start >= 0 && end > start);
  vm.runInContext(html.slice(start, end), context);
}

test('お知らせカードは確認ボタンを更新しても文言を保ち、確認済みは再操作できない', () => {
  const button = { dataset: { notificationRead: 'sample' }, setAttribute() {}, removeAttribute() {} };
  const pending = new Map();
  const data = { user: { name: '架空の担当者' } };
  const context = vm.createContext({
    escape, data, busy: false, previewSelection: null, notificationReadState: () => ({ pending }),
    document: { querySelectorAll: () => [button] },
  });
  vm.runInContext(html.match(/^const notificationReadLabel=.*;$/m)[0], context);
  loadFunction(context, 'notificationItem', 'notificationPage');
  loadFunction(context, 'updateNotificationReadButtons', 'refreshNotificationPanel');
  const item = { id: 'sample', unread: true, subject: '日程変更', body: '架空の現場\n上棟日：1日 → 2日\n第一出荷日：<確認>' };

  const card = context.notificationItem(item);
  assert.match(card, /notification-project">架空の現場/);
  assert.match(card, /notification-fact">上棟日：1日 → 2日/);
  assert.match(card, /&lt;確認&gt;/);
  assert.match(card, />確認済みにする<\/button>/);
  context.updateNotificationReadButtons();
  assert.equal(button.textContent, '確認済みにする');
  assert.equal(button.disabled, false);

  pending.set(item.id, true);
  context.updateNotificationReadButtons();
  assert.equal(button.textContent, '保存中…');
  assert.equal(button.disabled, true);
  assert.doesNotMatch(context.notificationItem({ ...item, unread: false }), /data-notification-read/);
});

test('本日の上棟物件は同じ案件IDを一件にまとめ、同名でも別IDなら表示する', () => {
  const today = '2026-11-30';
  const first = { id: 'sample-a', source: 'データ', outcome: '受注', erection: today, site: '架空の現場' };
  const second = { ...first, id: 'sample-b' };
  const projects = [first, { ...first }, second, { ...first, id: 'sample-c', cancelled: true }];
  const context = vm.createContext({
    escape, role: 'CAD', data: { today, sharedTodayErections: projects },
    accessibleProjects: () => [first], erectionControl: () => '',
  });
  loadFunction(context, 'todayErections', 'refreshTodayErections');
  const section = context.todayErections([]);
  assert.match(section, /erection-count">2件/);
  assert.deepEqual(Array.from(section.matchAll(/data-today-erection="([^"]+)"/g), (match) => match[1]), ['sample-a', 'sample-b']);
  assert.match(section, /data-case="sample-a"/);
  assert.doesNotMatch(section, /data-case="sample-b"/);
});

function notificationFixture() {
  const notice = { id: 'notice-a', at: '2026-12-02 10:00:00', unread: true };
  const snapshot = { unread: 1, items: [notice] };
  const nodes = new Map();
  const context = vm.createContext({
    data: { user: { alias: '架空営業' }, projects: [], today: '2026-12-03', notifications: snapshot },
    token: 'session-a', role: '営業', previewSelection: null,
    pwaDisplayScope: () => 'own',
    pwaPersonalContext: () => ({ eligible: true, busy: false }),
    pwaTargetView: () => ({ name: 'home' }), pwaViewKey: () => 'home',
    pwaLists: { scope: 'own' }, pwaLoadedView: { scope: 'own', key: 'home' },
    pwaDetailFreshAfter: { token: '', at: 0 },
    pwaOverviewViews: new Set(), pwaApplyConfirmedReports() {},
    mergeSchedulePrioritySnapshot: value => value, nextSchedulePriorityRead: () => 1,
    $: id => {
      if (!nodes.has(id)) nodes.set(id, { dataset: {}, removeAttribute() {} });
      return nodes.get(id);
    },
    render() {}, updateNotificationBadge() {}, refreshNotificationPanel() {},
    window: { scrollY: 120, scrollTo() {}, addEventListener() {}, aiboPersonalCompanion: { hasEdits: () => false } },
  });
  vm.runInContext(html.match(/^let notificationReadSession=.*;$/m)[0], context);
  for (const [name, next] of [
    ['notificationReadState', 'mergeNotificationSnapshot'],
    ['mergeNotificationSnapshot', 'applyNotificationReadResult'],
    ['applyNotificationReadResult', 'updateNotificationReadButtons'],
    ['pwaVisibleNotifications', 'pwaConfirmationFeedback'],
    ['pwaListRecord', 'pwaRestoreListView'],
    ['pwaRestoreListView', 'pwaUpdateListSync'],
    ['pwaPrimePersonalViews', 'pwaApplyPersonalBatch'],
  ]) {
    const start = html.indexOf('function ' + name + '(');
    const end = html.indexOf('\n' + (next === 'pwaApplyPersonalBatch' ? 'async ' : '') + 'function ' + next + '(', start);
    assert.ok(start >= 0 && end > start);
    vm.runInContext(html.slice(start, end), context);
  }
  const start = html.indexOf('async function pwaApplyPersonalBatch(');
  const end = html.indexOf('\nwindow.aiboPersonalCompanion=', start);
  vm.runInContext(html.slice(start, end), context);
  const confirm = () => context.applyNotificationReadResult(context.notificationReadState(), notice.id, {
    unread: 0, items: [{ ...notice, unread: false, readAt: '2026-12-03 08:00:00' }],
  });
  return { context, state: context.notificationReadState(), snapshot, confirm };
}

test('確認済みの通知は古い未読一覧で再表示せず、新しい通知と確認保存中の状態を保つ', () => {
  const f = notificationFixture(); f.confirm();
  const fresh = { id: 'notice-b', at: '2026-12-03 10:00:00', unread: true };
  const pending = { id: 'notice-c', at: '2026-12-03 11:00:00', unread: true };
  f.state.pending.set(pending.id, true);
  const incoming = { unread: 3, items: [...f.snapshot.items, fresh, pending] };
  const visible = f.context.pwaVisibleNotifications(incoming);
  assert.equal(visible.unread, 1);
  assert.equal(visible.items.find(item => item.id === 'notice-a').unread, false);
  assert.equal(visible.items.find(item => item.id === 'notice-a').readAt, '2026-12-03 08:00:00');
  assert.equal(visible.items.find(item => item.id === fresh.id).unread, true);
  assert.equal(visible.items.some(item => item.id === pending.id), false);
  assert.equal(incoming.items[0].unread, true);
});

test('日程確認の応答で一致した通知だけを既読にし、古い同期結果で元に戻さない', async () => {
  const f = notificationFixture(), c = f.context;
  const changed = { ...f.snapshot.items[0], id: 'different-change' };
  c.data.notifications = { unread: 2, items: [...f.snapshot.items, changed] };
  c.data.schedulePriority = { items: [{ caseId: 'case-a', fingerprint: 'change-a' }], count: 1 };
  let rendered = 0;
  Object.assign(c, {
    busy: false,
    schedulePriorityState: () => ({
      token: 'session-a', pending: new Set(), errors: new Map(), confirmed: new Set(),
    }),
    pwaConfirmationFeedback: () => ({ saved() {}, failed() { assert.fail('日程確認が失敗しました'); } }),
    pwaQueueConfirmation: work => work(),
    refreshSchedulePriority() {},
    refreshNotificationPanel() { rendered++; },
    rpc: async () => ({ saved: true, caseId: 'case-a', fingerprint: 'change-a',
      notificationId: 'notice-a', notificationReadAt: '2026-12-03 08:00:00' }),
  });
  const start = html.indexOf('async function confirmSchedulePriority(');
  const end = html.indexOf('\ndocument.addEventListener(', start);
  vm.runInContext(html.slice(start, end), c);
  await c.confirmSchedulePriority({ dataset: { schedulePriorityRead: 'case-a', fingerprint: 'change-a' } });
  assert.equal(c.data.schedulePriority.count, 0);
  assert.equal(c.data.notifications.unread, 1);
  assert.equal(c.data.notifications.items.find(item => item.id === changed.id).unread, true);
  assert.equal(c.pwaVisibleNotifications(f.snapshot).unread, 0);
  assert.equal(rendered, 1);
});

test('相棒の更新反映と先読みの再表示でも確認済みの通知を未読に戻さない', async () => {
  const f = notificationFixture(); f.confirm();
  const snapshot = { ...f.context.data, notifications: f.snapshot };
  const result = { canPrime: true, role: '営業', syncedAt: 100, snapshot };
  assert.equal(await f.context.pwaApplyPersonalBatch(result), true);
  assert.equal(f.context.data.notifications.unread, 0);
  assert.equal(f.context.pwaLists.home.value.notifications.unread, 0);
  // 別画面から先読み済みホームへ戻っても、同じ確認結果を維持する。
  f.context.data.notifications = undefined;
  assert.equal(f.context.pwaRestoreListView({ name: 'home' }), true);
  assert.equal(f.context.data.notifications.unread, 0);
  assert.equal(snapshot.notifications.unread, 1);
});

test('別セッションや管理者プレビューへ本人の確認済み状態を持ち越さない', () => {
  const f = notificationFixture(); f.confirm();
  f.context.token = 'session-b';
  assert.equal(f.context.pwaVisibleNotifications(f.snapshot).unread, 1);
  f.confirm(); f.context.previewSelection = { role: '営業', alias: '別担当' };
  assert.equal(f.context.pwaVisibleNotifications(f.snapshot).unread, 1);
});
