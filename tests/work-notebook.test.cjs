const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');

const window = {};
vm.runInNewContext(readFileSync('app/work-notebook.js', 'utf8'), { window, crypto: { randomUUID } });

function fixture(onChange, kinds = ['caseProgress', 'caseSchedule'], progressAvailable) {
  let context = { scope: 'first' };
  const rows = new Map(), receipts = new Map(), sent = [], applied = [];
  let deliver;
  const accepted = new Promise(resolve => { deliver = resolve; });
  const notebook = window.aiboWorkNotebook.create({
    context: () => context,
    store: {
      list: async owner => [...rows.values()].filter(record => record.owner === owner),
      put: async record => rows.set(record.id, structuredClone(record)),
      remove: async id => rows.delete(id),
    },
    check: async (actor, ids) => ({
      owner: actor.scope,
      accepting: true,
      kinds,
      progressAvailable,
      operations: ids.map(id => receipts.get(id)).filter(Boolean),
    }),
    accept: async (_actor, operation) => {
      sent.push(operation.id);
      const response = await accepted;
      return { id: operation.id, state: '受付済', ...response };
    },
    onChange,
    onApplied: (actor, kind) => applied.push([actor.scope,kind]),
  });
  return { notebook, rows, receipts, sent, deliver, applied, switchUser: next => { context = { scope: next }; } };
}

const queued = { caseId: 'fictional-case', kind: 'caseProgress', args: ['CAD', '図面作成中'], before: {} };
const finishAsync = () => new Promise(resolve => setImmediate(resolve));

test('日程変更だけが有効な接続先では、他の保存を従来の保存処理へ返す', async () => {
  const f = fixture(undefined, ['caseSchedule']);
  await f.notebook.poll(true);
  assert.equal(await f.notebook.enqueue(queued), false);
  assert.equal(f.rows.size, 0);
  assert.equal(f.sent.length, 0);
  assert.equal(await f.notebook.enqueue({ ...queued, kind: 'caseSchedule' }), true);
  assert.equal(f.rows.size, 1);
  assert.equal(f.sent.length, 1);
  f.deliver();
  await finishAsync();
});

test('進捗の受付が有効な接続先では、旧画面向けの種類一覧に進捗がなくても保存できる', async () => {
  const f = fixture(undefined, ['caseSchedule'], true);
  await f.notebook.poll(true);
  assert.equal(f.notebook.supports('caseProgress'), true);
  assert.equal(await f.notebook.enqueue({ ...queued, caseLabel: '架空案件' }), true);
  assert.equal(f.notebook.pending(queued.caseId, 'caseProgress', 'CAD').caseLabel, '架空案件');
  f.deliver();
  await finishAsync();
});

test('予定確認は端末保存や受付だけで確定せず、本人の反映結果が届いてから一覧を更新する',async()=>{
  const f=fixture(undefined,['planReview']);
  await f.notebook.poll(true);
  assert.equal(await f.notebook.enqueue({...queued,kind:'planReview',args:['A|plan','r','2026-12-15']}),true);
  f.deliver();
  await finishAsync();
  assert.deepEqual(f.applied,[]);
  const id=f.sent[0];
  f.receipts.set(id,{id,state:'反映済',finishedAt:150});
  await f.notebook.poll(true);
  await f.notebook.poll(true);
  assert.deepEqual(f.applied,[['first','planReview']]);
});

test('サーバー応答を待つ前に端末へ保存し、古い控えが残る間も自分の入力を表示できる', async () => {
  const f = fixture();
  await f.notebook.poll(true);
  assert.equal(await f.notebook.enqueue(queued), true);
  const operation = [...f.rows.values()][0];
  assert.equal(operation.state, '未送信');
  assert.equal(f.sent[0], operation.id);
  assert.equal(f.notebook.pending(queued.caseId, 'caseProgress', 'CAD').id, operation.id);
  f.deliver();
  await finishAsync();
  f.receipts.set(operation.id, { id: operation.id, state: '反映済', finishedAt: 150 });
  await f.notebook.poll(true);
  assert.equal(f.rows.size, 1);
  f.notebook.usePrepared(150);
  await f.notebook.poll(true);
  assert.equal(f.rows.size, 0);
});

test('営業・CADの保存は個別に端末へ記録し、同じ役割の前の入力だけを差し替え元にする', async () => {
  const f = fixture();
  await f.notebook.poll(true);
  assert.equal(f.notebook.supports('caseProgress'), true);
  const sales = { ...queued, args: ['営業', '承認待ち'] };
  await f.notebook.enqueue(sales);
  const first = f.notebook.pending(sales.caseId, 'caseProgress', '営業');
  await f.notebook.enqueue(queued);
  assert.equal(f.notebook.pending(queued.caseId, 'caseProgress', 'CAD').previousId, undefined);
  await f.notebook.enqueue({ ...sales, args: ['営業', '承認取得済み'] });
  const latest = f.notebook.pending(sales.caseId, 'caseProgress', '営業');
  assert.equal(latest.id === first.id, false);
  assert.equal(latest.previousId, first.id);
  assert.equal(latest.state, '未送信');
  f.deliver();
  await finishAsync();
});

