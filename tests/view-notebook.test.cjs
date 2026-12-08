const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');

const window = {};
vm.runInNewContext(readFileSync('app/view-notebook.js', 'utf8'), { window, structuredClone });

function fixture() {
  const rows = new Map(), calls = [];
  let captured;
  let active = { scope: 'one-CAD', session: 'current-login', role: 'CAD' };
  let permission = 'permission-first';
  let changed = 0;
  let now = 1;
  const store = {
    read: async scope => Array.from(rows.get(scope)?.values() || []),
    write: async row => {
      if (!rows.has(row.scope)) rows.set(row.scope, new Map());
      rows.get(row.scope).set(row.name, structuredClone(row));
    },
    remove: async (scope, matches = () => true) => {
      const records = rows.get(scope);
      if (!records) return;
      for (const name of records.keys()) if (matches(name)) records.delete(name);
      if (!records.size) rows.delete(scope);
    },
  };
  const book = window.aiboViewNotebook.create({
    context: () => active,
    views: () => ['details', 'cases', 'daily', 'prevention', 'troubles'],
    async fetch(actor, wanted) {
      calls.push(wanted);
      if (captured) await captured.promise;
      return { role: actor.role, available: true, permissions: permission, revision: 'revision-' + permission,
        syncedAt: now, today: '2026-12-08',
        views: Object.fromEntries(wanted.map(name => [name, { today: '2026-12-08', name }])) };
    },
    storage: store,
    permissionsChanged: () => changed++,
    now: () => now,
  });
  return {
    book, rows, calls, changed: () => changed,
    switchUser: scope => { active = { ...active, scope, session: 'next-login' }; },
    setPermission: next => { permission = next; now += 60_000; },
    delay() {
      let resume;
      captured = { promise: new Promise(resolve => { resume = resolve; }) };
      return () => { captured = null; resume(); };
    },
  };
}

test('ログイン後の同期だけで、まだ開いていない画面を一括で準備する', async () => {
  const f = fixture();
  assert.equal(f.book.record('dashboard:prevention'), null);
  await f.book.sync();
  assert.equal(f.book.record('dashboard:prevention').value.name, 'prevention');
  assert.equal(f.book.record('dashboard:details').value.name, 'details');
  assert.deepEqual(f.calls.map(views => [...views]), [[], ['details'], ['cases', 'daily', 'prevention', 'troubles']]);
  await f.book.sync(true);
  assert.equal(f.calls.length, 4);
});

test('以前の控えは権限照合前に出さず、権限が変わったら古い控えを破棄する', async () => {
  const f = fixture();
  f.rows.set('one-CAD', new Map([['dashboard:obsolete', {
    scope: 'one-CAD', name: 'dashboard:obsolete', permissions: 'expired',
    record: { value: { name: '架空の旧担当情報' }, at: 1 },
  }]]));
  assert.equal(f.book.record('dashboard:obsolete'), null);
  await f.book.sync();
  assert.equal(f.changed(), 1);
  assert.equal(f.book.record('dashboard:obsolete'), null);
  const former = f.book.authorized();
  f.setPermission('next');
  await f.book.sync(true);
  assert.equal(f.changed(), 2);
  f.book.remember('obsolete-lookup', { name: '架空' }, 120_000, former);
  assert.equal(f.book.record('obsolete-lookup'), null);
});

test('アカウント切替後に届いた同期を破棄し、ログアウトでは使用した控えを消す', async () => {
  const f = fixture();
  const resume = f.delay();
  const pending = f.book.sync();
  f.switchUser('two-CAD');
  resume();
  await pending;
  assert.equal(f.book.record('dashboard:details'), null);
  assert.equal(f.rows.has('one-CAD'), false);
  await f.book.sync();
  assert.equal(f.book.record('dashboard:details').value.name, 'details');
  await f.book.forget();
  assert.equal(f.rows.has('two-CAD'), false);
  assert.equal(f.book.record('dashboard:details'), null);
});

test('保存後に遅れて届いた読み取りで、最新情報や下書きが消えない', async () => {
  const f = fixture();
  await f.book.sync();
  const beforeSave = f.book.authorized();
  f.book.remember('lookup:report', { name: '保存前' }, 20, beforeSave);
  f.book.remember('draft:form', { name: '入力中' }, 20, beforeSave);
  f.book.discardLookups();
  f.book.remember('lookup:report', { name: '遅れて到着' }, 30, beforeSave);
  assert.equal(f.book.record('lookup:report'), null);
  assert.equal(f.book.record('draft:form').value.name, '入力中');
  f.book.remember('lookup:report', { name: '保存後' }, 31, f.book.authorized());
  assert.equal(f.book.record('lookup:report').value.name, '保存後');
});
