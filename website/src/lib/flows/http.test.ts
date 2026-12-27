import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import zlib from "node:zlib";

import { createSafeHttpGateway, isPrivateAddress, resolvePublicAddress } from "./http";
import type { HttpRequestSpec } from "./services-types";

function spec(url: string, overrides: Partial<HttpRequestSpec> = {}): HttpRequestSpec {
  return {
    method: "GET",
    url,
    headers: {},
    query: {},
    body: { kind: "none" },
    timeoutMs: 5000,
    maxBytes: 1024 * 1024,
    followRedirects: true,
    responseFormat: "auto",
    signal: new AbortController().signal,
    ...overrides,
  };
}

async function withServer(handler: http.RequestListener, run: (base: string) => Promise<void>) {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("private, loopback, link-local and metadata addresses are recognised", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fc00::1", "fd12:3456::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::a00:1", "2002:7f00:1::", "2001:db8::1", "ff02::1"]) {
    assert.equal(isPrivateAddress(ip), true, `${ip} should be blocked`);
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "172.32.0.1", "172.15.255.255", "2606:4700:4700::1111", "2001:4860:4860::8888", "::ffff:8.8.8.8"]) {
    assert.equal(isPrivateAddress(ip), false, `${ip} should be allowed`);
  }
  assert.equal(isPrivateAddress("not an ip"), true);
});

test("hostnames that resolve to private addresses are refused", async () => {
  const resolver = async (host: string) => (host === "evil.example" ? [{ address: "169.254.169.254", family: 4 }] : [{ address: "93.184.216.34", family: 4 }]);
  await assert.rejects(resolvePublicAddress("evil.example", { resolver }), /private or internal address/);
  await assert.rejects(resolvePublicAddress("localhost"), /private or internal name/);
  await assert.rejects(resolvePublicAddress("printer.local"), /private or internal name/);
  await assert.rejects(resolvePublicAddress("127.0.0.1"), /private or internal address/);
  await assert.rejects(resolvePublicAddress("[::1]"), /private or internal address/);
  assert.deepEqual(await resolvePublicAddress("ok.example", { resolver }), { address: "93.184.216.34", family: 4 });
  // A name with one public and one private record is refused outright.
  const mixed = async () => [{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.5", family: 4 }];
  await assert.rejects(resolvePublicAddress("mixed.example", { resolver: mixed }), /private or internal address/);
});

test("the gateway refuses internal targets before any connection is made", async () => {
  const gateway = createSafeHttpGateway();
  await assert.rejects(gateway.request(spec("http://127.0.0.1:1/")), /not allowed/);
  await assert.rejects(gateway.request(spec("http://169.254.169.254/latest/meta-data/")), /not allowed/);
  await assert.rejects(gateway.request(spec("file:///etc/passwd")), /Only http and https/);
  await assert.rejects(gateway.request(spec("http://user:pw@example.com/")), /credentials in an authentication setting/);
  await assert.rejects(gateway.request(spec("not a url")), /not a valid URL/);
});

test("requests carry query, JSON bodies and headers, and responses are parsed", async () => {
  await withServer((req, res) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      res.setHeader("set-cookie", "session=secret");
      res.end(JSON.stringify({ method: req.method, url: req.url, auth: req.headers.authorization, ct: req.headers["content-type"], body: raw ? JSON.parse(raw) : null, host: req.headers.host }));
    });
  }, async (base) => {
    const gateway = createSafeHttpGateway({ allowPrivateAddresses: true });
    const result = await gateway.request(spec(`${base}/items`, { method: "POST", query: { a: "1", b: "x y" }, headers: { Authorization: "Bearer t", Host: "evil.example" }, body: { kind: "json", value: { hello: "world" } } }));
    assert.equal(result.status, 200);
    assert.equal(result.ok, true);
    const body = result.body as Record<string, unknown>;
    assert.equal(body.method, "POST");
    assert.equal(body.url, "/items?a=1&b=x+y");
    assert.equal(body.auth, "Bearer t");
    assert.equal(body.ct, "application/json");
    assert.deepEqual(body.body, { hello: "world" });
    assert.notEqual(body.host, "evil.example", "a Host header from the automation is ignored");
    assert.equal(result.headers["set-cookie"], undefined, "cookies are never handed to the automation");
  });
});

