import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { packJson, unpackJson } from "./json";
import { FLOW_LIMITS } from "./limits";
import {
  FlowError,
  type FlowAppearance,
  type FlowCounters,
  type FlowDefinition,
  type FlowItem,
  type FlowRecord,
  type FlowRunMode,
  type FlowRunRecord,
  type FlowRunStatus,
  type FlowStatus,
  type NodeRunSummary,
  type PendingWait,
} from "./types";
import type { EngineCheckpoint } from "./engine";
import type { ResumeInput } from "./node-types";

/**
 * Firestore persistence for automations. Queries are equality-only (sorted in
 * memory over small, bounded sets) so nothing here needs a composite index,
 * and every write is a whole-document set or a transaction.
 */

type Raw = Record<string, unknown>;

export function nowIso() {
  return new Date().toISOString();
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function nullableStr(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function isoOf(value: unknown): string | null {
  if (typeof value === "string" && value) return value;
  if (value && typeof value === "object" && "toDate" in value && typeof (value as { toDate: unknown }).toDate === "function") {
    try {
      return (value as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return null;
    }
  }
  return null;
}

export function shortHash(...parts: string[]): string {
  return createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 32);
}

// ------------------------------------------------------------------ flows

export function flowToDoc(flow: FlowRecord): Raw {
  return {
    user_id: flow.user_id,
    name: flow.name,
    description: flow.description,
    status: flow.status,
    definition_json: packJson(flow.definition, FLOW_LIMITS.maxDefinitionBytes + 4096, "The automation"),
    version: flow.version,
    origin_chat_id: flow.origin_chat_id,
    assumptions: flow.assumptions,
    confidence_score: flow.confidence_score,
    tags: flow.tags,
    appearance: flow.appearance ?? { icon: null, color: null },
    schedule_state_json: JSON.stringify(flow.schedule_state),
    next_run_at: flow.next_run_at,
    last_run_at: flow.last_run_at,
    last_run_status: flow.last_run_status,
    run_count: flow.run_count,
    consecutive_failures: flow.consecutive_failures,
    activated_at: flow.activated_at,
    created_at: flow.created_at,
    updated_at: flow.updated_at,
  };
}

function appearanceFromDoc(value: unknown): FlowAppearance {
  const raw = value && typeof value === "object" ? (value as Raw) : {};
  return { icon: nullableStr(raw.icon), color: nullableStr(raw.color) };
}

export function flowFromDoc(id: string, data: Raw): FlowRecord {
  const definition = unpackJson<FlowDefinition | null>(data.definition_json, null);
  return {
    id,
    user_id: str(data.user_id),
    name: str(data.name, "Untitled automation"),
    description: str(data.description),
    status: (["draft", "active", "paused", "archived"] as const).includes(data.status as FlowStatus) ? (data.status as FlowStatus) : "draft",
    definition: definition ?? { nodes: [], connections: [], settings: { timezone: "UTC", errorFlowId: null, notifyOnFailure: true, maxRunSeconds: FLOW_LIMITS.defaultMaxRunSeconds, concurrency: "allow" } },
    version: num(data.version, 1),
    origin_chat_id: nullableStr(data.origin_chat_id),
    assumptions: Array.isArray(data.assumptions) ? (data.assumptions as unknown[]).filter((a): a is string => typeof a === "string") : [],
    confidence_score: num(data.confidence_score, 0.5),
    tags: Array.isArray(data.tags) ? (data.tags as unknown[]).filter((t): t is string => typeof t === "string") : [],
    appearance: appearanceFromDoc(data.appearance),
    schedule_state: unpackJson<FlowRecord["schedule_state"]>(data.schedule_state_json, {}),
    next_run_at: isoOf(data.next_run_at),
    last_run_at: isoOf(data.last_run_at),
    last_run_status: (nullableStr(data.last_run_status) as FlowRunStatus | null) ?? null,
    run_count: num(data.run_count),
    consecutive_failures: num(data.consecutive_failures),
    activated_at: isoOf(data.activated_at),
    created_at: isoOf(data.created_at) ?? nowIso(),
    updated_at: isoOf(data.updated_at) ?? nowIso(),
  };
}

export async function createFlow(
  db: Firestore,
  input: {
    userId: string;
    name: string;
    description: string;
    definition: FlowDefinition;
    assumptions: string[];
    confidenceScore: number;
    tags: string[];
    originChatId: string | null;
    appearance?: FlowAppearance;
    id?: string;
  }
): Promise<FlowRecord> {
  const ref = input.id ? db.collection(COLLECTIONS.FLOWS).doc(input.id) : db.collection(COLLECTIONS.FLOWS).doc();
  const now = nowIso();
  const flow: FlowRecord = {
    id: ref.id,
    user_id: input.userId,
    name: input.name,
    description: input.description,
    status: "draft",
    definition: input.definition,
    version: 1,
    origin_chat_id: input.originChatId,
    assumptions: input.assumptions,
    confidence_score: input.confidenceScore,
    tags: input.tags,
    appearance: input.appearance ?? { icon: null, color: null },
    schedule_state: {},
    next_run_at: null,
    last_run_at: null,
    last_run_status: null,
    run_count: 0,
    consecutive_failures: 0,
    activated_at: null,
    created_at: now,
    updated_at: now,
  };
  await ref.set(flowToDoc(flow));
  return flow;
}

export async function getFlow(db: Firestore, userId: string, flowId: string): Promise<FlowRecord | null> {
  if (!flowId || flowId.includes("/")) return null;
  const snapshot = await db.collection(COLLECTIONS.FLOWS).doc(flowId).get();
  const data = snapshot.data();
  if (!snapshot.exists || !data || data.user_id !== userId) return null;
  return flowFromDoc(snapshot.id, data);
}

/** For workers acting for the flow's owner (scheduler, webhooks). */
export async function getFlowById(db: Firestore, flowId: string): Promise<FlowRecord | null> {
  if (!flowId || flowId.includes("/")) return null;
  const snapshot = await db.collection(COLLECTIONS.FLOWS).doc(flowId).get();
  const data = snapshot.data();
  return snapshot.exists && data ? flowFromDoc(snapshot.id, data) : null;
}

export async function listFlows(
  db: Firestore,
  userId: string,
  options: { includeArchived?: boolean; limit?: number } = {}
): Promise<FlowRecord[]> {
  const snapshot = await db.collection(COLLECTIONS.FLOWS).where("user_id", "==", userId).limit(300).get();
  const flows = snapshot.docs
    .map((doc: { id: string; data: () => Raw }) => flowFromDoc(doc.id, doc.data()))
    .filter((flow: FlowRecord) => options.includeArchived || flow.status !== "archived")
    .sort((a: FlowRecord, b: FlowRecord) => b.updated_at.localeCompare(a.updated_at));
  return flows.slice(0, options.limit ?? 100);
}

/** Replaces a flow document, failing if someone else changed it first. */
export async function saveFlow(
  db: Firestore,
  flow: FlowRecord,
  options: { expectedVersion?: number } = {}
): Promise<FlowRecord> {
  const ref = db.collection(COLLECTIONS.FLOWS).doc(flow.id);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const current = snapshot.data();
    if (!snapshot.exists || !current || current.user_id !== flow.user_id) {
      throw new FlowError("validation", "That automation no longer exists.");
    }
    if (options.expectedVersion !== undefined && num(current.version) !== options.expectedVersion) {
      throw new FlowError("validation", `The automation changed since you last loaded it (it is now version ${num(current.version)}). Fetch it again and re-apply your change.`);
    }
    const next = { ...flow, updated_at: nowIso() };
    transaction.set(ref, flowToDoc(next));
    return next;
  });
}

