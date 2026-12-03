const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync('app/index.html', 'utf8');

function fixture(role) {
  const home = { projects: [{ id: 'case-a' }], user: {} };
  const content = { dataset: {}, innerHTML: '', setAttribute() {}, removeAttribute() {} };
  const retry = {};
  const c = vm.createContext({
    token: 'session', previewSelection: null, role, tab: 'overview', selected: '', data: home,
    pwaLists: { scope: JSON.stringify(['session', null, role]), home: { value: home, at: 5 } },
    pwaLoadedView: null, pwaPendingView: null, pwaListOpenPending: false,
    window: { aiboOperations: {}, aiboWorkspace: { update() {} } },
    $: id => id === 'content' ? content : id === 'pwa-retry-view' ? retry : {},
    escape: String, updateMainNavigation() {}, message() {}, pwaUpdateListSync() {},
    pwaNotificationState: () => ({ ready: true }),
    pwaApplyConfirmedReports() {}, mergeNotificationSnapshot: value => value,
    mergeSchedulePrioritySnapshot: value => value, nextSchedulePriorityRead: () => 0,
    requests: [], loadAttempts: [], render: () => c.pwaEnsureDashboardView(),
    rpc(method, ...args) { c.requests.push([method, ...args]); return Promise.resolve(home); },
    load() { return new Promise((resolve, reject) => c.loadAttempts.push({ resolve, reject })); },
  });
  for (const [start, end] of [
    ['let pwaOverviewSelection=', 'function pwaAcceptDashboard('],
    ['function pwaIsOverviewSection(', 'function pwaNotificationState('],
    ['function pwaListRecord(', 'function pwaUpdateListSync('],
  ]) {
    vm.runInContext(source.slice(source.indexOf(start), source.indexOf(end)), c);
  }
  function select(name) {
    vm.runInContext(`pwaOverviewSelection={name:${JSON.stringify(name)},scope:pwaDisplayScope()}`, c);
  }
  return { c, content, retry, select };
}

test('同じ役割のホームを進捗・予定の先頭に使い、閉じた区画には通信しない', () => {
  for (const role of ['営業', 'CAD', '管理者']) {
    const { c, content } = fixture(role);
    assert.equal(c.pwaEnsureDashboardView(), true);
    assert.equal(content.dataset.pwaView, 'overview');
    assert.equal(c.data.projects[0].id, 'case-a');
    assert.equal(c.loadAttempts.length, 0);
    assert.equal(c.requests.length, 0);
  }
});

test('選択した区画だけを個別APIで読み、履歴・集計を代替の全体取得に送り直さない', async () => {
  for (const name of ['overview-process', 'overview-history', 'overview-plans', 'overview-metrics']) {
    const { c, content, select } = fixture('CAD');
    select(name);
    assert.equal(c.pwaEnsureDashboardView(), false);
    assert.equal(content.dataset.pwaOverviewLoading, name);
    assert.match(content.innerHTML, /今日の仕事へ戻る/);
    assert.equal(c.pwaEnsureDashboardView(), false);
    assert.equal(c.loadAttempts.length, 1);
    await c.pwaReadDashboard(c.pwaTargetView(), c.token);
    assert.deepEqual(c.requests[0].slice(0, 3), ['getDashboardView', 'session', name]);
    const record = { value: c.data, at: 9 };
    c.pwaLists[name] = record;
    assert.equal(c.pwaListRecord({ name }), record);
    assert.equal(c.pwaListRecord({ name: 'overview' }), c.pwaLists.home);
  }
});

test('取得に失敗した区画だけ再試行し、別の役割へ切り替えると選択と控えを使わない', async () => {
  const { c, content, retry, select } = fixture('営業');
  select('overview-history');
  c.pwaEnsureDashboardView();
  c.loadAttempts[0].reject(new Error('取得失敗'));
  await new Promise(setImmediate);
  assert.equal(content.dataset.pwaView, 'error');
  assert.match(content.innerHTML, /もう一度読み込む/);
  retry.onclick();
  assert.equal(c.loadAttempts.length, 2);
  c.role = 'CAD';
  assert.equal(c.pwaTargetView().name, 'overview');
  assert.equal(c.pwaListRecord({ name: 'overview' }), null);
});

test('ホームの控えがない場合も進捗・予定の入口はホーム専用APIだけを使う', async () => {
  const { c } = fixture('管理者');
  await c.pwaReadDashboard({ name: 'overview' }, c.token);
  assert.deepEqual(c.requests[0].slice(0, 3), ['getDashboardView', 'session', 'home']);
});