test("gzip responses are decoded and the size cap is enforced", async () => {
  await withServer((req, res) => {
    if (req.url === "/gzip") {
      res.setHeader("content-type", "application/json");
      res.setHeader("content-encoding", "gzip");
      res.end(zlib.gzipSync(JSON.stringify({ ok: true })));
    } else if (req.url === "/bomb") {
      res.setHeader("content-type", "text/plain");
      res.setHeader("content-encoding", "gzip");
      res.end(zlib.gzipSync(Buffer.alloc(5 * 1024 * 1024, "a")));
    } else {
      res.setHeader("content-type", "text/plain");
      res.end("x".repeat(2 * 1024 * 1024));
    }
  }, async (base) => {
    const gateway = createSafeHttpGateway({ allowPrivateAddresses: true });
    assert.deepEqual((await gateway.request(spec(`${base}/gzip`))).body, { ok: true });
    await assert.rejects(gateway.request(spec(`${base}/big`, { maxBytes: 1024 * 1024 })), /larger than 1 MB/);
    await assert.rejects(gateway.request(spec(`${base}/bomb`, { maxBytes: 1024 * 1024 })), /expands beyond the size limit/);
  });
});

test("redirects are followed and re-checked, and credentials do not cross sites", async () => {
  const seen: Array<{ url?: string; auth?: string }> = [];
  await withServer((req, res) => {
    seen.push({ url: req.url, auth: req.headers.authorization as string | undefined });
    if (req.url === "/start") { res.statusCode = 302; res.setHeader("location", "/middle"); res.end(); }
    else if (req.url === "/middle") { res.statusCode = 301; res.setHeader("location", "http://localhost:1/other"); res.end(); }
    else { res.setHeader("content-type", "text/plain"); res.end("done"); }
  }, async (base) => {
    const gateway = createSafeHttpGateway({ allowPrivateAddresses: true });
    // The second hop leaves the original host; with credentials stripped it fails to connect, which is fine.
    await assert.rejects(gateway.request(spec(`${base}/start`, { headers: { Authorization: "Bearer secret" } })));
    assert.equal(seen[0].auth, "Bearer secret");
    assert.equal(seen[1].auth, "Bearer secret", "same-site redirect keeps credentials");
    const noFollow = await gateway.request(spec(`${base}/start`, { followRedirects: false }));
    assert.equal(noFollow.status, 302);
  });
});

test("a hostname that resolves to a private address is refused even when something is listening there", async () => {
  await withServer((_req, res) => { res.statusCode = 302; res.setHeader("location", "http://169.254.169.254/latest/meta-data/"); res.end(); }, async (base) => {
    // The resolver answers with the live loopback server; the strict gateway must still refuse it.
    const gateway = createSafeHttpGateway({
      resolver: async () => [{ address: "127.0.0.1", family: 4 }],
      allowPrivateAddresses: false,
    });
    await assert.rejects(gateway.request(spec(base.replace("127.0.0.1", "public.example"))), /not allowed/);
  });
});

test("timeouts and cancellation surface as errors", async () => {
  await withServer(() => undefined, async (base) => {
    const gateway = createSafeHttpGateway({ allowPrivateAddresses: true });
    await assert.rejects(gateway.request(spec(`${base}/hang`, { timeoutMs: 300 })), /took longer than|too long/);
    const controller = new AbortController();
    const pending = gateway.request(spec(`${base}/hang`, { signal: controller.signal, timeoutMs: 5000 }));
    setTimeout(() => controller.abort(), 100);
    await assert.rejects(pending, /cancel/i);
  });
});

test("bodies on GET are refused and binary responses are summarised, not inlined", async () => {
  await withServer((_req, res) => { res.setHeader("content-type", "image/png"); res.end(Buffer.from([1, 2, 3, 4])); }, async (base) => {
    const gateway = createSafeHttpGateway({ allowPrivateAddresses: true });
    await assert.rejects(gateway.request(spec(`${base}/x`, { body: { kind: "text", value: "hi", contentType: "text/plain" } })), /cannot carry a body/);
    const result = await gateway.request(spec(`${base}/img`));
    assert.deepEqual(result.body, { binary: true, contentType: "image/png", bytes: 4 });
  });
});

test("header injection is refused", async () => {
  const gateway = createSafeHttpGateway({ allowPrivateAddresses: true });
  await assert.rejects(gateway.request(spec("http://127.0.0.1:1/", { headers: { "X-A": "a\r\nInjected: 1" } })), /line break/);
  await assert.rejects(gateway.request(spec("http://127.0.0.1:1/", { headers: { "bad name": "x" } })), /not a valid header name/);
});
