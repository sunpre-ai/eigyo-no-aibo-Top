const { test } = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  vm = require('node:vm');
const read = (f) => fs.readFileSync('app/' + f, 'utf8');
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