/** A small, race-safe patch for fields workers update (stats, schedule state). */
export async function patchFlow(
  db: Firestore,
  flowId: string,
  patch: (flow: FlowRecord) => FlowRecord | null
): Promise<FlowRecord | null> {
  const ref = db.collection(COLLECTIONS.FLOWS).doc(flowId);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const data = snapshot.data();
    if (!snapshot.exists || !data) return null;
    const current = flowFromDoc(snapshot.id, data);
    const next = patch(current);
    if (!next) return current;
    const saved = { ...next, updated_at: nowIso() };
    transaction.set(ref, flowToDoc(saved));
    return saved;
  });
}

export async function findDueFlows(db: Firestore, now: string, limit: number): Promise<FlowRecord[]> {
  const snapshot = await db.collection(COLLECTIONS.FLOWS).where("next_run_at", "<=", now).limit(Math.max(1, limit)).get();
  return snapshot.docs
    .map((doc: { id: string; data: () => Raw }) => flowFromDoc(doc.id, doc.data()))
    .filter((flow: FlowRecord) => flow.status === "active" && flow.next_run_at !== null && flow.next_run_at <= now);
}

// ---------------------------------------------------------------- versions

export async function saveVersion(db: Firestore, flow: FlowRecord, note: string | null) {
  await db.collection(COLLECTIONS.FLOW_VERSIONS).doc(`${flow.id}__${flow.version}`).set({
    user_id: flow.user_id,
    flow_id: flow.id,
    version: flow.version,
    name: flow.name,
    note,
    definition_json: packJson(flow.definition, FLOW_LIMITS.maxDefinitionBytes + 4096, "The automation"),
    created_at: nowIso(),
  });
}

