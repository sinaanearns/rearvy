import assert from "node:assert/strict";
import { test } from "node:test";

import { getWebSecurityHeaders } from "./web-headers";

test("standard pages allow voice-note blobs and Glims also allows hosted videos", () => {
  const social = getWebSecurityHeaders({ isDevelopment: false, isSocialApp: true });
  const standard = getWebSecurityHeaders({ isDevelopment: false });
  assert.match(social["Content-Security-Policy"], /media-src 'self' blob: https:/);
  assert.match(standard["Content-Security-Policy"], /media-src 'self' blob:$/);
  assert.doesNotMatch(social["Content-Security-Policy"], /unsafe-eval/);
});

test("production web headers keep browser security policy strict", () => {
  const headers = getWebSecurityHeaders({
    isDevelopment: false,
  });

  assert.equal(headers["X-Content-Type-Options"], "nosniff");
  assert.equal(headers["Strict-Transport-Security"], "max-age=63072000; includeSubDomains; preload");
  assert.doesNotMatch(headers["Content-Security-Policy"], /code\.rearvy\.com/);
  assert.doesNotMatch(headers["Content-Security-Policy"], /unsafe-eval/);
  assert.match(headers["Content-Security-Policy"], /script-src [^;]*https:\/\/www\.gstatic\.com\/firebasejs\/11\.1\.0\//);
});

test("development web headers allow only the local development origins", () => {
  const headers = getWebSecurityHeaders({
    isDevelopment: true,
  });

  assert.match(headers["Content-Security-Policy"], /unsafe-eval/);
  assert.match(headers["Content-Security-Policy"], /http:\/\/localhost:\*/);
  assert.match(headers["Content-Security-Policy"], /ws:\/\/127\.0\.0\.1:\*/);
});
