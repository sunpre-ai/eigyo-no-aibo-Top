const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const source = readFileSync('app/index.html', 'utf8');

function fixture() {
  const nodes = new Map(), events = new Map(), effects = { loads: 0, renders: 0 };
  const c = vm.createContext({
    token: 'token-a', role: 'CAD', scope: 'own', eligible: true, busy: false,
    data: { user: { alias: 'CAD-A' }, today: '2026-12-03', projects: [], notifications: { items: [], unread: 0 } },
    pwaLists: { scope: 'own' }, pwaLoadedView: { scope: 'own', name: 'home', key: 'home' },
    pwaPendingView: null, pwaOverviewViews: new Set(), pwaOverviewSections: {}, pwaDetailFreshAfter: { token: '', at: 0 },
    pwaListRefresh: null, pwaListAutoAt: 0, performance: { now: () => 1 },
    pwaDisplayScope: () => c.scope, pwaPersonalContext: () => ({ eligible: c.eligible }),
    pwaTargetView: () => ({ name: 'detail', caseId: c.caseId }), caseId: 'A',
    pwaViewKey: view => view ? view.name + ':' + view.caseId : 'detail:' + c.caseId,
    pwaNotificationState: () => ({ ready: true }), mergeNotificationSnapshot: value => value,
    pwaApplyConfirmedReports() {}, mergeSchedulePrioritySnapshot: value => value, nextSchedulePriorityRead: () => 1,
    window: { addEventListener: (name, fn) => events.set(name, fn), aiboOperations: { productionRead: false } },
    $: id => { if (!nodes.has(id)) nodes.set(id, { dataset: {}, removeAttribute() {} }); return nodes.get(id); },
    pwaSyncNotifications() {}, pwaViewStatus() {}, pwaApplySharedNotebook() {},
    render: () => effects.renders++, load: () => { effects.loads++; return Promise.resolve(); },
  });
  for (const [start, end] of [
    ['function pwaAcceptDashboard(', 'function pwaViewStatus('],
    ['function pwaEnsureDashboardView(', 'function pwaNotificationState('],
    ['function pwaListRecord(', 'function pwaUpdateListSync('],
    ['function pwaPrimePersonalViews(', 'async function pwaApplyPersonalBatch('],
  ]) {
    const a = source.indexOf(start), b = source.indexOf(end, a);
    assert.ok(a >= 0 && b > a);
    vm.runInContext(source.slice(a, b), c);
  }
  const reply = (at = 100) => ({ role: 'CAD', canPrime: true, syncedAt: at,
    snapshot: { ...c.data, projects: [{ id: 'A', cad: 'CAD-A' }, { id: 'B', cad: 'CAD-A' }], prevention: {}, siteVisits: [] },
    detailReady: true,
  });
  return { c, effects, events, nodes, reply };
}

test('本人の準備済み詳細は初回・別案件・開き直しも通信せず描画に進む', () => {
  const f = fixture(); f.c.pwaPrimePersonalViews(f.reply());
  for (const id of ['A', 'B', 'A']) {
    f.c.caseId = id;
    assert.equal(f.c.pwaEnsureDashboardView(), true);
    assert.equal(f.nodes.get('content').dataset.pwaViewMs, '0');
    assert.equal(f.c.pwaLoadedView.preparedDetail, true);
  }
  assert.equal(f.effects.loads, 0);
});

