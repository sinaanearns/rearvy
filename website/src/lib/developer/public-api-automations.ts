import "server-only";

import { FieldPath, type Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { normalizeAutomationInput, type WorkAutomationInput } from "@/lib/work/platform";
import { PublicApiValidationError } from "./public-api-contracts";

const AUTOMATIONS = COLLECTIONS.WORK_SCHEDULED_AUTOMATIONS;
const RUNS = COLLECTIONS.WORK_AUTOMATION_RUNS;
const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;

function validateId(value: string, label: string) {
  if (!IDENTIFIER_PATTERN.test(value)) {
    throw new PublicApiValidationError("invalid_request", `${label} is invalid.`);
  }
  return value;
}

function timestamp(value: unknown) {
  if (typeof value === "string") return value;
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === "object" && "toDate" in value && typeof value.toDate === "function") {
    try {
      return value.toDate().toISOString();
    } catch {
      return null;
    }
  }
  return null;
}

export function serializePublicAutomation(id: string, data: Record<string, unknown>) {
  return {
    id,
    object: "automation",
    name: data.name,
    description: data.description ?? null,
    task: data.task,
    schedule: data.schedule,
    schedule_label: data.schedule_label,
    timezone: data.timezone,
    run_target: data.run_target,
    project_id: data.project_id ?? null,
    is_enabled: data.is_enabled !== false,
    approval_required: true,
    auto_execute_enabled: false,
    trusted_scope: "none",
    last_run_at: timestamp(data.last_run_at),
    next_run_at: timestamp(data.next_run_at),
    created_at: timestamp(data.created_at),
    updated_at: timestamp(data.updated_at),
  };
}

export function serializePublicAutomationRun(id: string, data: Record<string, unknown>) {
  return {
    id,
    object: "automation.run",
    automation_id: data.automation_id ?? null,
    status: data.status,
    trigger: data.trigger,
    run_target: data.run_target,
    project_id: data.project_id ?? null,
    approval_state: data.approval_state,
    task: data.task,
    output: data.output ?? null,
    error: data.error ?? null,
    created_at: timestamp(data.created_at),
    updated_at: timestamp(data.updated_at),
    started_at: timestamp(data.started_at),
    finished_at: timestamp(data.finished_at),
  };
}

export function parseAutomationListQuery(url: URL) {
  const raw = Number(url.searchParams.get("limit") || "20");
  const limit = Number.isFinite(raw) ? Math.min(Math.max(Math.floor(raw), 1), 100) : 20;
  const cursor = url.searchParams.get("cursor")?.trim() || null;
  if (cursor) validateId(cursor, "cursor");
  return { limit, cursor };
}

export async function listPublicApiAutomations(
  db: Firestore,
  input: { userId: string; apiKeyId: string; limit: number; cursor: string | null }
) {
  let query = db
    .collection(AUTOMATIONS)
    .where("api_owner_user_id", "==", input.userId)
    .orderBy(FieldPath.documentId());
  if (input.cursor) query = query.startAfter(input.cursor);
  query = query.limit(input.limit + 1);
  const snapshot = await query.get();
  const owned = snapshot.docs.filter((doc) => doc.data().user_id === input.userId);
  const hasMore = owned.length > input.limit;
  const docs = owned.slice(0, input.limit);
  return {
    data: docs.map((doc) => serializePublicAutomation(doc.id, doc.data())),
    nextCursor: hasMore ? docs.at(-1)?.id ?? null : null,
  };
}

export async function getOwnedPublicApiAutomation(
  db: Firestore,
  input: { userId: string; apiKeyId: string; automationId: string }
) {
  validateId(input.automationId, "automation_id");
  const snapshot = await db.collection(AUTOMATIONS).doc(input.automationId).get();
  const data = snapshot.data();
  if (
    !snapshot.exists ||
    !data ||
    data.user_id !== input.userId ||
    data.api_owner_user_id !== input.userId ||
    data.created_via !== "rearvy_api"
  ) {
    return null;
  }
  return { ref: snapshot.ref, data, serialized: serializePublicAutomation(snapshot.id, data) };
}

export async function createPublicApiAutomation(
  db: Firestore,
  input: {
    userId: string;
    apiKeyId: string;
    values: WorkAutomationInput;
    documentId?: string;
  }
) {
  const now = new Date().toISOString();
  const normalized = normalizeAutomationInput({
    ...input.values,
    approvalRequired: true,
    autoExecuteEnabled: false,
    trustedScope: "none",
  });
  const data = {
    user_id: input.userId,
    api_owner_user_id: input.userId,
    api_owner_key_id: input.apiKeyId,
    created_via: "rearvy_api",
    ...normalized,
    approval_required: true,
    auto_execute_enabled: false,
    trusted_scope: "none",
    last_run_at: null,
    created_at: now,
    updated_at: now,
  };
  const ref = input.documentId
    ? db.collection(AUTOMATIONS).doc(validateId(input.documentId, "automation_id"))
    : db.collection(AUTOMATIONS).doc();
  await ref.set(data);
  return serializePublicAutomation(ref.id, data);
}

export async function updatePublicApiAutomation(
  db: Firestore,
  input: {
    userId: string;
    apiKeyId: string;
    automationId: string;
    values: WorkAutomationInput;
  }
) {
  const owned = await getOwnedPublicApiAutomation(db, input);
  if (!owned) return null;
  const patch = normalizeAutomationInput(
    {
      ...input.values,
      approvalRequired: true,
      autoExecuteEnabled: false,
      trustedScope: "none",
    },
    owned.data
  );
  const safePatch = {
    ...patch,
    approval_required: true,
    auto_execute_enabled: false,
    trusted_scope: "none",
  };
  await owned.ref.set(safePatch, { merge: true });
  return serializePublicAutomation(input.automationId, { ...owned.data, ...safePatch });
}

export async function deletePublicApiAutomation(
  db: Firestore,
  input: { userId: string; apiKeyId: string; automationId: string }
) {
  const owned = await getOwnedPublicApiAutomation(db, input);
  if (!owned) return false;
  await owned.ref.delete();
  return true;
}

export async function enforcePublicApiAutomationApproval(
  db: Firestore,
  input: { userId: string; apiKeyId: string; automationId: string }
) {
  const owned = await getOwnedPublicApiAutomation(db, input);
  if (!owned) return null;
  await owned.ref.set(
    {
      approval_required: true,
      auto_execute_enabled: false,
      trusted_scope: "none",
      updated_at: new Date().toISOString(),
    },
    { merge: true }
  );
  return owned;
}

export async function getOwnedPublicApiAutomationRun(
  db: Firestore,
  input: { userId: string; apiKeyId: string; runId: string }
) {
  validateId(input.runId, "run_id");
  const snapshot = await db.collection(RUNS).doc(input.runId).get();
  const data = snapshot.data();
  if (!snapshot.exists || !data || data.user_id !== input.userId) return null;
  const automationId = typeof data.automation_id === "string" ? data.automation_id : "";
  const automation = automationId
    ? await getOwnedPublicApiAutomation(db, { ...input, automationId })
    : null;
  if (!automation) return null;
  return serializePublicAutomationRun(snapshot.id, data);
}
