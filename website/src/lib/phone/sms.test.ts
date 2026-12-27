import assert from "node:assert/strict";
import test from "node:test";

import { applySpend, createSpendGuard, emptyUsage, type UsageDocument, type UsageStore } from "../business-accounts/usage";
import type { ConsentRecord, ContactStore, OptOutRecord } from "./contacts";
import { createContacts } from "./contacts";
import { evaluateOutboundCall } from "./compliance";
import { createPlivoProvider } from "./plivo";
import { PhoneProviderError, type SmsProvider } from "./provider";
import {
  OPT_OUT_FOOTER,
  createSmsService,
  evaluateOutboundSms,
  handleInboundSms,
  isSmsCountry,
  smsSegments,
  smsSpendRequest,
  type OutboundSmsInput,
} from "./sms";

const base = {
  country: "US",
  purpose: "service" as const,
  text: "Your appointment is tomorrow at 10.",
  recipientLocalHour: 12,
  enabledCountries: ["US"],
  hasConsent: true,
  onDoNotCallRegister: false,
  campaignRegistered: true,
};

test("India is not offered for texting, and only enabled, registered countries can be texted", () => {
  assert.equal(isSmsCountry("US"), true);
  assert.equal(isSmsCountry("IN"), false);
  const india = evaluateOutboundSms({ ...base, country: "IN", enabledCountries: ["IN"] });
  assert.deepEqual(india, { allowed: false, reasons: ["Texting IN is not supported yet."] });

  assert.deepEqual(evaluateOutboundSms(base), { allowed: true, text: "Your appointment is tomorrow at 10." });
  const off = evaluateOutboundSms({ ...base, enabledCountries: ["GB"] });
  assert.match(off.allowed ? "" : off.reasons[0], /not switched on for United States/);
  const unregistered = evaluateOutboundSms({ ...base, campaignRegistered: false });
  assert.match(unregistered.allowed ? "" : unregistered.reasons[0], /10DLC/);
});

test("texts only go out inside the recipient's hours, and empty or oversized texts are refused", () => {
  assert.equal(evaluateOutboundSms({ ...base, recipientLocalHour: 3 }).allowed, false);
  assert.equal(evaluateOutboundSms({ ...base, recipientLocalHour: 21 }).allowed, false);
  assert.equal(evaluateOutboundSms({ ...base, text: "   " }).allowed, false);
  assert.equal(evaluateOutboundSms({ ...base, text: "x".repeat(1601) }).allowed, false);
});

test("marketing texts need consent, a clean do-not-call check, and always carry the opt-out line", () => {
  const marketing = { ...base, purpose: "marketing" as const, text: "20% off this week." };
  const ok = evaluateOutboundSms(marketing);
  assert.deepEqual(ok, { allowed: true, text: `20% off this week.${OPT_OUT_FOOTER}` });
  // A message that already tells people how to stop is not given a second line.
  const keeps = evaluateOutboundSms({ ...marketing, text: "Sale! Text STOP to end." });
  assert.equal(keeps.allowed && keeps.text, "Sale! Text STOP to end.");

  assert.equal(evaluateOutboundSms({ ...marketing, hasConsent: false }).allowed, false);
  assert.equal(evaluateOutboundSms({ ...marketing, onDoNotCallRegister: null }).allowed, false);
  assert.equal(evaluateOutboundSms({ ...marketing, onDoNotCallRegister: true }).allowed, false);
  assert.equal(evaluateOutboundSms({ ...base, hasConsent: false }).allowed, true, "a service text needs no marketing consent");
});

test("segments are counted for plain and Unicode text", () => {
  assert.equal(smsSegments(""), 0);
  assert.equal(smsSegments("a".repeat(160)), 1);
  assert.equal(smsSegments("a".repeat(161)), 2);
  assert.equal(smsSegments("a".repeat(306)), 2);
  assert.equal(smsSegments("a".repeat(307)), 3);
  assert.equal(smsSegments("é".repeat(70)), 1);
  assert.equal(smsSegments("你好".repeat(36)), 2, "Unicode text fits fewer characters a segment");
  assert.deepEqual(smsSpendRequest("a".repeat(161)), { usd: 0.02, resources: { sms_count: 2 } });
});

function memoryContactStore() {
  const optOuts = new Map<string, OptOutRecord>();
  const consents = new Map<string, ConsentRecord>();
  const store: ContactStore = {
    getConsent: async (b, n) => consents.get(`${b}|${n}`) ?? null,
    saveConsent: async (r) => void consents.set(`${r.businessId}|${r.number}`, r),
    getOptOut: async (b, n) => optOuts.get(`${b}|${n}`) ?? null,
    saveOptOut: async (r) => void optOuts.set(`${r.businessId}|${r.number}`, r),
  };
  return { store, optOuts };
}

test("STOP opts the sender out of all contact, HELP explains, and other texts go to the assistant", async () => {
  const { store, optOuts } = memoryContactStore();
  const handle = (body: string, from = "+14155551234") =>
    handleInboundSms({ store, businessId: "acme", businessName: "Acme", from, body, now: () => new Date("2026-10-13T09:00:00Z") });

  for (const word of ["STOP", " stop ", "Unsubscribe", "CANCEL.", "quit", "StopAll!"]) {
    const result = await handle(word);
    assert.equal(result.kind, "opt-out", word);
    assert.match(result.reply ?? "", /unsubscribed from Acme/);
  }
  assert.equal(optOuts.size, 1, "the same person opting out repeatedly is one record");
  assert.equal(optOuts.get("acme|+14155551234")?.channel, "sms");

  const help = await handle("HELP");
  assert.equal(help.kind, "help");
  assert.match(help.reply ?? "", /AI assistant/);
  assert.deepEqual(await handle("What time are you open?"), { kind: "message", reply: null });
  assert.deepEqual(await handle("I will not stop by today"), { kind: "message", reply: null }, "only the whole message counts");
});

