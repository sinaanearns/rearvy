/**
 * The status half of the Business tab: who is on the team, what they are doing,
 * who the customers are and what is connected. Everything here is counted from
 * records Rearvy holds; a source that is not connected reads as "not connected",
 * never as a zero that looks like a bad month.
 */

const DAY_MS = 86_400_000;

/** Mission states in which the worker is doing or about to do something. */
const WORKING = new Set(["active", "running", "sleeping", "evaluating", "waiting_external"]);
/** Mission states that are stopped until the owner decides. */
const NEEDS_OWNER = new Set(["draft", "awaiting_plan_approval", "awaiting_action_approval"]);
const FINISHED = new Set(["completed", "canceled"]);

export type StatusWorker = { id: string; name: string; title: string; retired: boolean; hidden: boolean };
export type StatusMission = { coworkerId: string | null; title: string; status: string; updatedAt: string };
export type StatusOrder = { placedAt: string; total: number; customerKey: string | null };
export type StatusIntegration = { provider: string; status: string };

export type WorkerStatus = {
  id: string;
  name: string;
  title: string;
  state: "working" | "needs-you" | "idle" | "failing";
  /** The title of the mission that decides the state, or null when idle. */
  doing: string | null;
  missions: number;
  lastActiveAt: string | null;
};

export type ClientStatus = {
  connected: boolean;
  windowDays: number;
  customers: number;
  returning: number;
  newCustomers: number;
  /** Orders that carry no customer identity, so they are not counted as customers. */
  unidentifiedOrders: number;
  lastOrderAt: string | null;
};

export type BusinessStatus = {
  business: { name: string; type: string; connected: number; needAttention: string[]; storeConnected: boolean; ordersSynced: number };
  employees: {
    total: number;
    working: number;
    needYou: number;
    failing: number;
    idle: number;
    openQuestions: number;
    workers: WorkerStatus[];
  };
  clients: ClientStatus;
};

const BROKEN_INTEGRATION = new Set(["error", "expired", "revoked", "disconnected", "needs_reauth", "failed"]);
const STORE_PROVIDERS = new Set(["shopify", "woocommerce", "stripe", "square", "etsy", "bigcommerce"]);

function latest(values: string[]): string | null {
  const times = values.map((value) => Date.parse(value)).filter(Number.isFinite);
  return times.length > 0 ? new Date(Math.max(...times)).toISOString() : null;
}

function summarizeWorker(worker: StatusWorker, missions: StatusMission[]): WorkerStatus {
  const mine = missions.filter((mission) => mission.coworkerId === worker.id);
  const live = mine.filter((mission) => !FINISHED.has(mission.status));
  const byRecency = [...live].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const failing = byRecency.find((mission) => mission.status === "failed");
  const needsOwner = byRecency.find((mission) => NEEDS_OWNER.has(mission.status));
  const working = byRecency.find((mission) => WORKING.has(mission.status));
  const decisive = needsOwner ?? failing ?? working ?? null;
  return {
    id: worker.id,
    name: worker.name,
    title: worker.title,
    state: needsOwner ? "needs-you" : failing ? "failing" : working ? "working" : "idle",
    doing: decisive?.title ?? null,
    missions: live.length,
    lastActiveAt: latest(mine.map((mission) => mission.updatedAt)),
  };
}

export function summarizeClients(orders: StatusOrder[], connectedStore: boolean, now: Date, windowDays = 60): ClientStatus {
  const since = now.getTime() - windowDays * DAY_MS;
  const inWindow = orders.filter((order) => {
    const at = Date.parse(order.placedAt);
    return Number.isFinite(at) && at >= since && at <= now.getTime();
  });
  const perCustomer = new Map<string, number>();
  let unidentified = 0;
  for (const order of inWindow) {
    if (!order.customerKey) unidentified += 1;
    else perCustomer.set(order.customerKey, (perCustomer.get(order.customerKey) ?? 0) + 1);
  }
  const returning = [...perCustomer.values()].filter((count) => count > 1).length;
  return {
    connected: connectedStore,
    windowDays,
    customers: perCustomer.size,
    returning,
    newCustomers: perCustomer.size - returning,
    unidentifiedOrders: unidentified,
    lastOrderAt: latest(inWindow.map((order) => order.placedAt)),
  };
}

export function summarizeStatus(input: {
  profile: { name: string; type: string };
  integrations: StatusIntegration[];
  workers: StatusWorker[];
  missions: StatusMission[];
  openQuestions: number;
  orders: StatusOrder[];
  now?: Date;
}): BusinessStatus {
  const now = input.now ?? new Date();
  const roster = input.workers.filter((worker) => !worker.retired && !worker.hidden);
  const workers = roster.map((worker) => summarizeWorker(worker, input.missions));
  const storeConnected = input.integrations.some((entry) => STORE_PROVIDERS.has(entry.provider.toLowerCase()));
  const clients = summarizeClients(input.orders, storeConnected, now);
  const inWindow = input.orders.filter((order) => {
    const at = Date.parse(order.placedAt);
    return Number.isFinite(at) && at >= now.getTime() - clients.windowDays * DAY_MS;
  });
  const count = (state: WorkerStatus["state"]) => workers.filter((worker) => worker.state === state).length;
  return {
    business: {
      name: input.profile.name,
      type: input.profile.type,
      connected: input.integrations.length,
      needAttention: input.integrations.filter((entry) => BROKEN_INTEGRATION.has(entry.status.toLowerCase())).map((entry) => entry.provider),
      storeConnected,
      ordersSynced: inWindow.length,
    },
    employees: {
      total: workers.length,
      working: count("working"),
      needYou: count("needs-you"),
      failing: count("failing"),
      idle: count("idle"),
      openQuestions: input.openQuestions,
      workers,
    },
    clients,
  };
}
