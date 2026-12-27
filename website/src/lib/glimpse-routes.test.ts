import assert from 'node:assert/strict';
import test from 'node:test';
import { getGlimpseRewrites } from './glimpse-routes';

test('independently deployed Glims retains its /glims public URL', () => {
  assert.deepEqual(getGlimpseRewrites('https://glims.example.com').beforeFiles, [
    { source: '/glims', destination: 'https://glims.example.com/' },
    { source: '/glims/:path*', destination: 'https://glims.example.com/:path*' },
  ]);
  for (const origin of ['http://glims.example.com', 'https://user:password@glims.example.com', 'https://glims.example.com/nested']) {
    assert.throws(() => getGlimpseRewrites(origin));
  }
});

test('Glims routes preserve the public URL and leave asset requests outside the SPA fallback', () => {
  const routes = getGlimpseRewrites();
  assert.deepEqual(routes.beforeFiles, [{ source: '/glims', destination: '/glims/index.html' }]);
  const pattern = new RegExp(`^${routes.fallback[0].source.replace(':path(', '(?:')}$`);
  for (const pathname of ['/glims/reels', '/glims/post/abc', '/glims/privacy-policy', '/glims/messages']) {
    assert.ok(pattern.test(pathname), pathname);
  }
  for (const pathname of ['/privacy-policy', '/api/users', '/glims/_expo/static/missing.js', '/glims/assets/missing.png', '/glims/favicon.ico']) {
    assert.equal(pattern.test(pathname), false, pathname);
  }
});
