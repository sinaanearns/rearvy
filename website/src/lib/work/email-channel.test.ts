import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";

import { getChannelAdapter } from "./channels";
import {
  normalizeEmailAddress,
  parseInboundEmail,
  senderIsAuthenticated,
  stripQuotedReply,
  verifyEmailWebhook,
  verifyHmacSignature,
  verifySvixSignature,
} from "./email-channel";

const SECRET_BYTES = Buffer.from("super-secret-key-material");
const SVIX_SECRET = `whsec_${SECRET_BYTES.toString("base64")}`;

function svixHeaders(body: string, now: number, id = "msg_1") {
  const timestamp = String(Math.floor(now / 1000));
  const signature = createHmac("sha256", SECRET_BYTES).update(`${id}.${timestamp}.${body}`).digest("base64");
  return new Headers({ "svix-id": id, "svix-timestamp": timestamp, "svix-signature": `v1,${signature}` });
}

test("svix signatures are accepted when fresh and rejected when wrong, stale or missing", () => {
  const body = '{"type":"email.received"}';
  const now = Date.now();
  assert.equal(verifySvixSignature(body, svixHeaders(body, now), SVIX_SECRET, now), true);
  assert.equal(verifySvixSignature(`${body} `, svixHeaders(body, now), SVIX_SECRET, now), false, "tampered body");
  assert.equal(verifySvixSignature(body, svixHeaders(body, now - 10 * 60_000), SVIX_SECRET, now), false, "stale");
  assert.equal(verifySvixSignature(body, new Headers(), SVIX_SECRET, now), false, "unsigned");
  assert.equal(verifySvixSignature(body, svixHeaders(body, now), "", now), false, "no secret configured");
});

test("a custom forwarder can sign with a plain HMAC header", () => {
  const body = '{"from":"a@b.com"}';
  const good = new Headers({ "x-rearvy-signature": createHmac("sha256", "s3cret").update(body).digest("hex") });
  assert.equal(verifyHmacSignature(body, good, "s3cret"), true);
  assert.equal(verifyHmacSignature(body, good, "other"), false);
  assert.equal(verifyEmailWebhook(body, good, "s3cret"), true);
  assert.equal(verifyEmailWebhook(body, new Headers(), "s3cret"), false);
});

test("addresses are normalized, anything else is refused", () => {
  assert.equal(normalizeEmailAddress("Sam Lee <Sam@Example.COM>"), "sam@example.com");
  assert.equal(normalizeEmailAddress("sam@example.com"), "sam@example.com");
  assert.equal(normalizeEmailAddress("not an address"), null);
  assert.equal(normalizeEmailAddress(42), null);
});

test("quoted history and signatures are dropped from a reply", () => {
  const reply = "approve K7Q2\n\nThanks!\n\nOn Mon, Oct 12, 2026 at 9:00 AM Rearvy <agent@x.com> wrote:\n> Rearvy needs your OK";
  assert.equal(stripQuotedReply(reply), "approve K7Q2\n\nThanks!");
  assert.equal(stripQuotedReply("hello\n-- \nSam"), "hello");
});

test("only mail the forwarder vouches for is trusted", () => {
  assert.equal(senderIsAuthenticated({}), false);
  assert.equal(senderIsAuthenticated({ authenticated: true }), true);
  assert.equal(senderIsAuthenticated({ headers: { "authentication-results": "mx; dmarc=pass header.from=x.com" } }), true);
  assert.equal(senderIsAuthenticated({ headers: { "authentication-results": "mx; spf=pass; dkim=pass" } }), true);
  assert.equal(senderIsAuthenticated({ headers: { "authentication-results": "mx; spf=pass; dkim=fail" } }), false);
});

test("unauthenticated, empty or addressless mail is dropped; good mail is read", () => {
  assert.equal(parseInboundEmail({ from: "a@b.com", text: "hi" }), null, "no proof of sender");
  assert.equal(parseInboundEmail({ from: "a@b.com", text: "  ", authenticated: true }), null, "empty");
  assert.equal(parseInboundEmail({ from: "nobody", text: "hi", authenticated: true }), null, "no address");

  const forwarded = parseInboundEmail({ from: "Sam <Sam@B.com>", subject: "Hi", text: "Do it\n> old", authenticated: true, message_id: "m1" });
  assert.deepEqual(forwarded, { messageId: "m1", from: "sam@b.com", subject: "Hi", text: "Do it" });

  const resend = parseInboundEmail({ type: "email.received", data: { email_id: "e9", from: "sam@b.com", text: "yes", authenticated: true } });
  assert.equal(resend?.messageId, "e9");
});

test("the email adapter reads the sender as both account and channel, and refuses forged webhooks", () => {
  const adapter = getChannelAdapter("email");
  const [message] = adapter.normalizeInbound({ from: "sam@b.com", text: "RV-ABCDEFGH", authenticated: true }, new Headers());
  assert.equal(message.senderId, "sam@b.com");
  assert.equal(message.externalChannelId, "sam@b.com");
  assert.deepEqual(adapter.normalizeInbound({ from: "sam@b.com", text: "hi" }, new Headers()), []);
  assert.equal(adapter.verifyWebhook("{}", new Headers(), { webhookSecret: "s" }, {}), false);
});

test("the email adapter sends through Resend to the linked address only", async () => {
  const adapter = getChannelAdapter("email");
  const original = globalThis.fetch;
  let request: { url: string; body: Record<string, unknown> } | null = null;
  try {
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      request = { url, body: JSON.parse(String(init.body)) };
      return new Response(JSON.stringify({ id: "re_1" }), { status: 200 });
    }) as typeof fetch;
    const result = await adapter.send(
      { external_channel_id: "owner@b.com", config: {} } as never,
      { resendApiKey: "k", from: "agent@rearvy.com", webhookSecret: "s" },
      "Hello"
    );
    assert.deepEqual(result, { ok: true, providerMessageId: "re_1" });
    assert.equal(request!.url, "https://api.resend.com/emails");
    assert.deepEqual(request!.body.to, ["owner@b.com"]);

    const missing = await adapter.send({ external_channel_id: "", config: {} } as never, { resendApiKey: "k", from: "f", webhookSecret: "s" }, "x");
    assert.equal(missing.ok, false);
  } finally {
    globalThis.fetch = original;
  }
});
