const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');

const window = {};
vm.runInNewContext(readFileSync('app/work-notebook.js', 'utf8'), { window, crypto: { randomUUID } });

function fixture() {
  let context = { scope: 'first' };
  const rows = new Map(), receipts = new Map(), sent = [];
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
      operations: ids.map(id => receipts.get(id)).filter(Boolean),
    }),
    accept: async (_actor, operation) => {
      sent.push(operation.id);
      await accepted;
      return { id: operation.id, state: '受付済' };
    },
  });
  return { notebook, rows, receipts, sent, deliver, switchUser: next => { context = { scope: next }; } };
}

const queued = { caseId: 'fictional-case', kind: 'caseProgress', args: ['CAD', '図面作成中'], before: {} };
const finishAsync = () => new Promise(resolve => setImmediate(resolve));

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
