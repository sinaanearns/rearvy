import assert from "node:assert/strict";
import test from "node:test";

import type {
  ServiceCallRecord,
  ServiceDelegationRecord,
  ServiceInvocationRecord,
} from "@/lib/firebase/schema";
import type { ServiceTool } from "@/lib/business-listings/setup-package";
import {
  approveHostedCall,
  createHostedCall,
  declineHostedCall,
  delegationDocId,
  hostedCallView,
  type HostedCallDeps,
  type ServiceCaller,
} from "./hosted-calls.ts";
import { parsePublicServiceToolName, publicServiceToolName } from "./tool-names.ts";

const NOW = Date.parse("2026-10-08T12:00:00.000Z");
const APP: ServiceCaller = { userId: "person", callerId: "rvc_app", callerName: "Other App" };

function tool(risk: ServiceTool["risk"]): ServiceTool {
  return { id: "list_contacts", name: "List contacts", risk } as unknown as ServiceTool;
}

function harness(options: { risk?: ServiceTool["risk"]; charged?: boolean } = {}) {
  const risk = options.risk ?? "read";
  const calls = new Map<string, ServiceCallRecord>();
  const delegations = new Map<string, ServiceDelegationRecord>();
  const invocations = new Map<string, ServiceInvocationRecord>();
  const executed: string[] = [];
  let clock = NOW;

  const deps: HostedCallDeps = {
    now: () => clock,
    resolveTool: async (_userId, name) =>
      name === "myaicrm-ab12cd.list_contacts"
        ? { listingId: "listing-1", serviceName: "MyAICrm", tool: tool(risk), toolName: name }
        : null,
    executorFor: async (userId) => ({
      async needsApproval(_args, toolCallId) {
        const needs = risk !== "read" || Boolean(options.charged);
        if (needs && !invocations.has(toolCallId)) {
          invocations.set(toolCallId, {
            approval_required: true,
            approval_source: "hosted",
            quote: options.charged ? { id: "q", expires_at: "", estimate: {}, max_cost: { credits: 2 } } : null,
            approved_at: null,
            user_id: userId,
            state: "awaiting_approval",
          } as unknown as ServiceInvocationRecord);
        }
        return needs;
      },
      async execute(args, toolCallId) {
        const invocation = invocations.get(toolCallId);
        if (invocation?.approval_required && !invocation.approved_at) {
          return { isError: true, content: [{ type: "text", text: "needs approval" }] };
        }
        executed.push(toolCallId);
        return { contacts: [{ id: "c1" }], echoed: args, __rearvy_service: { secret: "display" } };
      },
    }),
    loadCall: async (id) => calls.get(id) ?? null,
    createCall: async (record) => {
      if (calls.has(record.id)) return false;
      calls.set(record.id, record);
      return true;
    },
    updateCall: async (id, patch) => {
      const current = calls.get(id);
      if (current) calls.set(id, { ...current, ...patch });
    },
    loadDelegation: async (userId, callerId, listingId) =>
      delegations.get(delegationDocId(userId, callerId, listingId)) ?? null,
    saveDelegation: async (record) => {
      delegations.set(record.id, record);
    },
    loadInvocation: async (_userId, toolCallId) => invocations.get(toolCallId) ?? null,
    approveInvocation: async (_userId, toolCallId) => {
      const invocation = invocations.get(toolCallId);
      if (!invocation) return false;
      invocations.set(toolCallId, { ...invocation, approved_at: new Date(clock).toISOString() });
      return true;
    },
  };
  return {
    deps,
    calls,
    delegations,
    executed,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

const CALL = { toolName: "myaicrm-ab12cd.list_contacts", arguments: { limit: 5 }, idempotencyKey: "k-1" };

test("tool names are <service>.<tool>, and a tool id may contain dots", () => {
  assert.equal(publicServiceToolName("myaicrm-ab12cd", "list_contacts"), "myaicrm-ab12cd.list_contacts");
  assert.deepEqual(parsePublicServiceToolName("acme-docs-a1b2c3.docs.summarize"), {
    connectorId: "acme-docs-a1b2c3",
    toolId: "docs.summarize",
  });
  for (const bad of ["", ".tool", "Svc.tool", "svc.", "svc.Tool", 42]) {
    assert.equal(parsePublicServiceToolName(bad), null, String(bad));
  }
});

test("the first call from an app waits for the person, even for a free read", async () => {
  const h = harness();
  const created = await createHostedCall(h.deps, APP, CALL);
  assert.equal(created.ok && created.call.status, "awaiting_approval");
  assert.deepEqual(created.ok && created.call.approval_reasons, ["new_app"]);
  assert.deepEqual(h.executed, []);
  const view = created.ok ? hostedCallView(created.call, "https://www.rearvy.com") : null;
  assert.match(String(view?.approval_url), /^https:\/\/www\.rearvy\.com\/approve\//);
});

test("after the person approves, the call runs, and later free reads from that app run at once", async () => {
  const h = harness();
  const first = await createHostedCall(h.deps, APP, CALL);
  assert.ok(first.ok);
  const approved = await approveHostedCall(h.deps, "person", first.call.id);
  assert.equal(approved.ok && approved.call.status, "succeeded");
  assert.deepEqual(approved.ok && approved.call.result, { contacts: [{ id: "c1" }], echoed: { limit: 5 } });
  assert.equal(JSON.stringify(approved.ok && approved.call.result).includes("display"), false);

  const second = await createHostedCall(h.deps, APP, { ...CALL, idempotencyKey: "k-2" });
  assert.equal(second.ok && second.call.status, "succeeded");
  assert.equal(h.executed.length, 2);

  // A different app has no permission yet.
  const other = await createHostedCall(h.deps, { ...APP, callerId: "rvc_other" }, { ...CALL, idempotencyKey: "k-3" });
  assert.equal(other.ok && other.call.status, "awaiting_approval");
});

test("a tool that changes data, or costs money, waits every time even for a trusted app", async () => {
  for (const options of [{ risk: "write" as const }, { charged: true }]) {
    const h = harness(options);
    const first = await createHostedCall(h.deps, APP, CALL);
    assert.ok(first.ok);
    await approveHostedCall(h.deps, "person", first.call.id);

    const again = await createHostedCall(h.deps, APP, { ...CALL, idempotencyKey: "k-2" });
    assert.equal(again.ok && again.call.status, "awaiting_approval");
    assert.ok(again.ok && again.call.approval_reasons.includes(options.charged ? "charges" : "changes_data"));
    assert.equal(h.executed.length, 1);
  }
});

test("the same idempotency key finds the same call; other arguments under it are refused", async () => {
  const h = harness();
  const first = await createHostedCall(h.deps, APP, CALL);
  const repeat = await createHostedCall(h.deps, APP, CALL);
  assert.equal(first.ok && repeat.ok && first.call.id === repeat.call.id, true);
  const changed = await createHostedCall(h.deps, APP, { ...CALL, arguments: { limit: 99 } });
  assert.equal(changed.ok, false);
  assert.equal(!changed.ok && changed.code, "idempotency_conflict");
  assert.equal(h.calls.size, 1);
});

test("only the person can approve or decline, and an expired request cannot be approved", async () => {
  const h = harness();
  const first = await createHostedCall(h.deps, APP, CALL);
  assert.ok(first.ok);
  const stranger = await approveHostedCall(h.deps, "someone-else", first.call.id);
  assert.equal(stranger.ok, false);
  assert.equal(h.delegations.size, 0);

  h.advance(25 * 60 * 60 * 1_000);
  const late = await approveHostedCall(h.deps, "person", first.call.id);
  assert.equal(late.ok, false);
  assert.deepEqual(h.executed, []);

  const h2 = harness();
  const pending = await createHostedCall(h2.deps, APP, CALL);
  assert.ok(pending.ok);
  const declined = await declineHostedCall(h2.deps, "person", pending.call.id);
  assert.equal(declined.ok && declined.call.status, "declined");
  const afterDecline = await approveHostedCall(h2.deps, "person", pending.call.id);
  assert.equal(afterDecline.ok && afterDecline.call.status, "declined");
  assert.deepEqual(h2.executed, []);
});

test("an unknown tool name is not found", async () => {
  const h = harness();
  const result = await createHostedCall(h.deps, APP, { ...CALL, toolName: "nope-123456.tool" });
  assert.equal(!result.ok && result.code, "tool_not_found");
});