test('控えの詳細は閲覧だけを有効にし、入力開始の押下で最新取得へ進む', async () => {
  const controls = [
    { selector: '#pwa-edit-detail' }, { selector: '[data-back]' },
    { selector: '[data-case-history]' }, { selector: 'input' },
    { selector: 'button[data-write]' }, { selector: '[data-edit-prepared-detail]' },
  ].map(control => ({ ...control, disabled: false, matches: selector => selector.split(',').includes(control.selector) }));
  const form = { insertAdjacentHTML(_at, html) { this.html = html; }, querySelector: () => controls[5] };
  const content = { insertAdjacentHTML(_at, html) { this.html = html; }, querySelectorAll: selector => selector === 'form[data-negotiation]' ? [form] : controls };
  let reads = 0, opened = '';
  const c = vm.createContext({
    pwaLoadedView: { preparedDetail: true }, data: {}, previewSelection: null, selected:'fixture-case',
    $: id => id === 'content' ? content : controls[0], pwaRefreshDashboard: () => {reads++;c.pwaLoadedView.preparedDetail=false;},openSalesDetailSection:key=>opened=key,
  });
  const start = source.indexOf('function pwaProtectPreparedDetail('), end = source.indexOf('function revealDetailTarget(', start);
  vm.runInContext(source.slice(start, end), c); c.pwaProtectPreparedDetail();
  assert.match(content.html, /入力・変更する/);
  assert.deepEqual(controls.map(control => control.disabled), [false, false, false, true, true, false]);
  assert.match(form.html, /最新情報を確認して金額の入力を開始する/);
  assert.equal(reads, 0); controls[0].onclick(); assert.equal(reads, 1);
  await controls[5].onclick(); assert.equal(reads, 2); assert.equal(opened,'money');
  c.pwaLoadedView.preparedDetail = false; content.html = '';
  c.pwaProtectPreparedDetail(); assert.equal(content.html, '');
});

test('別の本人・役割・未取得案件と古いAPIの応答には詳細キャッシュを使わない', () => {
  const f = fixture(); f.c.pwaPrimePersonalViews(f.reply());
  f.c.scope = 'other'; assert.equal(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }), null);
  f.c.scope = 'own'; assert.equal(f.c.pwaListRecord({ name: 'detail', caseId: 'OTHER' }), null);
  f.c.pwaLists = { scope: 'own' };
  const reply = f.reply(); delete reply.detailReady;
  f.c.pwaPrimePersonalViews(reply);
  assert.equal(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }), null);
  f.c.pwaPrimePersonalViews({ ...f.reply(), role: '営業' });
  assert.equal(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }), null);
});

test('更新候補では詳細を差し替えず、明示反映後は担当から外れた案件を残さない', () => {
  const f = fixture(); f.c.pwaPrimePersonalViews(f.reply());
  const next = f.reply(200); next.snapshot.projects = [{ id: 'B', cad: 'CAD-A' }];
  f.c.pwaPrimePersonalViews(next);
  assert.ok(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }));
  f.c.pwaPrimePersonalViews(next, true);
  assert.equal(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }), null);
});

test('保存後は古い控えと保存前に取得した詳細を破棄し、次の同期分から先読みを再開する', () => {
  const f = fixture(); f.c.pwaPrimePersonalViews(f.reply());
  f.c.pwaLists['detail:A'] = { at: 200, value: f.reply().snapshot };
  f.events.get('aibo-business-saved')();
  assert.equal(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }), null);
  f.c.pwaPrimePersonalViews(f.reply(200), true);
  assert.equal(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }), null);
  f.c.pwaPrimePersonalViews(f.reply(Date.now() + 1), true);
  assert.ok(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }));
});

test('別案件の最新取得では取得済み詳細を残し、保存のイベントでは全件を破棄する', () => {
  const f = fixture(); f.c.pwaPrimePersonalViews(f.reply());
  f.c.pwaLists['detail:A'] = { at: 200, value: f.reply().snapshot };
  f.c.pwaInvalidateDetailViews(true);
  assert.ok(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }));
  f.events.get('aibo-business-saved')({ type: 'aibo-business-saved' });
  assert.equal(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }), null);
});

test('通常の画面取得で先読みを失効させず、明示的な最新取得で古い詳細を破棄する', () => {
  const f = fixture(); f.c.pwaPrimePersonalViews(f.reply());
  const common = f.c.pwaLists.detail;
  f.c.pwaAcceptDashboard(f.reply().snapshot, { name: 'detail', caseId: 'A' }, null, 0);
  assert.equal(f.c.pwaLists.detail, common);
  assert.equal(f.c.pwaDetailFreshAfter.at, 0);
  assert.ok(f.c.pwaListRecord({ name: 'detail', caseId: 'B' }));
  f.c.pwaListRefresh = { scope: 'own' };
  f.c.pwaAcceptDashboard(f.reply().snapshot, { name: 'detail', caseId: 'A' }, null, 0);
  assert.equal(f.c.pwaLists.detail, undefined);
  assert.ok(f.c.pwaDetailFreshAfter.at > 0);
  assert.ok(f.c.pwaListRecord({ name: 'detail', caseId: 'A' }));
});
