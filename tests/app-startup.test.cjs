const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

const clientSource = readFileSync('app/operations.js', 'utf8');
const html = readFileSync('app/index.html', 'utf8');
const readSource = html.slice(html.indexOf('async function pwaReadDashboard('), html.indexOf('function pwaAcceptDashboard('));

async function fixture(startup, options = {}) {
  const requests = [], panel = { dataset: {} };
  const errors = [], savedChallenges = [];
  let preparedChallenge = options.preparedChallenge || null;
  const resumeErrors = [...(options.resumeErrors || [])];
  let now = Date.now();
  const window = {
    AIBO_PWA_CONFIG: { mode: 'production', readMethods: ['getPwaPreparedLists', 'getDashboardView'], endpoint: 'https://api.example.test' },
    aiboRememberedDevice: {
      load: async () => ({ id: 'fixture-device', expiresAt: now + 100000, modulus: 'fixture-public-key' }),
      sign: async (_device, nonce) => { assert.ok([options.preparedChallenge?.nonce, 'fixture-nonce'].includes(nonce)); return 'fixture-signature'; },
      takeChallenge: async () => { const value = preparedChallenge; preparedChallenge = null; return value; },
      saveChallenge: async (device, challenge) => savedChallenges.push({ device, challenge }),
    },
    addEventListener() {}, dispatchEvent() {},
  };
  vm.runInNewContext(clientSource, {
    window, navigator: {}, location: { search: '' }, URLSearchParams, AbortSignal, Event,
    Date: class extends Date { static now() { return now; } }, performance,
    document: { querySelector: id => id === '#pwa-startup' ? panel : { replaceChildren() {} } },
    sessionStorage: { setItem() { assert.fail('本番セッションや初期データを永続保存しない'); } },
    fetch: async (_url, request) => {
      const body = JSON.parse(request.body);
      requests.push(body);
      if (body.action === 'resumeDevice' && resumeErrors.length)
        return { ok: true, json: async () => ({ version: 3, ok: false, code: resumeErrors.shift() }) };
      return { ok: true, json: async () => body.action === 'deviceChallenge'
        ? { version: 3, ok: true, nonce: 'fixture-nonce', timings: { serviceMs: 5 } }
        : body.action === 'resumeDevice'
          ? { version: 3, ok: true, token: 'fixture-session', expiresAt: now + 10000, ...(options.readOnlyReview ? { readOnlyReview: true } : {}), ...(startup ? { startup } : {}), ...(options.nextChallenge ? { device: { id: 'fixture-device' }, nextChallenge: options.nextChallenge } : {}) }
          : { version: 3, ok: true, value: { home: { marker: 'normal-home' }, cases: {}, ...(options.refreshTiming?{refreshTiming:{readMs:30}}:{}) } } };
    },
  });
  const api = window.aiboOperations;
  await api.setupLogin(() => {}, error => { if (!options.expectFailure) assert.fail(error); errors.push(error); });
  const context = vm.createContext({
    window, role: '', previewSelection: null, pwaListOpenPending: true, pwaLists: null,
    pwaDisplayScope: () => 'fixture', dailyState: null,
    rpc: (method, token, ...args) => api.invoke(method, [token, ...args]),
  });
  vm.runInContext(readSource, context);
  return { api, context, panel, requests, errors, savedChallenges, expire: () => { now += 20000; } };
}

test('見積予定の事前確認・結果照会では保存番号を発行せず閲覧専用を維持する', async () => {
  for (const stateOnly of [false,true]) {
    const f=await fixture(null);
    const args=[f.api.token(),'q',{action:'rough',rev:0,stateOnly}];
    await f.api.invoke('setQuoteWorkMode',args);
    assert.equal(f.requests.at(-1).requestId,undefined);
    const view=await fixture(null,{readOnlyReview:true});
    await assert.rejects(view.api.invoke('setQuoteWorkMode',[view.api.token(),...args.slice(1)]),{code:'READ_ONLY'});
    assert.ok(!view.requests.some(item=>item.method==='setQuoteWorkMode'));
  }
});

