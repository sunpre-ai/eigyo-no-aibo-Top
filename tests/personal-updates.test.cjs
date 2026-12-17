const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const window = {};
vm.runInNewContext(readFileSync('app/personal-updates.js', 'utf8'), { window });
function fixture(overrides = {}) {
  const effects = { prime: [], apply: [], badge: [], notify: [], warm: [] }, replies = [];
  let context = { scope: 'A', eligible: true, busy: false, hasEdits: false, hidden: false };
  let time = 100000;
  const controller = window.aiboPersonalUpdates.createController({
    context: () => context, now: () => time,
    fetch: async (_known, warm) => { effects.warm.push(warm); const next = replies.shift(); if (next instanceof Error) throw next; return await next; },
    prime: value => effects.prime.push(value), apply: async value => { effects.apply.push(value); return true; },
    badge: value => effects.badge.push(value), notify: () => effects.notify.push(true), ...overrides,
  });
  const result = (revision, items, syncedAt = 100, snapshot = {}) => ({ enabled: true, available: true, role: 'CAD', revision, items, syncedAt, canPrime: true, snapshot });
  return { controller, effects, replies, result, context, nextTime: () => { time += 60000; }, changeScope: scope => { context = { ...context, scope }; } };
}

test('受信と反映を分離し、相棒を押すまでは既存表示を変更しない', async () => {
  const f = fixture(); f.controller.adopt({ revision: 'v1', items: { a: 'old' } }, 100);
  f.replies.push(f.result('v2', { a: 'new', b: 'added' })); await f.controller.poll(true);
  assert.equal(f.controller.state().pending, 2);
  assert.equal(f.effects.apply.length, 0); assert.equal(f.effects.prime.length, 0);
  assert.equal(f.effects.badge.at(-1), true);
  await f.controller.apply(); assert.equal(f.effects.apply.length, 1);
  assert.equal(f.controller.state().pending, 0); assert.equal(f.effects.badge.at(-1), false);
});

test('初回の同じデータだけは空の一覧を先読みでき、入力中には先読みを反映しない', async () => {
  const f = fixture(); f.context.hasEdits = true;
  f.replies.push(f.result('v1', { a: 'same' })); await f.controller.poll(true);
  assert.equal(f.effects.prime.length, 0); assert.equal(f.controller.state().pending, 0);
  f.context.hasEdits = false;
  f.replies.push(f.result('v1', { a: 'same' })); await f.controller.poll(true);
  assert.equal(f.effects.prime.length, 1);
});

test('入力・保存中の反映を止め、入力内容を残したまま更新待ちを維持する', async () => {
  const f = fixture(); f.controller.adopt({ revision: 'v1', items: { a: '1' } });
  f.replies.push(f.result('v2', { a: '2' })); await f.controller.poll(true);
  f.context.hasEdits = true; assert.equal(await f.controller.apply(), false);
  f.context.hasEdits = false; f.context.busy = true; assert.equal(await f.controller.apply(), false);
  assert.equal(f.effects.apply.length, 0); assert.equal(f.controller.state().pending, 1);
});

test('受信済みの控えは入力中に差し替えず、次の画面で通信を待たずに使う', async () => {
  const applied = [];
  const f = fixture({ prepareNavigation: value => (applied.push(value), true) });
  f.controller.adopt({ revision: 'v1', items: { a: 'old' } }, 100);
  f.replies.push(f.result('v2', { a: 'new' }, 200));
  await f.controller.poll(true);
  f.context.hasEdits = true;
  assert.equal(f.controller.applyOnNavigation(), false);
  assert.equal(applied.length, 0);
  f.context.hasEdits = false;
  assert.equal(f.controller.applyOnNavigation(), true);
  assert.equal(applied[0].revision, 'v2');
  assert.equal(f.effects.apply.length, 0);
  assert.equal(f.controller.state().pending, 0);
});

test('別ユーザー・役割への切替後に届いた応答を捨て、候補とバッジを消す', async () => {
  const f = fixture(); let finish;
  f.replies.push(new Promise(resolve => { finish = resolve; }));
  const request = f.controller.poll(true); f.changeScope('B'); f.controller.sync();
  finish(f.result('old-A', { a: 'secret' })); await request;
  assert.equal(f.controller.state().pending, 0); assert.equal(f.effects.prime.length, 0);
  assert.equal(f.effects.badge.at(-1), false);
});

