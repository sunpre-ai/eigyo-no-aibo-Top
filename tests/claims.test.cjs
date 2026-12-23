const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  vm = require('node:vm');
const read = (f) => fs.readFileSync('app/' + f, 'utf8');
test('ホーム障害時も管理用APIの許可と同じセッションが必要', async () => {
  let token = 'test', calls = 0;
  const operations = {
    token: () => token,
    async invoke(method, args) {
      assert.equal(method, 'getClaimRegister');
      assert.equal(args.join(','), 'test,read');
      calls++;
      if (calls === 1) throw Error('権限なし');
      token = '';
      return {rows: []};
    }
  };
  const window = { addEventListener() {}, aiboOperations: operations };
  const document = { addEventListener() {} };
  vm.runInNewContext(read('claims.js'), {window, document});
  const open = window.aiboClaims.openFromStartup;
  assert.equal(await open('', {}), false);
  assert.equal(await open('test', {hidden: true}), false);
  operations.productionRead = true;
  assert.equal(await open('test', {}), false);
  operations.productionRead = false;
  assert.equal(calls, 0);
  await assert.rejects(open('test', {}), /権限なし/);
  assert.equal(await open('test', {}), false);
  assert.equal(calls, 2);
});
test('クレームの画面に受付原文・接続先・端末の試作保存を埋め込まない', () => {
  const page = read('claims.html');
  assert.doesNotMatch(
    page,
    /https?:\/\/|127\.0\.0\.1|localStorage|sessionStorage|(?:originalRows|siteCatalog|meetingSource)=\[\s*[\[{]|fetch\(/,
  );
  assert.match(page, /default-src 'none'/);
  new vm.Script(page.split('<script>')[1].split('</script>')[0]);
  const config = { window: {} };
  vm.runInNewContext(read('configuration.js'), config);
  assert.ok(config.window.AIBO_PWA_CONFIG.readMethods.includes('getClaimRegister'));
  assert.ok(!config.window.AIBO_PWA_CONFIG.readMethods.includes('saveClaimRegister'));
  for (const f of ['claims.js', 'claims.html'])
    assert.ok(read('service-worker.js').includes('./' + f));
});
test('代理・確認用・未許可の画面は新しい一覧を開かず従来の表示を使う', () => {
  const window = { addEventListener() {}, aiboOperations: { productionRead: false } };
  const document = { addEventListener() {} };
  vm.runInNewContext(read('claims.js'), { window, document });
  const data = { prevention: { canReview: true } };
  for (const d of [
    {},
    { ...data, adminPreview: true },
    { ...data, readOnlyReview: true },
    { ...data, user: { readOnlyReview: true } },
  ])
    assert.equal(window.aiboClaims.open(d, 'test'), false);
  assert.equal(window.aiboClaims.open(data, ''), false);
});
