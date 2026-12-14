const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

test('本番PWAの更新では古いHTTPキャッシュを使わず、画面資材を取り直す', async () => {
  const scope = 'https://example.test/eigyo-no-aibo-Top/app/';
  const handlers = new Map();
  let requests;
  let installed;
  let activated = 0;
  let index = readFileSync('app/index.html', 'utf8');
  const self = {
    skipWaiting: async () => { activated++; },
    registration: { scope },
    addEventListener: (event, handler) => handlers.set(event, handler),
  };
  const caches = { open: async () => ({
    addAll: async (values) => { requests = values; },
    match: async () => new Response(index),
  }) };
  vm.runInNewContext(readFileSync('app/service-worker.js', 'utf8'), { self, caches, URL, Request });
  handlers.get('install')({ waitUntil: (value) => { installed = value; } });
  await installed;

  assert.ok(requests.some((request) => request.url === scope + 'index.html'));
  const illustration = index.match(/<header class="quote-board-heading">.*?<img src="\.\/([^"]+)"/)?.[1];
  assert.ok(illustration && readFileSync('app/' + illustration).length > 0);
  assert.ok(requests.some(request => request.url === scope + illustration));
  assert.ok(requests.every((request) => request.url.startsWith(scope) && request.cache === 'reload'));
  assert.equal(activated, 1);
  index = '<html>切り替え前の画面</html>';
  handlers.get('install')({ waitUntil: (value) => { installed = value; } });
  await assert.rejects(installed, /版が一致しません/);
  assert.equal(activated, 1);
});