export async function listVersions(db: Firestore, userId: string, flowId: string) {
  const snapshot = await db.collection(COLLECTIONS.FLOW_VERSIONS).where("flow_id", "==", flowId).limit(100).get();
  return snapshot.docs
    .map((doc: { id: string; data: () => Raw }) => doc.data())
    .filter((d: Raw) => d.user_id === userId)
    .map((d: Raw) => ({ version: num(d.version), name: str(d.name), note: nullableStr(d.note), created_at: str(d.created_at) }))
    .sort((a: { version: number }, b: { version: number }) => b.version - a.version);
}

export async function getVersion(db: Firestore, userId: string, flowId: string, version: number) {
  const snapshot = await db.collection(COLLECTIONS.FLOW_VERSIONS).doc(`${flowId}__${version}`).get();
  const data = snapshot.data();
  if (!snapshot.exists || !data || data.user_id !== userId) return null;
  return { version, name: str(data.name), definition: unpackJson<FlowDefinition | null>(data.definition_json, null) };
}

// -------------------------------------------------------------------- runs

export function runToDoc(
  run: FlowRunRecord,
  extra: { definition?: FlowDefinition; triggerItems?: FlowItem[]; decisions?: Record<string, ResumeInput>; dryRun?: boolean; originChatId?: string | null } = {}
): Raw {
  const doc: Raw = {
    user_id: run.user_id,
    flow_id: run.flow_id,
    flow_name: run.flow_name,
    flow_version: run.flow_version,
    mode: run.mode,
    status: run.status,
    trigger_node: run.trigger_node,
    parent_run_id: run.parent_run_id,
    depth: run.depth,
    nodes_json: JSON.stringify(run.nodes),
    waiting_json: JSON.stringify(run.waiting),
    counters: run.counters,
    error_node: run.error?.node ?? null,
    error_message: run.error?.message ?? null,
    result_preview_json: JSON.stringify(run.result_preview ?? null),
    lease_owner: run.lease_owner,
    lease_expires_at: run.lease_expires_at,
    resume_at: run.resume_at,
    created_at: run.created_at,
    started_at: run.started_at,
    finished_at: run.finished_at,
    updated_at: run.updated_at,
  };
  if (extra.definition) doc.definition_json = packJson(extra.definition, FLOW_LIMITS.maxDefinitionBytes + 4096, "The automation");
  if (extra.triggerItems) doc.trigger_items_json = packJson(extra.triggerItems, 256 * 1024, "The trigger data");
  if (extra.decisions) doc.decisions_json = JSON.stringify(extra.decisions);
  if (extra.dryRun !== undefined) doc.dry_run = extra.dryRun;
  if (extra.originChatId !== undefined) doc.origin_chat_id = extra.originChatId;
  return doc;
}

