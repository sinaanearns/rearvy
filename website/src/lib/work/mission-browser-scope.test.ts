import assert from "node:assert/strict";
import test from "node:test";

import {
  evaluateMissionBrowserUrl,
  isMissionBrowserScopedTool,
} from "./mission-browser-scope";

test("public-web mode allows normal public HTTP origins and blocks local or credential-bearing URLs", () => {
  assert.equal(
    evaluateMissionBrowserUrl("https://example.com/path", {
      access: "public_web",
      domains: [],
    }).allowed,
    true
  );
  for (const url of [
    "http://localhost:3000",
    "http://127.0.0.1/admin",
    "http://10.0.0.1/",
    "http://169.254.169.254/latest/meta-data",
    "https://user:password@example.com/",
    "file:///etc/passwd",
  ]) {
    assert.equal(
      evaluateMissionBrowserUrl(url, {
        access: "public_web",
        domains: [],
      }).allowed,
      false,
      url
    );
  }
});

test("allowlist mode permits exact hosts and subdomains but not lookalikes", () => {
  const scope = { access: "allowlist" as const, domains: ["example.com"] };
  assert.equal(evaluateMissionBrowserUrl("https://example.com", scope).allowed, true);
  assert.equal(
    evaluateMissionBrowserUrl("https://docs.example.com/page", scope).allowed,
    true
  );
  assert.equal(
    evaluateMissionBrowserUrl("https://example.com.evil.test", scope).allowed,
    false
  );
});

test("browser scope applies only to tools that can navigate to new URLs", () => {
  assert.equal(isMissionBrowserScopedTool("runBrowserTask"), true);
  assert.equal(isMissionBrowserScopedTool("fetchWebPage"), true);
  assert.equal(isMissionBrowserScopedTool("controlBrowserSession"), false);
  assert.equal(isMissionBrowserScopedTool("searchWeb"), false);
});
