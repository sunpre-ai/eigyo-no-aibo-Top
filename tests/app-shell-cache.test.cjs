const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

test('本番PWAの更新では古いHTTPキャッシュを使わず、画面資材を取り直す', async () => {
  const scope = 'https://example.test/eigyo-no-aibo-Top/app/';
  const handlers = new Map();
  let requests;
  let installed;
  const self = {
    registration: { scope },
    addEventListener: (event, handler) => handlers.set(event, handler),
  };
  const caches = { open: async () => ({ addAll: async (values) => { requests = values; } }) };
  vm.runInNewContext(readFileSync('app/service-worker.js', 'utf8'), { self, caches, URL, Request });
  handlers.get('install')({ waitUntil: (value) => { installed = value; } });
  await installed;

  assert.ok(requests.some((request) => request.url === scope + 'index.html'));
  assert.ok(requests.every((request) => request.url.startsWith(scope) && request.cache === 'reload'));
});
