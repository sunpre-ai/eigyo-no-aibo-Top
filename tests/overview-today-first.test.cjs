const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync('app/index.html', 'utf8');

function fixture(role, view = 'overview', homeScope = 'current') {
  const content = {
    dataset: {}, innerHTML: '', setAttribute() {}, removeAttribute() {},
    querySelector: () => todaySection,
    prepend(section) { this.firstElementChild = section; },
  };
  const todaySection = {}, retry = {}, home = { projects: [{ id: 'case-a' }], user: {} };
  let finish, reject;
  const context = vm.createContext({
    role, token: 'session', tab: view, selected: '', data: home,
    pwaLists: { scope: homeScope, home: { value: home, at: 1 } },
    pwaLoadedView: { key: 'home', scope: 'current', name: 'home' }, pwaPendingView: null,
    pwaOverviewViews: new Set(['overview']),
    pwaDisplayScope: () => 'current',
    pwaTargetView: () => ({ name: context.tab }),
    pwaViewKey: v => (v ?? context.pwaTargetView()).name,
    window: { aiboOperations: {}, aiboWorkspace: { update() {} } },
    $: id => id === 'content' ? content : id === 'pwa-retry-view' ? retry : {},
    escape: String, updateMainNavigation() {}, message() {}, pwaUpdateListSync() {},
    pwaNotificationState: () => ({ ready: true }),
    applyPreviewReadOnly() {}, render: () => context.pwaEnsureDashboardView(),
    visible: () => context.data.projects,
    todayWorkHome: (projects, previewOnly) => `<section>今日の${role}の仕事 ${projects[0].id} ${previewOnly}</section>`,
    pwaApplyConfirmedReports() {}, mergeNotificationSnapshot: value => value,
    mergeSchedulePrioritySnapshot: value => value, nextSchedulePriorityRead: () => 0,
    load() {
      context.loads++;
      return new Promise((resolve, fail) => { finish = resolve; reject = fail; });
    },
    loads: 0,
  });
  for (const [start, end] of [
    ['const pwaViewLabels=', 'function pwaDisplayScope('],
    ['function pwaPromoteOverviewToday(', 'function pwaNotificationState('],
    ['function pwaListRecord(', 'function pwaUpdateListSync('],
  ]) {
    vm.runInContext(source.slice(source.indexOf(start), source.indexOf(end)), context);
  }
  return { context, content, retry, todaySection, finish: () => finish(), fail: () => reject(new Error('取得失敗')) };
}

test('営業・CAD・管理者で同じ役割の仕事を先に表示し、詳細は1回だけ取得する', () => {
  for (const role of ['営業', 'CAD', '管理者']) {
    const { context, content } = fixture(role);
    assert.equal(context.pwaEnsureDashboardView(), false);
    assert.equal(content.dataset.pwaView, 'overview-today');
    assert.ok(content.innerHTML.startsWith(`<section>今日の${role}の仕事 case-a true</section>`));
    assert.match(content.innerHTML, /進捗・予定の詳細/);
    assert.equal(context.loads, 1);
    assert.equal(context.pwaEnsureDashboardView(), false);
    assert.equal(context.loads, 1);
  }
});

test('別の利用者または役割の取得済みデータは使用しない', () => {
  const { context, content } = fixture('CAD', 'overview', 'previous-role');
  assert.equal(context.pwaEnsureDashboardView(), false);
  assert.equal(content.dataset.pwaView, 'loading');
  assert.doesNotMatch(content.innerHTML, /case-a/);
});

test('読込中に別画面へ移動して戻っても再利用し、失敗時は仕事一覧を残して再試行できる', async () => {
  const { context, content, retry, fail } = fixture('営業');
  context.pwaEnsureDashboardView();
  context.tab = 'home';
  assert.equal(context.pwaEnsureDashboardView(), true);
  content.dataset.pwaView = 'home';
  context.tab = 'overview';
  assert.equal(context.pwaEnsureDashboardView(), false);
  assert.equal(content.dataset.pwaView, 'overview-today');
  assert.equal(context.loads, 1);
  fail();
  await new Promise(setImmediate);
  assert.equal(content.dataset.pwaView, 'overview-today-error');
  assert.match(content.innerHTML, /今日の営業の仕事 case-a/);
  assert.match(content.innerHTML, /もう一度読み込む/);
  retry.onclick();
  assert.equal(content.dataset.pwaView, 'overview-today');
  assert.equal(context.loads, 2);
});

test('詳細取得後も今日の仕事を一番上に出す', () => {
  const { context, content, todaySection } = fixture('管理者');
  assert.notEqual(content.firstElementChild, todaySection);
  context.pwaPromoteOverviewToday();
  assert.equal(content.firstElementChild, todaySection);
});
