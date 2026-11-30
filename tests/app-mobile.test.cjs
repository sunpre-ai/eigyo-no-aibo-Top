const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('本アプリは端末幅に合わせ、利用者の拡大操作を制限しない', () => {
  const html = fs.readFileSync('app/index.html', 'utf8');
  const tags = [...html.matchAll(/<meta\b[^>]*name=["']viewport["'][^>]*>/gi)];
  assert.equal(tags.length, 1);
  assert.match(tags[0][0], /width=device-width/);
  assert.match(tags[0][0], /initial-scale=1/);
  assert.doesNotMatch(tags[0][0], /user-scalable\s*=\s*no|maximum-scale\s*=/i);
});