test('手元に保存するとボタンが短く動き、動きを減らす設定では表示だけを変える', () => {
  const html = readFileSync('app/index.html', 'utf8');
  const start = html.indexOf('const pwaProgressFeedbackTimers=');
  const end = html.indexOf('\nasync function pwaSubmitCaseProgress(', start);
  for (const reducedMotion of [false, true]) {
    let duration;
    let restore;
    const button = {
      dataset: {}, textContent: '進捗を保存',
      hasAttribute: () => false,
      animate: (_keyframes, options) => { duration = options.duration; },
    };
    const show = vm.runInNewContext(html.slice(start, end) + '\npwaProgressSaveFeedback;', {
      window: { matchMedia: () => ({ matches: reducedMotion }) },
      setTimeout: callback => { restore = callback; }, clearTimeout() {},
    });
    show(button);
    assert.equal(button.textContent, '✓ 保存しました');
    assert.equal(duration, reducedMotion ? undefined : 240);
    restore();
    assert.equal(button.textContent, '進捗を保存');
  }
});

test('別の利用者へ切り替えると、端末にある前の利用者の保存内容を見せない', async () => {
  const f = fixture();
  await f.notebook.poll(true);
  await f.notebook.enqueue(queued);
  f.switchUser('second');
  f.notebook.sync();
  f.deliver();
  await finishAsync();
  await f.notebook.poll(true);
  assert.equal(f.rows.size, 1);
  assert.equal(f.notebook.pending(queued.caseId, 'caseProgress', 'CAD'), undefined);
});

test('日程競合を画面に出し、後着の受付応答や再保存で警告を消さない', async () => {
  const alert = { hidden: true }, line = { textContent: '' }, button = { hidden: true };
  const html = readFileSync('app/index.html', 'utf8');
  const start = html.indexOf('function pwaShowWorkNotebookAlert(');
  const end = html.indexOf('\nconst pwaWorkNotebookScheduleReview=', start);
  const nodes = { 'pwa-work-notebook-alert': alert, 'pwa-work-notebook-message': line,
    'pwa-work-notebook-review-open': button };
  const showAlert = vm.runInNewContext(html.slice(start, end) + '\npwaShowWorkNotebookAlert;', {
    $: id => nodes[id], pwaWorkNotebookScheduleReview: { sync() {} }, pwaShowNotebookProgressLinks: () => false,
  });
  const f = fixture(showAlert);
  const schedule = { caseId: 'fixture', kind: 'caseSchedule', args: [{ shipping: '2026-12-11' }] };
  await f.notebook.poll(true);
  assert.equal(await f.notebook.enqueue(schedule), true);
  assert.equal(alert.hidden, true);
  const [row] = f.rows.values();
  f.receipts.set(row.id, { id: row.id, state: '要確認', reason: 'scheduleConflict', finishedAt: 200 });
  await f.notebook.poll(true);
  assert.match(line.textContent, /要確認.*日程の変更が競合.*自動反映を止めました/);
  assert.equal(button.hidden, false);
  assert.equal(alert.hidden, false);
  f.deliver();
  await finishAsync();
  assert.equal(f.rows.get(row.id).reason, 'scheduleConflict');
  assert.equal(f.rows.get(row.id).state, '要確認');
  assert.equal(await f.notebook.enqueue(schedule), true);
  assert.equal(f.rows.has(row.id), true);
  assert.equal(alert.hidden, false);
  f.receipts.set(row.id, { id: row.id, state: '確認済', finishedAt: 300 });
  await f.notebook.poll(true);
  assert.equal(f.rows.has(row.id), false);
  assert.equal(alert.hidden, true);
  assert.equal(button.hidden, true);
});

test('受付応答で日程競合が分かった端末にもその場で知らせる', async () => {
  let visible;
  const f = fixture(review => { visible = review; });
  await f.notebook.poll(true);
  await f.notebook.enqueue({ caseId: 'fixture', kind: 'caseSchedule', args: [{ shipping: '2026-12-10' }] });
  f.deliver({ state: '要確認', reason: 'scheduleConflict' });
  await finishAsync();
  assert.equal(visible[0].reason, 'scheduleConflict');
  assert.equal(visible[0].args[0].shipping, '2026-12-10');
});

test('要確認の進捗は案件と役割ごとにまとめ、本人が使える役割だけに開くボタンを出す', () => {
  const html = readFileSync('app/index.html', 'utf8');
  const start = html.indexOf('function pwaShowNotebookProgressLinks(');
  const end = html.indexOf('\nfunction pwaShowWorkNotebookAlert(', start);
  let opened;
  const links = { dataset: {}, replaceChildren(...nodes) { this.nodes = nodes; } };
  const render = vm.runInNewContext(html.slice(start, end) + '\npwaShowNotebookProgressLinks;', {
    $: () => links,
    data: { user: { roles: ['営業', 'CAD'] }, projects: [{ id: 'a', site: '架空の営業案件' }] },
    document: { createElement: () => ({}) },
    pwaOpenNotebookProgress: item => { opened = item; },
  });
  const sales = { kind: 'caseProgress', caseId: 'a', args: ['営業'] };
  const cad = { kind: 'caseProgress', caseId: 'b', args: ['CAD'], caseLabel: '架空のCAD案件' };
  assert.equal(render([sales, { ...sales }, cad, { ...cad, args: ['管理者'] }, { ...sales, kind: 'caseSchedule' }]), true);
  assert.deepEqual(links.nodes.map(button => button.textContent), ['架空の営業案件・営業の進捗を開く', '架空のCAD案件・CADの進捗を開く']);
  links.nodes[1].onclick();
  assert.equal(opened, cad);
  assert.equal(render([]), false);
  assert.equal(links.hidden, true);
});