test('案件更新は通信前・応答待ち・本文読込の数値だけを添え、読取を再送しない', async () => {
  const f=await fixture(null,{refreshTiming:true});
  const result=await f.api.invoke('getDashboardView',[f.api.token(),'home']);
  assert.equal(f.requests.at(-1).measureDashboard,true);
  const timing=result.refreshTiming.transport;
  assert.deepEqual(Object.keys(timing).sort(),['attempts','bodyMs','clientBeforeMs','headersMs']);
  assert.equal(timing.attempts,1);
  for(const value of Object.values(timing))assert.ok(Number.isFinite(value)&&value>=0);
  assert.equal(f.requests.filter(r=>r.method==='getDashboardView').length,1);
  for(const role of ['管理者','CAD','営業']){
    await f.api.invoke('getDashboardView',[f.api.token(),'home','','','',role]);
    assert.equal(f.requests.at(-1).args[1],role==='管理者'?'home-visible-v1':'');
  }
});

test('閲覧専用の表示では案内と入力制限を出し、月・日付の閲覧操作は残す', () => {
  const nodes = { 'admin-preview-banner': {}, notifications: { disabled: true } };
  const input = { disabled: false, closest: () => null };
  const filter = { disabled: false, closest: id => id === '#sales-movement-month-form' };
  const context = vm.createContext({ data: { readOnlyReview: true }, role: '管理者', $: id => nodes[id], document: { querySelectorAll: selector => selector.startsWith('#content') ? [input, filter] : [] } });
  vm.runInContext(html.match(/^function applyPreviewReadOnly\(\).*$/m)[0], context);
  context.applyPreviewReadOnly();
  assert.equal(nodes['admin-preview-banner'].hidden, false);
  assert.match(nodes['admin-preview-banner'].textContent, /閲覧専用/);
  assert.equal(input.disabled, true);
  assert.equal(filter.disabled, false);
  assert.equal(nodes.notifications.disabled, false);
});

test('閲覧専用の端末復元後は読取を許可し、保存・既読・通知を通信前に拒否する', async () => {
  const f = await fixture(null, { readOnlyReview: true });
  await f.api.invoke('getPwaPreparedLists', [f.api.token()]);
  const before = f.requests.length;
  for (const method of ['saveCaseProgress', 'markNotificationRead', 'submitDailyReport'])
    await assert.rejects(f.api.invoke(method, [f.api.token()]), { code: 'READ_ONLY' });
  assert.equal(f.requests.length, before);
  f.api.forget();
  await assert.rejects(f.api.invoke('getPwaPreparedLists', ['fixture-session']), { code: 'SESSION_EXPIRED' });
});

test('認証済みの初期一覧でホームを表示し、3回目のAPI通信を省く', async () => {
  const lists = { home: { marker: 'initial-home' }, cases: {}, notifications: { items: [] } };
  const f = await fixture({ lists, timings: { sessionMs: 20, dataMs: 30 } });
  const result = await f.context.pwaReadDashboard({ name: 'home' }, f.api.token());
  assert.equal(result.snapshot, lists.home);
  assert.equal(result.lists, lists);
  assert.deepEqual(f.requests.map(r => r.action), ['deviceChallenge', 'resumeDevice']);
  assert.equal(f.requests[1].startup, true);
  assert.equal(f.requests[0].startup, true);
  assert.equal(f.panel.dataset.serverChallengeMs, '5');
  assert.deepEqual(JSON.parse(f.panel.dataset.startupProfile), { sessionMs: 20, dataMs: 30 });
  assert.equal(f.panel.dataset.serverSessionMs, '20');
  assert.equal(f.panel.dataset.serverDataMs, '30');
  assert.equal(f.api.takeStartup(f.api.token()), null);
});