export function runFromDoc(id: string, data: Raw): FlowRunRecord {
  const counters = (data.counters && typeof data.counters === "object" ? data.counters : {}) as Partial<FlowCounters>;
  return {
    id,
    user_id: str(data.user_id),
    flow_id: str(data.flow_id),
    flow_name: str(data.flow_name),
    flow_version: num(data.flow_version, 1),
    mode: (str(data.mode, "manual") as FlowRunMode),
    status: (str(data.status, "queued") as FlowRunStatus),
    trigger_node: str(data.trigger_node),
    parent_run_id: nullableStr(data.parent_run_id),
    depth: num(data.depth),
    nodes: unpackJson<Record<string, NodeRunSummary>>(data.nodes_json, {}),
    waiting: unpackJson<PendingWait[]>(data.waiting_json, []),
    counters: {
      nodeExecutions: num(counters.nodeExecutions),
      httpCalls: num(counters.httpCalls),
      toolCalls: num(counters.toolCalls),
      aiCalls: num(counters.aiCalls),
      notifications: num(counters.notifications),
      tableWrites: num(counters.tableWrites),
      dataBytes: num(counters.dataBytes),
    },
    error: data.error_message ? { node: nullableStr(data.error_node), message: str(data.error_message) } : null,
    result_preview: unpackJson<unknown>(data.result_preview_json, null),
    lease_owner: nullableStr(data.lease_owner),
    lease_expires_at: nullableStr(data.lease_expires_at),
    resume_at: nullableStr(data.resume_at),
    created_at: isoOf(data.created_at) ?? nowIso(),
    started_at: isoOf(data.started_at),
    finished_at: isoOf(data.finished_at),
    updated_at: isoOf(data.updated_at) ?? nowIso(),
  };
}

export type RunExtras = {
  definition: FlowDefinition | null;
  triggerItems: FlowItem[];
  decisions: Record<string, ResumeInput>;
  dryRun: boolean;
  originChatId: string | null;
};

export function extrasFromDoc(data: Raw): RunExtras {
  return {
    definition: unpackJson<FlowDefinition | null>(data.definition_json, null),
    triggerItems: unpackJson<FlowItem[]>(data.trigger_items_json, []),
    decisions: unpackJson<Record<string, ResumeInput>>(data.decisions_json, {}),
    dryRun: data.dry_run === true,
    originChatId: nullableStr(data.origin_chat_id),
  };
}

/** Creates a run unless one with this id exists. Returns whether it was created. */
export async function createRunIfAbsent(
  db: Firestore,
  run: FlowRunRecord,
  extra: Parameters<typeof runToDoc>[1]
): Promise<boolean> {
  const ref = db.collection(COLLECTIONS.FLOW_RUNS).doc(run.id);
  const doc = runToDoc(run, extra);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (snapshot.exists) return false;
    transaction.set(ref, doc);
    return true;
  });
}

export async function getRunDoc(db: Firestore, runId: string): Promise<{ run: FlowRunRecord; extras: RunExtras } | null> {
  if (!runId || runId.includes("/")) return null;
  const snapshot = await db.collection(COLLECTIONS.FLOW_RUNS).doc(runId).get();
  const data = snapshot.data();
  if (!snapshot.exists || !data) return null;
  return { run: runFromDoc(snapshot.id, data), extras: extrasFromDoc(data) };
}

export async function getRun(db: Firestore, userId: string, runId: string) {
  const found = await getRunDoc(db, runId);
  return found && found.run.user_id === userId ? found : null;
}

export async function updateRun(
  db: Firestore,
  runId: string,
  mutate: (run: FlowRunRecord, extras: RunExtras) => { run: FlowRunRecord; decisions?: Record<string, ResumeInput> } | null
): Promise<FlowRunRecord | null> {
  const ref = db.collection(COLLECTIONS.FLOW_RUNS).doc(runId);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const data = snapshot.data();
    if (!snapshot.exists || !data) return null;
    const current = runFromDoc(snapshot.id, data);
    const result = mutate(current, extrasFromDoc(data));
    if (!result) return current;
    const next = { ...result.run, updated_at: nowIso() };
    // Merge so the large snapshot fields (definition, trigger data) are kept as-is.
    transaction.set(ref, { ...runToDoc(next, result.decisions ? { decisions: result.decisions } : {}) }, { merge: true });
    return next;
  });
}

