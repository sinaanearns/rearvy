import assert from "node:assert/strict";
import test from "node:test";

import type { AssistantRecord } from "./assistants";
import { createAssistantService, type AssistantStore } from "./assistant-service";
import { decideBusinessAccess } from "./access";
import { applySpend, createSpendGuard, emptyUsage, type UsageDocument, type UsageStore } from "./usage";
import { createFakeAuth, createMemoryStore } from "./memory-store.test-support";
import { createBusinessAccounts } from "./service";
import { parseLoginName, memberAuthEmail } from "./ids";
import { runDistillationPass } from "../capture/distill-runner";
import { ingestEvents, type StoredCaptureEvent } from "../capture/ingest";
import { evaluateCapture, withCurrentNotice } from "../capture/policy";
import { withOwnerAlerts } from "./owner-alerts";

/**
 * The whole story with the real code and in-memory storage: nothing here talks
 * to Firebase, a model, or a desktop, but every module is the one that ships.
 */
test("business onboarding through to a learning assistant, under spending caps", async () => {
  const now = new Date("2026-10-13T12:00:00Z");

  // --- storage -----------------------------------------------------------
  const memory = createMemoryStore();
  const fake = createFakeAuth();
  const audit: string[] = [];
  const accounts = createBusinessAccounts({
    store: memory.store,
    auth: fake.auth,
    audit: async (event) => {
      audit.push(event.action);
    },
    now: () => now,
  });

  const assistantRecords = new Map<string, AssistantRecord>();
  const assistantStore: AssistantStore = {
    getAssistant: async (id) => assistantRecords.get(id) ?? null,
    listAssistants: async (businessId) => [...assistantRecords.values()].filter((a) => a.businessId === businessId),
    saveAssistant: async (a) => void assistantRecords.set(a.id, a),
    deleteAssistant: async (id) => void assistantRecords.delete(id),
    saveBatch: async ({ assistants }) => void assistants.forEach((a) => assistantRecords.set(a.id, a)),
    getSnapshot: async () => null,
  };

  const usageDocs = new Map<string, UsageDocument>();
  const usageStore: UsageStore = {
    async read(businessId, month) {
      return usageDocs.get(`${businessId}__${month}`) ?? emptyUsage();
    },
    async reserve({ businessId, month, day, assistantId, decide }) {
      const key = `${businessId}__${month}`;
      const usage = usageDocs.get(key) ?? emptyUsage();
      const request = decide(usage);
      if (!request) return false;
      applySpend(usage, request, day, assistantId);
      usageDocs.set(key, usage);
      return true;
    },
  };

  // --- 1. the platform admin creates a business and an owner invite -------
  await accounts.createBusiness({ id: "acme-co", name: "Acme Co", platformCeilingUsdMonthly: 5 });
  const ownerInvite = await accounts.issueOwnerInvite("acme-co");

  // --- 2. the owner accepts, then invites an employee ---------------------
  const owner = await accounts.acceptInvite({ token: ownerInvite.token, password: "a-long-password" });
  assert.equal(owner.loginName, "acme-co-owner");
  const employeeInvite = await accounts.issueEmployeeInvite("acme-co");
  const sam = await accounts.acceptInvite({ token: employeeInvite.token, employeeName: "Sam", password: "another-long-password" });
  assert.equal(sam.loginName, "acme-co-sam");

  // The login string the employee types maps to the account that was created.
  const typed = parseLoginName("ACME-CO-sam");
  assert.deepEqual(typed, { businessId: "acme-co", employeeName: "sam" });
  const email = memberAuthEmail(typed!.businessId, typed!.employeeName);
  assert.ok([...fake.users.values()].some((user) => user.email === email));

  // --- 3. access checks use the stored member, not just the token ---------
  const business = memory.businesses.get("acme-co")!;
  const samRecord = memory.members.get("acme-co__sam")!;
  const claims = { businessId: "acme-co", role: "employee" };
  assert.equal(decideBusinessAccess({ claims, uid: samRecord.uid, member: samRecord, business }).ok, true);
  assert.equal(
    decideBusinessAccess({ claims, uid: samRecord.uid, member: samRecord, business, requiredRole: "owner" }).ok,
    false,
    "an employee cannot act as the owner"
  );

  // --- 4. each person gets an assistant; the employee names theirs --------
  const assistants = createAssistantService({
    assistants: assistantStore,
    members: memory.store,
    audit: async () => undefined,
    newId: (() => {
      let n = 0;
      return () => `id${++n}`;
    })(),
    now: () => now,
  });
  const ownerActor = { memberId: "acme-co__owner", role: "owner" as const, businessId: "acme-co" };
  const samActor = { memberId: "acme-co__sam", role: "employee" as const, businessId: "acme-co" };
  const samAssistant = await assistants.create(ownerActor, "acme-co__sam");
  await assistants.name(samActor, samAssistant.id, "Maya");
  assert.equal((await assistants.list(samActor)).length, 1);
  assert.equal((await assistants.list(samActor))[0].name, "Maya");

  // --- 5. capture: nothing flows until enabled AND acknowledged -----------
  const upload = (events: unknown[]) =>
    ingestEvents({
      body: events,
      businessId: "acme-co",
      memberId: "acme-co__sam",
      business: withCurrentNotice(memory.businesses.get("acme-co")!.capture),
      person: memory.members.get("acme-co__sam")!.capture,
      now,
    });
  const focus = (id: string, app: string, minute: number, minutes: number, title = "") => ({
    id,
    kind: "app_focus",
    app,
    title,
    capturedAt: new Date(Date.UTC(2026, 9, 13, 9, minute)).toISOString(),
    durationMs: minutes * 60_000,
  });
  const sample = [
    focus("evt-00000001", "outlook", 0, 10, "Inbox"),
    focus("evt-00000002", "excel", 10, 15, "Invoices 2026 password=hunter2"),
    focus("evt-00000003", "outlook", 25, 5, "Inbox"),
    focus("evt-00000004", "excel", 30, 10, "Invoices 2026"),
    focus("evt-00000005", "1Password", 40, 5),
    { id: "file-0000001", kind: "file_activity", path: "C:/Users/sam/Documents/Invoices/acme.xlsx", capturedAt: "2026-10-13T09:35:00Z" },
  ];

  assert.deepEqual(upload(sample), { ok: false, reason: "business-disabled" });
  await accounts.setCapturePolicy("acme-co", { enabled: true });
  assert.deepEqual(upload(sample), { ok: false, reason: "notice-not-acknowledged" });
  await accounts.acknowledgeCaptureNotice("acme-co", "acme-co__sam");

  const uploaded = upload(sample);
  assert.equal(uploaded.ok, true);
  if (!uploaded.ok) return;
  assert.equal(uploaded.accepted.length, 5, "the password manager event is rejected, the rest are kept");
  assert.equal(uploaded.rejected, 1);
  const secretFree = uploaded.accepted.find((e) => e.kind === "app_focus" && e.title.startsWith("Invoices 2026 password"));
  assert.equal(secretFree?.kind === "app_focus" && secretFree.title, "Invoices 2026 password=[redacted]");
  const fileEvent = uploaded.accepted.find((e) => e.kind === "file_activity");
  assert.equal(fileEvent?.kind === "file_activity" ? fileEvent.path : null, "Documents/Invoices/acme.xlsx", "the account name is removed from the path");

  // --- 6. the daily pass distills it into Sam's assistant, within caps ----
  const stored = new Map<string, StoredCaptureEvent[]>([["acme-co__sam", uploaded.accepted]]);
  let modelCalls = 0;
  const alerts: string[] = [];
  const guard = withOwnerAlerts(
    createSpendGuard({ store: usageStore, now: () => now }),
    {
      findOwnerUid: async () => memory.members.get("acme-co__owner")!.uid,
      createAlert: async (input) => void alerts.push(input.idempotencyKey),
      now: () => now,
    },
    async (id) => memory.businesses.get(id) ?? null
  );
  const report = await runDistillationPass({
    businesses: memory.store,
    events: {
      listEvents: async (memberId) => stored.get(memberId) ?? [],
      deleteEvents: async (memberId, ids) => void stored.set(memberId, (stored.get(memberId) ?? []).filter((e) => !ids.includes(e.id))),
    },
    assistants: assistantStore,
    spend: guard,
    generate: async () => {
      modelCalls += 1;
      return {
        assumptions: ["Invoices are handled in Excel after reading mail"],
        confidence_score: 0.85,
        playbooks: [{ title: "Process invoice emails", body: "Read new invoice emails, then record each one in the Invoices sheet." }],
        memory: [{ text: "Works through the inbox before updating spreadsheets" }],
      };
    },
    now: () => now,
    newId: (() => {
      let n = 0;
      return () => `d${++n}`;
    })(),
  });

  assert.equal(modelCalls, 1);
  assert.equal(report.applied, 1);
  assert.deepEqual(stored.get("acme-co__sam"), [], "the distilled events are deleted");
  const learned = assistantRecords.get(samAssistant.id)!;
  assert.equal(learned.name, "Maya");
  assert.equal(learned.playbooks[0].title, "Process invoice emails");
  assert.equal(learned.memory.length, 1);

  // The $0.02 cost was charged against the $5 ceiling, with no alert yet.
  const usage = await createSpendGuard({ store: usageStore, now: () => now }).usageThisMonth("acme-co");
  assert.equal(usage.business.usd, 0.02);
  assert.deepEqual(alerts, []);

  // --- 7. the owner lowers the cap; the next pass is held back and alerts -
  await accounts.setBusinessCaps("acme-co", { monthlyUsd: 0.02 });
  const refreshed = memory.businesses.get("acme-co")!;
  assert.equal(refreshed.caps?.monthlyUsd, 0.02);
  stored.set("acme-co__sam", uploaded.accepted);
  modelCalls = 0;
  const capped = await runDistillationPass({
    businesses: memory.store,
    events: {
      listEvents: async (memberId) => stored.get(memberId) ?? [],
      deleteEvents: async (memberId, ids) => void stored.set(memberId, (stored.get(memberId) ?? []).filter((e) => !ids.includes(e.id))),
    },
    assistants: assistantStore,
    spend: guard,
    generate: async () => {
      modelCalls += 1;
      return {};
    },
    now: () => now,
    newId: () => "x",
  });
  assert.equal(capped.capped, 1);
  assert.equal(modelCalls, 0, "no model call once the cap is reached");
  assert.equal(stored.get("acme-co__sam")?.length, 5, "their events wait for the next pass");
  assert.deepEqual(alerts, ["acme-co:2026-10:blocked"], "the owner is told once");

  // --- 8. offboarding: disabling Sam stops capture and sign-in ------------
  await accounts.setMemberDisabled({ businessId: "acme-co", memberId: "acme-co__sam", disabled: true, actorMemberId: "acme-co__owner" });
  const disabledSam = memory.members.get("acme-co__sam")!;
  assert.equal(decideBusinessAccess({ claims, uid: disabledSam.uid, member: disabledSam, business }).ok, false);
  // A disabled person's session is revoked, so nothing more is uploaded; the daily pass also deletes anything left.
  const cleanup = await runDistillationPass({
    businesses: memory.store,
    events: {
      listEvents: async (memberId) => stored.get(memberId) ?? [],
      deleteEvents: async (memberId, ids) => void stored.set(memberId, (stored.get(memberId) ?? []).filter((e) => !ids.includes(e.id))),
    },
    assistants: assistantStore,
    spend: guard,
    generate: async () => ({}),
    now: () => now,
    newId: () => "x",
  });
  assert.deepEqual(stored.get("acme-co__sam"), []);
  assert.equal(cleanup.applied, 0);
  assert.equal(
    evaluateCapture({
      business: withCurrentNotice(refreshed.capture)!,
      person: { acknowledgedNoticeVersion: 1 },
      appName: "excel",
      now,
    }).capture,
    false,
    "an acknowledgement of an older notice no longer counts"
  );

  // --- the audit trail recorded the administrative steps ------------------
  for (const action of ["business.create", "invite.issue", "invite.accept", "capture.enable", "capture.acknowledge", "caps.set", "member.disable"]) {
    assert.ok(audit.includes(action), `audit has ${action}`);
  }
});