test("a text-message opt-out also blocks phone calls to that number", async () => {
  const { store } = memoryContactStore();
  await handleInboundSms({ store, businessId: "acme", businessName: "Acme", from: "+14155551234", body: "STOP" });
  const checks = await createContacts({ store }).checksFor({ businessId: "acme", number: "+14155551234", country: "US" });
  const decision = evaluateOutboundCall({
    country: "US",
    purpose: "marketing",
    recipientLocalHour: 12,
    enabledCountries: ["US"],
    confidence: 0.9,
    recording: false,
    ...checks,
  });
  assert.equal(decision.allowed, false);
});

function smsSetup(options: { error?: Error } = {}) {
  const docs = new Map<string, UsageDocument>();
  const usage: UsageStore = {
    async read(b, m) {
      return docs.get(`${b}__${m}`) ?? emptyUsage();
    },
    async reserve({ businessId, month, day, assistantId, decide }) {
      const key = `${businessId}__${month}`;
      const u = docs.get(key) ?? emptyUsage();
      const request = decide(u);
      if (!request) return false;
      applySpend(u, request, day, assistantId);
      docs.set(key, u);
      return true;
    },
  };
  const guard = createSpendGuard({ store: usage, now: () => new Date("2026-10-13T09:00:00Z") });
  const sent: Array<{ from: string; to: string; text: string }> = [];
  const provider: SmsProvider = {
    async sendSms(input) {
      if (options.error) throw options.error;
      sent.push(input);
      return { messageId: "msg-1" };
    },
  };
  const events: string[] = [];
  return { service: createSmsService({ provider, spend: guard, audit: async (e) => void events.push(e.action) }), sent, events, guard };
}

const smsInput: OutboundSmsInput = {
  business: { id: "acme", name: "Acme", platformCeilingUsdMonthly: 10, caps: { monthlyUsd: 10, resources: { sms_count: 2 } } },
  assistantId: "a1",
  from: "+14155559876",
  to: "+14155551234",
  text: "Your order shipped.",
  purpose: "service",
  enabledCountries: ["US"],
  recipientLocalHour: 12,
  onDoNotCallRegister: false,
  hasConsent: true,
  campaignRegistered: true,
};

test("a compliant text is charged and sent; a refused one is neither charged nor sent", async () => {
  const { service, sent, guard, events } = smsSetup();
  assert.deepEqual(await service.send(smsInput), { status: "sent", messageId: "msg-1", segments: 1 });
  assert.equal(sent.length, 1);
  assert.equal((await guard.usageThisMonth("acme")).business.resources.sms_count, 1);
  assert.deepEqual(events, ["sms.sent"]);

  const refused = await service.send({ ...smsInput, recipientLocalHour: 3 });
  assert.equal(refused.status, "refused");
  assert.equal(sent.length, 1);
  assert.equal((await guard.usageThisMonth("acme")).business.resources.sms_count, 1);
  assert.equal((await service.send({ ...smsInput, to: "4155551234" })).status, "refused");
  assert.equal((await service.send({ ...smsInput, to: "+919876543210", enabledCountries: ["IN"] })).status, "refused");
});

test("the monthly text limit caps further sends", async () => {
  const { service } = smsSetup();
  assert.equal((await service.send(smsInput)).status, "sent");
  assert.equal((await service.send(smsInput)).status, "sent");
  const third = await service.send(smsInput);
  assert.equal(third.status, "capped");
  assert.match(third.status === "capped" ? third.blockedBy : "", /sms_count limit of 2/);
});

test("when the carrier fails the charge is refunded and the result says whether to retry", async () => {
  const transient = smsSetup({ error: new PhoneProviderError("busy", 503) });
  assert.deepEqual(await transient.service.send(smsInput), { status: "failed", message: "busy", retryable: true });
  assert.equal((await transient.guard.usageThisMonth("acme")).business.resources.sms_count, 0);
  assert.equal((await transient.guard.usageThisMonth("acme")).business.usd, 0);

  const permanent = smsSetup({ error: new PhoneProviderError("invalid number", 400) });
  const result = await permanent.service.send(smsInput);
  assert.equal(result.status === "failed" && result.retryable, false);
});

test("the Plivo adapter sends an SMS with numbers minus the plus and returns the message ID", async () => {
  const calls: Array<{ url: string; body: unknown }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    return { status: 200, ok: true, json: async () => ({ message: "message(s) queued", message_uuid: ["uuid-1"] }) } as Response;
  }) as unknown as typeof fetch;
  const provider = createPlivoProvider({ authId: "MAABC", authToken: "t", fetch: fetchImpl });
  assert.deepEqual(await provider.sendSms({ from: "+14155559876", to: "+14155551234", text: "Hi" }), { messageId: "uuid-1" });
  assert.ok(calls[0].url.endsWith("/Message/"));
  assert.deepEqual(calls[0].body, { src: "14155559876", dst: "14155551234", text: "Hi", type: "sms" });
  await assert.rejects(provider.sendSms({ from: "4155559876", to: "+14155551234", text: "Hi" }), PhoneProviderError);

  const noId = createPlivoProvider({
    authId: "MAABC",
    authToken: "t",
    fetch: (async () => ({ status: 200, ok: true, json: async () => ({ message: "queued" }) }) as Response) as unknown as typeof fetch,
  });
  await assert.rejects(noId.sendSms({ from: "+14155559876", to: "+14155551234", text: "Hi" }), /did not confirm/);
});
