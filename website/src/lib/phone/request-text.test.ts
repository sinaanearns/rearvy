import assert from "node:assert/strict";
import test from "node:test";

import { applySpend, createSpendGuard, emptyUsage, type UsageDocument, type UsageStore } from "../business-accounts/usage";
import { createContacts, type ConsentRecord, type ContactStore, type OptOutRecord } from "./contacts";
import { createNumbers, type NumberStore, type OwnedNumber } from "./numbers";
import type { PhoneProvider, SmsProvider } from "./provider";
import { requestText } from "./request-text";
import { createSmsService } from "./sms";

function setup(options: { now?: Date; withNumber?: boolean; registered?: boolean; capUsd?: number } = {}) {
  const now = options.now ?? new Date("2026-10-13T22:00:00Z"); // afternoon across the US
  const docs = new Map<string, UsageDocument>();
  const usageStore: UsageStore = {
    async read(b, m) {
      return docs.get(`${b}__${m}`) ?? emptyUsage();
    },
    async reserve({ businessId, month, day, assistantId, decide }) {
      const usage = docs.get(`${businessId}__${month}`) ?? emptyUsage();
      const request = decide(usage);
      if (!request) return false;
      applySpend(usage, request, day, assistantId);
      docs.set(`${businessId}__${month}`, usage);
      return true;
    },
  };
  const spend = createSpendGuard({ store: usageStore, now: () => now });
  const sent: string[] = [];
  const provider = {
    searchNumbers: async () => [],
    buyNumber: async () => undefined,
    releaseNumber: async () => undefined,
    placeCall: async () => ({ requestId: "r" }),
    sendSms: async ({ to }: { to: string }) => {
      sent.push(to);
      return { messageId: "m-1" };
    },
  } as PhoneProvider & SmsProvider;
  const owned = new Map<string, OwnedNumber>();
  if (options.withNumber !== false) {
    owned.set("+14155550100", { number: "+14155550100", businessId: "acme", country: "US", assistantId: "a1", status: "active", monthlyUsd: 1, rentedAt: "x", releasedAt: null, complianceApplicationId: null, chargedThrough: "2026-10" });
  }
  const numberStore: NumberStore = {
    get: async (n) => owned.get(n) ?? null,
    listByBusiness: async (b) => [...owned.values()].filter((r) => r.businessId === b),
    listActive: async () => [...owned.values()],
    save: async (r) => void owned.set(r.number, r),
  };
  const optOuts = new Map<string, OptOutRecord>();
  const contactStore: ContactStore = {
    getConsent: async (): Promise<ConsentRecord | null> => null,
    saveConsent: async () => undefined,
    getOptOut: async (b, n) => optOuts.get(`${b}|${n}`) ?? null,
    saveOptOut: async (r) => void optOuts.set(`${r.businessId}|${r.number}`, r),
  };
  const audit = async () => undefined;
  const text = (overrides: Partial<Parameters<typeof requestText>[0]> = {}) =>
    requestText({
      business: { id: "acme", name: "Acme", platformCeilingUsdMonthly: options.capUsd ?? 50, caps: { monthlyUsd: options.capUsd ?? 50, resources: {} }, phoneCountries: ["US"], smsCampaignRegistered: options.registered ?? true },
      assistant: { id: "a1" },
      to: "+14155551234",
      text: "Your order shipped.",
      purpose: "service",
      now: () => now,
      services: {
        sms: createSmsService({ provider, spend, audit }),
        numbers: createNumbers({ provider, store: numberStore, spend, audit }),
        contacts: createContacts({ store: contactStore }),
      },
      ...overrides,
    });
  return { text, sent, optOuts };
}

test("a compliant text is sent from the assistant's number", async () => {
  const { text, sent } = setup();
  const result = await text();
  assert.deepEqual(result, { status: "sent", messageId: "m-1" });
  assert.deepEqual(sent, ["+14155551234"]);
});

test("US texting without a registered campaign, outside hours, or after an opt-out is refused", async () => {
  const unregistered = setup({ registered: false });
  assert.equal((await unregistered.text()).status, "refused");
  assert.equal(unregistered.sent.length, 0);

  const night = setup({ now: new Date("2026-10-13T08:00:00Z") }); // 04:00 in New York
  assert.equal((await night.text()).status, "refused");

  const stopped = setup();
  stopped.optOuts.set("acme|+14155551234", { businessId: "acme", number: "+14155551234", channel: "sms", recordedAt: "x" });
  assert.equal((await stopped.text()).status, "refused");
  assert.equal(stopped.sent.length, 0);
});

test("no number, an over-cap business, and bad numbers stop before the carrier", async () => {
  assert.deepEqual(await setup({ withNumber: false }).text(), { status: "no-number" });
  assert.equal((await setup({ capUsd: 0.0001 }).text()).status, "capped");
  const { text } = setup();
  assert.equal((await text({ to: "4155551234" })).status, "unsupported");
  assert.equal((await text({ to: "+33123456789" })).status, "unsupported");
});