test('非表示中は更新待ちの最初の一度だけPC通知を要求し、同じ候補を繰り返さない', async () => {
  const f = fixture(); f.context.hidden = true; f.controller.adopt({ revision: 'v1', items: {} });
  f.replies.push(f.result('v2', { a: '2' })); await f.controller.poll(true);
  f.replies.push(f.result('v2', { a: '2' }, 200, undefined)); await f.controller.poll(true);
  assert.equal(f.effects.notify.length, 1);
  assert.equal(f.controller.state().pending, 1);
});

test('削除も検知し、元の値へ戻った場合は更新待ちを解除する', async () => {
  const f = fixture(); f.controller.adopt({ revision: 'v1', items: { a: '1' } }, 100);
  f.replies.push(f.result('v2', {}, 200)); await f.controller.poll(true);
  assert.equal(f.controller.state().pending, 1);
  f.replies.push(f.result('v1', { a: '1' }, 300)); await f.controller.poll(true);
  assert.equal(f.controller.state().pending, 0);
});

test('古い控えと通信失敗では、保留中の候補や表示を上書きしない', async () => {
  const f = fixture(); f.controller.adopt({ revision: 'v1', items: { a: '1' } }, 100);
  f.replies.push(f.result('v2', { a: '2' }, 200)); await f.controller.poll(true);
  f.replies.push(f.result('v1', { a: '1' }, 100)); await f.controller.poll(true);
  f.replies.push(Error('offline')); await f.controller.poll(true);
  assert.equal(f.controller.state().pending, 1); assert.match(f.controller.state().error, /接続/);
});

test('現在の役割で利用できなくなったら、古い更新候補もバッジも解除する', async () => {
  const f = fixture(); f.controller.adopt({ revision: 'v1', items: {} });
  f.replies.push(f.result('v2', { a: '2' })); await f.controller.poll(true);
  f.replies.push({ enabled: false }); await f.controller.poll(true);
  assert.equal(f.controller.state().pending, 0); assert.equal(f.effects.badge.at(-1), false);
  assert.equal(await f.controller.apply(), false);
});

test('ポーリングを重ねず、保存後の遅延応答はキャッシュへ入れない', async () => {
  const f = fixture(); let finish;
  f.replies.push(new Promise(resolve => { finish = resolve; }));
  const first = f.controller.poll(true); await f.controller.poll(true);
  f.controller.invalidate(); finish(f.result('stale', { a: 'stale' })); await first;
  assert.equal(f.effects.prime.length, 0); assert.equal(f.controller.state().pending, 0);
});

test('保存後に残った古い候補は表示用に使わず、反映時に現在のデータを読む', async () => {
  const f = fixture(); f.controller.adopt({ revision: 'v1', items: {} });
  f.replies.push(f.result('v2', { a: '2' })); await f.controller.poll(true);
  f.controller.invalidate(); await f.controller.apply();
  assert.equal(f.effects.apply[0].snapshot, undefined);
  assert.equal(f.effects.apply[0].detailReady, false);
  assert.equal(f.effects.apply[0].canPrime, false);
});

test('保存後に破棄した先読みは、新しい同期時刻を確認してから取得し直す', async () => {
  let after = Infinity;
  const f = fixture({ needsPrime: at => at >= after });
  f.replies.push(f.result('v1', { a: '1' }, 100)); await f.controller.poll(true);
  f.controller.invalidate(); after = 200;
  f.replies.push(f.result('v1', { a: '1' }, 100)); await f.controller.poll(true);
  assert.equal(f.effects.warm.at(-1), false);
  f.replies.push(f.result('v1', { a: '1' }, 200)); await f.controller.poll(true);
  assert.equal(f.effects.warm.at(-1), false);
  f.replies.push(f.result('v1', { a: '1' }, 200)); await f.controller.poll(true);
  assert.equal(f.effects.warm.at(-1), true);
  assert.equal(f.effects.prime.length, 2);
});

