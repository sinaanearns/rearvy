import assert from "node:assert/strict";
import test from "node:test";

import { ContactError, createContacts, type ConsentRecord, type ContactStore, type OptOutRecord } from "./contacts";
import { evaluateOutboundCall } from "./compliance";

function memoryContacts(register?: { check: (number: string, country: string) => Promise<boolean | null> }) {
  const consents = new Map<string, ConsentRecord>();
  const optOuts = new Map<string, OptOutRecord>();
  const key = (businessId: string, number: string) => `${businessId}|${number}`;
  const store: ContactStore = {
    getConsent: async (b, n) => consents.get(key(b, n)) ?? null,
    saveConsent: async (r) => void consents.set(key(r.businessId, r.number), r),
    getOptOut: async (b, n) => optOuts.get(key(b, n)) ?? null,
    saveOptOut: async (r) => void optOuts.set(key(r.businessId, r.number), r),
  };
  const contacts = createContacts({ store, register, now: () => new Date("2026-10-13T09:00:00Z") });
  return { contacts, consents, optOuts };
}

const consentInput = { businessId: "acme", number: "+919876543210", source: "web-form", evidence: "form #123", recordedBy: "acme__dana" };

test("consent is recorded with its source and where the proof is kept", async () => {
  const { contacts, consents } = memoryContacts();
  const record = await contacts.recordConsent(consentInput);
  assert.deepEqual(record, {
    businessId: "acme",
    number: "+919876543210",
    source: "web-form",
    evidence: "form #123",
    recordedAt: "2026-10-13T09:00:00.000Z",
    recordedBy: "acme__dana",
  });
  assert.equal(consents.size, 1);
});

test("consent needs a real number, a known source and a note of the proof", async () => {
  const { contacts } = memoryContacts();
  for (const bad of [
    { ...consentInput, number: "9876543210" },
    { ...consentInput, source: "assumed" },
    { ...consentInput, evidence: "" },
    { ...consentInput, evidence: "x".repeat(301) },
  ]) {
    await assert.rejects(contacts.recordConsent(bad), ContactError, JSON.stringify(bad));
  }
});

test("an unknown number has no consent, and a recorded one does", async () => {
  const { contacts } = memoryContacts();
  const input = { businessId: "acme", number: "+919876543210", country: "IN" };
  assert.deepEqual(await contacts.checksFor(input), { hasConsent: false, onDoNotCallRegister: null, optedOut: false });
  await contacts.recordConsent(consentInput);
  assert.deepEqual(await contacts.checksFor(input), { hasConsent: true, onDoNotCallRegister: null, optedOut: false });
  assert.deepEqual(await contacts.checksFor({ ...input, businessId: "other" }), { hasConsent: false, onDoNotCallRegister: null, optedOut: false });
});

test("an opt-out wins at once, voids earlier consent, and cannot be undone by the business", async () => {
  const { contacts } = memoryContacts();
  const input = { businessId: "acme", number: "+919876543210", country: "IN" };
  await contacts.recordConsent(consentInput);
  await contacts.recordOptOut({ businessId: "acme", number: "+919876543210", channel: "phone call" });

  assert.deepEqual(await contacts.checksFor(input), { hasConsent: false, onDoNotCallRegister: true, optedOut: true });
  await assert.rejects(contacts.recordConsent(consentInput), /asked not to be called/);
  // Asking twice is harmless and keeps the original request.
  const again = await contacts.recordOptOut({ businessId: "acme", number: "+919876543210", channel: "email" });
  assert.equal(again.channel, "phone call");
  // Another business's list is separate.
  assert.equal((await contacts.checksFor({ ...input, businessId: "other" })).onDoNotCallRegister, null);
});

test("the national register is consulted when available, and a failure counts as unchecked", async () => {
  const listed = memoryContacts({ check: async () => true });
  assert.equal((await listed.contacts.checksFor({ businessId: "acme", number: "+919876543210", country: "IN" })).onDoNotCallRegister, true);

  const clean = memoryContacts({ check: async () => false });
  assert.equal((await clean.contacts.checksFor({ businessId: "acme", number: "+919876543210", country: "IN" })).onDoNotCallRegister, false);

  const broken = memoryContacts({
    check: async () => {
      throw new Error("register down");
    },
  });
  assert.equal((await broken.contacts.checksFor({ businessId: "acme", number: "+919876543210", country: "IN" })).onDoNotCallRegister, null);
});

test("with these checks, a marketing call is allowed only for a consenting, clean number", async () => {
  const { contacts } = memoryContacts({ check: async () => false });
  const base = {
    country: "IN",
    purpose: "marketing" as const,
    recipientLocalHour: 11,
    enabledCountries: ["IN"],
    confidence: 0.9,
    recording: false,
  };
  const target = { businessId: "acme", number: "+919876543210", country: "IN" };

  assert.equal(evaluateOutboundCall({ ...base, ...(await contacts.checksFor(target)) }).allowed, false, "no consent yet");
  await contacts.recordConsent(consentInput);
  assert.equal(evaluateOutboundCall({ ...base, ...(await contacts.checksFor(target)) }).allowed, true);
  await contacts.recordOptOut({ businessId: "acme", number: "+919876543210", channel: "call" });
  assert.equal(evaluateOutboundCall({ ...base, ...(await contacts.checksFor(target)) }).allowed, false, "opted out");
});