/** Direct, non-transactional progress write used by the worker that holds the lease. */
export async function writeRunProgress(db: Firestore, run: FlowRunRecord, extra?: Parameters<typeof runToDoc>[1]) {
  await db.collection(COLLECTIONS.FLOW_RUNS).doc(run.id).set(runToDoc({ ...run, updated_at: nowIso() }, extra ?? {}), { merge: true });
}

export async function claimRun(
  db: Firestore,
  runId: string,
  owner: string,
  now: Date
): Promise<{ run: FlowRunRecord; extras: RunExtras } | null> {
  const ref = db.collection(COLLECTIONS.FLOW_RUNS).doc(runId);
  const nowText = now.toISOString();
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const data = snapshot.data();
    if (!snapshot.exists || !data) return null;
    const run = runFromDoc(snapshot.id, data);
    if (run.status === "success" || run.status === "failed" || run.status === "canceled") return null;
    if (run.lease_owner && run.lease_owner !== owner && run.lease_expires_at && run.lease_expires_at > nowText) return null;
    const claimed: FlowRunRecord = {
      ...run,
      status: "running",
      lease_owner: owner,
      lease_expires_at: new Date(now.getTime() + FLOW_LIMITS.leaseMs).toISOString(),
      started_at: run.started_at ?? nowText,
      updated_at: nowText,
    };
    transaction.set(ref, runToDoc(claimed), { merge: true });
    return { run: claimed, extras: extrasFromDoc(data) };
  });
}

export async function listRuns(
  db: Firestore,
  userId: string,
  options: { flowId?: string; status?: FlowRunStatus; limit?: number } = {}
): Promise<FlowRunRecord[]> {
  let query = db.collection(COLLECTIONS.FLOW_RUNS).where("user_id", "==", userId);
  if (options.flowId) query = query.where("flow_id", "==", options.flowId);
  if (options.status) query = query.where("status", "==", options.status);
  const snapshot = await query.limit(400).get();
  return snapshot.docs
    .map((doc: { id: string; data: () => Raw }) => runFromDoc(doc.id, doc.data()))
    .sort((a: FlowRunRecord, b: FlowRunRecord) => b.created_at.localeCompare(a.created_at))
    .slice(0, options.limit ?? 20);
}

export async function listRunsByStatus(db: Firestore, status: FlowRunStatus, limit: number): Promise<FlowRunRecord[]> {
  const snapshot = await db.collection(COLLECTIONS.FLOW_RUNS).where("status", "==", status).limit(limit).get();
  return snapshot.docs.map((doc: { id: string; data: () => Raw }) => runFromDoc(doc.id, doc.data()));
}

export async function countActiveRuns(db: Firestore, flowId: string): Promise<number> {
  const [running, queued] = await Promise.all([
    db.collection(COLLECTIONS.FLOW_RUNS).where("flow_id", "==", flowId).where("status", "==", "running").limit(5).get(),
    db.collection(COLLECTIONS.FLOW_RUNS).where("flow_id", "==", flowId).where("status", "==", "queued").limit(5).get(),
  ]);
  const nowText = nowIso();
  const live = running.docs.filter((d: { data: () => Raw }) => {
    const lease = nullableStr(d.data().lease_expires_at);
    return !lease || lease > nowText;
  });
  return live.length + queued.docs.length;
}

// ------------------------------------------------------------------- steps

export function stepId(runId: string, node: string) {
  return `${runId}__${shortHash(node)}`;
}