function mountFixture(context, globals = {}) {
  const nodes = new Map(), listeners = {};
  const node = () => ({ dataset: {}, hidden: false, setAttribute() {}, toggleAttribute() {}, focus() {}, querySelector(selector) {
    if (!nodes.has(selector)) nodes.set(selector, node()); return nodes.get(selector);
  } });
  const root = node(), win = { addEventListener: (name, handler) => { listeners[name] = handler; } };
  const document = { hidden: true, createElement: () => root, body: { append() {} }, addEventListener() {} };
  const get = name => root.querySelector('.companion-' + name);
  get('bubble').hidden = true;
  vm.runInNewContext(readFileSync('app/personal-updates.js', 'utf8'), { window: win, document, navigator: {}, queueMicrotask, ...globals });
  const controller = win.aiboPersonalUpdates.mount({ context: () => context, fetch: async () => ({ enabled: true, available: true, revision: 'new', items: { a: '2' }, syncedAt: 100 }), apply: async () => true });
  return { controller, root, get, listeners };
}

test('案内は再起動後も残り、確認すると同じ利用者の別タブと再起動後に消える', () => {
  const stored = new Map();
  const localStorage = { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) };
  const context = { scope: 'admin', eligible: false, loggedIn: true, announcementOwner: 'test-account-a' };
  const first = mountFixture(context, { localStorage });
  assert.equal(first.get('announcement').hidden, false);
  assert.equal(first.get('dot').textContent, '1');
  first.get('toggle').onclick();
  assert.equal(first.get('announcement').hidden, false);
  const reopened = mountFixture(context, { localStorage });
  assert.equal(reopened.get('announcement').hidden, false);
  assert.equal(reopened.get('dot').hidden, false);
  reopened.get('confirm').onclick();
  assert.equal(reopened.get('announcement').hidden, true);
  assert.equal(reopened.get('dot').hidden, true);
  first.listeners.storage({ key: [...stored.keys()][0] });
  assert.equal(first.get('announcement').hidden, true);
  assert.equal(mountFixture(context, { localStorage }).get('announcement').hidden, true);
  assert.equal(mountFixture({ ...context, announcementOwner: 'test-account-b' }, { localStorage }).get('announcement').hidden, false);
  assert.equal(mountFixture({ ...context, announcementOwner: undefined }, { localStorage }).get('announcement').hidden, true);
});

test('案内の確認を端末に保存できなかったら、案内とバッジを残す', () => {
  const context = { announcementOwner: 'test-account', loggedIn: true };
  const localStorage = { getItem: () => null, setItem() { throw Error('保存不可'); } };
  const { get } = mountFixture(context, { localStorage });
  get('confirm').onclick();
  assert.equal(get('announcement').hidden, false);
  assert.equal(get('dot').hidden, false);
  assert.equal(get('confirm-error').hidden, false);
});

test('スマホでは権限や以前のPC設定があってもシステム通知を送らず、バッジだけを使う', async () => {
  const effects = { notice: 0, badge: 0, permission: 0 };
  const navigator = { userAgent: 'iPhone', setAppBadge: async () => { effects.badge++; }, clearAppBadge: async () => {}, serviceWorker: { getRegistration: async () => ({ showNotification: async () => { effects.notice++; }, getNotifications: async () => [] }) } };
  const Notification = { permission: 'granted', requestPermission: async () => { effects.permission++; return 'granted'; } };
  const { controller } = mountFixture({ scope: 'mobile', eligible: true, loggedIn: true },
    { navigator, Notification, localStorage: { getItem: () => '1' } });
  controller.adopt({ revision: 'old', items: {} }); await controller.poll(true);
  assert.equal(effects.notice, 0); assert.equal(effects.permission, 0); assert.equal(effects.badge, 1);
});

test('PC通知のクリックは、このPWAのウィンドウへ戻し、なければ同じ入口を開く', async () => {
  const handlers = new Map(), scope = 'https://example.test/app/';
  let windows = [], focused = 0, opened = '', work;
  const self = { registration: { scope }, addEventListener: (name, handler) => handlers.set(name, handler), clients: { matchAll: async () => windows, openWindow: async url => { opened = url; } } };
  vm.runInNewContext(readFileSync('app/service-worker.js', 'utf8'), { self, URL, Request });
  const event = () => ({ notification: { tag: 'aibo-personal-updates', close() {} }, waitUntil: value => { work = value; } });
  windows = [{ url: scope, focus: async () => { focused++; } }];
  handlers.get('notificationclick')(event()); await work;
  assert.equal(focused, 1); assert.equal(opened, '');
  windows = [{ url: 'https://other.example.test/app/', focus: async () => { assert.fail('別サイトへ移動しない'); } }];
  handlers.get('notificationclick')(event()); await work;
  assert.equal(opened, scope);
});
