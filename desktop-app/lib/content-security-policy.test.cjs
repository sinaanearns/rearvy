const assert = require("node:assert/strict");
const test = require("node:test");

const {
  applyDesktopContentSecurityPolicy,
  buildDesktopContentSecurityPolicy,
} = require("./content-security-policy.cjs");

test("packaged desktop CSP never permits eval", () => {
  const policy = buildDesktopContentSecurityPolicy({ isDevelopment: false });

  assert.doesNotMatch(policy, /'unsafe-eval'/);
  assert.match(policy, /object-src 'none'/);
  assert.match(policy, /base-uri 'self'/);
  assert.match(policy, /connect-src[^;]*http:\/\/127\.0\.0\.1:\*/);
});

test("development CSP can opt into eval for the Next development runtime", () => {
  const policy = buildDesktopContentSecurityPolicy({ isDevelopment: true });

  assert.match(policy, /script-src[^;]*'unsafe-eval'/);
});

test("desktop CSP is injected only into packaged local documents", () => {
  const originalHeaders = {
    "X-Rearvy-Web": ["1"],
  };

  const hardenedHeaders = applyDesktopContentSecurityPolicy({
    responseHeaders: originalHeaders,
    isPackaged: true,
    isLocalAppUrl: true,
    resourceType: "mainFrame",
  });
  assert.equal(originalHeaders["Content-Security-Policy"], undefined);
  assert.match(
    hardenedHeaders["Content-Security-Policy"][0],
    /default-src 'self'/
  );

  for (const params of [
    { isPackaged: false, isLocalAppUrl: true, resourceType: "mainFrame" },
    { isPackaged: true, isLocalAppUrl: false, resourceType: "mainFrame" },
    { isPackaged: true, isLocalAppUrl: true, resourceType: "script" },
  ]) {
    assert.deepEqual(
      applyDesktopContentSecurityPolicy({
        responseHeaders: originalHeaders,
        ...params,
      }),
      originalHeaders
    );
  }
});