export async function saveStep(
  db: Firestore,
  input: { runId: string; userId: string; node: string; outputs: Record<string, FlowItem[]> }
) {
  await db.collection(COLLECTIONS.FLOW_RUN_STEPS).doc(stepId(input.runId, input.node)).set({
    user_id: input.userId,
    run_id: input.runId,
    node: input.node,
    outputs_json: packJson(input.outputs, FLOW_LIMITS.maxNodeOutputBytes + 64 * 1024, `Output of '${input.node}'`),
    updated_at: nowIso(),
  });
}

export async function loadOutputs(db: Firestore, runId: string): Promise<EngineCheckpoint["outputs"]> {
  const snapshot = await db.collection(COLLECTIONS.FLOW_RUN_STEPS).where("run_id", "==", runId).limit(200).get();
  const outputs: EngineCheckpoint["outputs"] = {};
  for (const doc of snapshot.docs as Array<{ data: () => Raw }>) {
    const data = doc.data();
    outputs[str(data.node)] = unpackJson<Record<string, FlowItem[]>>(data.outputs_json, {});
  }
  return outputs;
}

export async function deleteRunCascade(db: Firestore, runId: string) {
  const steps = await db.collection(COLLECTIONS.FLOW_RUN_STEPS).where("run_id", "==", runId).limit(200).get();
  for (const doc of steps.docs as Array<{ ref: { delete: () => Promise<unknown> } }>) await doc.ref.delete();
  await db.collection(COLLECTIONS.FLOW_RUNS).doc(runId).delete();
}

// ---------------------------------------------------------------- webhooks

export function hashWebhookToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function registerWebhook(db: Firestore, input: { userId: string; flowId: string; node: string; token: string }) {
  await db.collection(COLLECTIONS.FLOW_WEBHOOKS).doc(hashWebhookToken(input.token)).set({
    user_id: input.userId,
    flow_id: input.flowId,
    node: input.node,
    created_at: nowIso(),
  });
}

export async function lookupWebhook(db: Firestore, token: string) {
  if (!/^[A-Za-z0-9_-]{24,64}$/.test(token)) return null;
  const snapshot = await db.collection(COLLECTIONS.FLOW_WEBHOOKS).doc(hashWebhookToken(token)).get();
  const data = snapshot.data();
  if (!snapshot.exists || !data) return null;
  return { userId: str(data.user_id), flowId: str(data.flow_id), node: str(data.node) };
}

export async function listWebhooks(db: Firestore, userId: string, flowId: string) {
  const snapshot = await db.collection(COLLECTIONS.FLOW_WEBHOOKS).where("flow_id", "==", flowId).limit(20).get();
  return (snapshot.docs as Array<{ id: string; data: () => Raw }>)
    .filter((doc) => doc.data().user_id === userId)
    .map((doc) => ({ hash: doc.id, node: str(doc.data().node), createdAt: str(doc.data().created_at) }));
}

export async function deleteWebhookByHash(db: Firestore, hash: string) {
  await db.collection(COLLECTIONS.FLOW_WEBHOOKS).doc(hash).delete();
}

export async function deleteWebhooksForFlow(db: Firestore, flowId: string) {
  const snapshot = await db.collection(COLLECTIONS.FLOW_WEBHOOKS).where("flow_id", "==", flowId).limit(20).get();
  for (const doc of snapshot.docs as Array<{ ref: { delete: () => Promise<unknown> } }>) await doc.ref.delete();
}

// ------------------------------------------------------------------- usage

export function usageDocId(userId: string, day: string) {
  return `${userId}__${day}`;
}

/** Counts a run against the day's allowance. Throws a limit error when it is spent. */
export async function reserveRunQuota(db: Firestore, userId: string, perDay: number, now: Date) {
  const day = now.toISOString().slice(0, 10);
  const ref = db.collection(COLLECTIONS.FLOW_USAGE).doc(usageDocId(userId, day));
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const used = num(snapshot.data()?.runs);
    if (used >= perDay) {
      throw new FlowError("limit", `You have used all ${perDay} automation runs for today (UTC). The allowance resets at 00:00 UTC.`);
    }
    transaction.set(ref, { user_id: userId, day, runs: used + 1, updated_at: nowIso() });
  });
}
