import assert from "node:assert/strict";
import test from "node:test";

import { summarizeClients, summarizeStatus, type StatusMission, type StatusWorker } from "./business-status";

const NOW = new Date("2026-10-20T12:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const worker = (id: string, extra: Partial<StatusWorker> = {}): StatusWorker => ({ id, name: id, title: "Helper", retired: false, hidden: false, ...extra });
const mission = (coworkerId: string, status: string, title = "Job", updatedAt = daysAgo(1)): StatusMission => ({ coworkerId, title, status, updatedAt });

const base = { profile: { name: "", type: "" }, integrations: [], missions: [], openQuestions: 0, orders: [], now: NOW };

test("a worker is working, needs the owner, failing or idle from its live missions", () => {
  const status = summarizeStatus({
    ...base,
    workers: [worker("a"), worker("b"), worker("c"), worker("d")],
    missions: [mission("a", "running", "Find leads"), mission("b", "awaiting_action_approval", "Send offer"), mission("c", "failed", "Sync"), mission("d", "completed")],
  });
  const byId = Object.fromEntries(status.employees.workers.map((entry) => [entry.id, entry]));
  assert.equal(byId.a.state, "working");
  assert.equal(byId.a.doing, "Find leads");
  assert.equal(byId.b.state, "needs-you");
  assert.equal(byId.c.state, "failing");
  assert.equal(byId.d.state, "idle");
  assert.equal(byId.d.doing, null);
  assert.deepEqual(
    [status.employees.working, status.employees.needYou, status.employees.failing, status.employees.idle],
    [1, 1, 1, 1]
  );
});

test("something waiting on the owner outranks work that is running", () => {
  const status = summarizeStatus({ ...base, workers: [worker("a")], missions: [mission("a", "running", "Run"), mission("a", "awaiting_plan_approval", "Plan")] });
  assert.equal(status.employees.workers[0].state, "needs-you");
});

test("retired and hidden workers are not on the team", () => {
  const status = summarizeStatus({ ...base, workers: [worker("a"), worker("b", { retired: true }), worker("c", { hidden: true })] });
  assert.equal(status.employees.total, 1);
});

test("customers are counted once each, and orders with no identity are not guessed into customers", () => {
  const clients = summarizeClients(
    [
      { placedAt: daysAgo(2), total: 10, customerKey: "a" },
      { placedAt: daysAgo(5), total: 10, customerKey: "a" },
      { placedAt: daysAgo(6), total: 10, customerKey: "b" },
      { placedAt: daysAgo(7), total: 10, customerKey: null },
      { placedAt: daysAgo(90), total: 10, customerKey: "old" },
    ],
    true,
    NOW
  );
  assert.equal(clients.customers, 2);
  assert.equal(clients.returning, 1);
  assert.equal(clients.newCustomers, 1);
  assert.equal(clients.unidentifiedOrders, 1);
  assert.equal(clients.lastOrderAt, daysAgo(2));
});

test("no store means clients are not connected, and a broken connection is named", () => {
  const status = summarizeStatus({ ...base, workers: [], integrations: [{ provider: "gmail", status: "error" }, { provider: "youtube", status: "active" }] });
  assert.equal(status.business.storeConnected, false);
  assert.equal(status.clients.connected, false);
  assert.deepEqual(status.business.needAttention, ["gmail"]);
  assert.equal(status.business.connected, 2);
});