test('初期一覧がない場合も同梱ホームを使い、二重に取得しない', async () => {
  const home = { marker: 'live-home' }, f = await fixture({ lists: null, home });
  const result = await f.context.pwaReadDashboard({ name: 'home' }, f.api.token());
  assert.equal(result.snapshot, home);
  assert.equal(f.requests.length, 2);
});

test('旧GASの応答や再取得では従来のAPIへ戻り、起動時だけサマリーを省く', async () => {
  const f = await fixture(null);
  const result = await f.context.pwaReadDashboard({ name: 'home' }, f.api.token());
  assert.equal(result.snapshot.marker, 'normal-home');
  assert.equal(f.requests.length, 3);
  assert.deepEqual(f.requests[2].args, ['', '', '', 'startup']);
});

test('初期データは別セッション・認証切れ・ログアウト後に取り出せない', async () => {
  const bundle = { home: {} }, f = await fixture(bundle);
  assert.equal(f.api.takeStartup('other-session'), null);
  assert.equal(f.api.takeStartup(f.api.token()), bundle);
  const expired = await fixture(bundle);
  expired.expire();
  assert.equal(expired.api.takeStartup('fixture-session'), null);
  const loggedOut = await fixture(bundle);
  loggedOut.api.forget();
  assert.equal(loggedOut.api.takeStartup('fixture-session'), null);
});

test('管理者の閲覧プレビューに初期の本人データを流用しない', async () => {
  const f = await fixture({ lists: { home: { marker: 'wrong-user' }, cases: {} } });
  f.context.previewSelection = { alias: 'other-cad', role: 'CAD' };
  const result = await f.context.pwaReadDashboard({ name: 'home' }, f.api.token());
  assert.equal(result.snapshot.marker, 'normal-home');
  assert.deepEqual(f.requests.at(-1).args, ['other-cad', 'CAD', '', 'startup']);
});

test('事前取得した公開チャレンジでも毎回署名し、1回の通信で認証と初期表示を行う', async () => {
  const preparedChallenge = { nonce: 'c'.repeat(64), expiresAt: Date.now() + 100000 };
  const nextChallenge = { nonce: 'd'.repeat(64), expiresAt: Date.now() + 100000 };
  const f = await fixture({ home: {} }, { preparedChallenge, nextChallenge });
  assert.deepEqual(f.requests.map(r => r.action), ['resumeDevice']);
  assert.equal(f.requests[0].nonce, preparedChallenge.nonce);
  assert.equal(f.requests[0].signature, 'fixture-signature');
  assert.equal(f.requests[0].prefetchChallenge, true);
  assert.equal(f.savedChallenges[0].challenge, nextChallenge);
  assert.equal(f.panel.dataset.preparedChallenge, 'true');
});

test('事前チャレンジが失効・使用済みなら通常取得に一度だけ戻る', async () => {
  const f = await fixture({ home: {} }, {
    preparedChallenge: { nonce: 'c'.repeat(64), expiresAt: Date.now() + 100000 },
    resumeErrors: ['SESSION_EXPIRED'],
  });
  assert.deepEqual(f.requests.map(r => r.action), ['resumeDevice', 'deviceChallenge', 'resumeDevice']);
  assert.equal(f.requests[2].nonce, 'fixture-nonce');
  assert.equal(f.panel.dataset.preparedChallenge, 'fallback');
  assert.equal(f.api.token(), 'fixture-session');
});

test('BUSYではチャレンジ取得を連打せず、認証失敗を利用者へ返す', async () => {
  const f = await fixture(null, {
    preparedChallenge: { nonce: 'c'.repeat(64), expiresAt: Date.now() + 100000 },
    resumeErrors: ['BUSY'], expectFailure: true,
  });
  assert.equal(f.requests.length, 1);
  assert.equal(f.api.token(), '');
  assert.match(f.errors[0], /ほかの処理/);
});
