import { randomUUID } from "crypto";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase/admin";
import {
  COLLECTIONS,
  type BusinessListingRecord,
  type BusinessListingServiceHealth,
  type ServiceEnablementRecord,
  type ServiceInvocationRecord,
  type ServiceUsageReceiptRecord,
} from "@/lib/firebase/schema";
import { readStoredServiceDefinition } from "@/lib/business-listings/listing-registry";
import type { ServiceDefinition } from "@/lib/business-listings/setup-package";
import { createServerLogger } from "@/lib/server-logger";
import { decryptSecret } from "../installation-store";
import type { ServiceEndpointConfig } from "./service-client";
import {
  invocationDocId,
  planInvocationClaim,
  serviceConnectorId,
  serviceRuntimeBlocker,
  type InvocationClaim,
} from "./service-runtime-state";

/**
 * Firestore access for services registered through a setup package. Every
 * collection here is server-only (see firestore.rules); routes and tools reach
 * it through the Admin SDK after their own ownership checks.
 */

const log = createServerLogger("ServiceStore");

export interface LoadedServiceListing {
  id: string;
  /** Stable id used in tool names and attribution. */
  connectorId: string;
  record: Omit<BusinessListingRecord, "id">;
  definition: ServiceDefinition;
}

export interface ServiceSecrets {
  apiKey: string;
  signingSecret: string;
  userRefSalt: string;
}

function listingsCollection() {
  return adminDb.collection(COLLECTIONS.BUSINESS_LISTINGS);
}

function toLoaded(id: string, record: Omit<BusinessListingRecord, "id">): LoadedServiceListing | null {
  const definition = readStoredServiceDefinition(record.service);
  if (!definition) return null;
  return { id, connectorId: serviceConnectorId(id, record.name), record, definition };
}

export async function loadServiceListing(listingId: string): Promise<LoadedServiceListing | null> {
  const snapshot = await listingsCollection().doc(listingId).get();
  if (!snapshot.exists) return null;
  return toLoaded(snapshot.id, snapshot.data() as Omit<BusinessListingRecord, "id">);
}

export async function loadServiceListings(listingIds: string[]): Promise<LoadedServiceListing[]> {
  const unique = [...new Set(listingIds)].slice(0, 100);
  if (unique.length === 0) return [];
  const snapshots = await adminDb.getAll(...unique.map((id) => listingsCollection().doc(id)));
  return snapshots.flatMap((snapshot) => {
    if (!snapshot.exists) return [];
    const loaded = toLoaded(snapshot.id, snapshot.data() as Omit<BusinessListingRecord, "id">);
    return loaded ? [loaded] : [];
  });
}

const PUBLISHED_CACHE_TTL_MS = 60_000;
let publishedCache: { expiresAt: number; value: LoadedServiceListing[] } | null = null;

/**
 * Every published, currently callable service. Cached briefly per instance:
 * suggestions read it on chat turns, while every actual call re-checks its own
 * listing directly.
 */
export async function listCallableServices(now = Date.now()): Promise<LoadedServiceListing[]> {
  if (publishedCache && publishedCache.expiresAt > now) return publishedCache.value;
  const snapshot = await listingsCollection().where("status", "==", "published").limit(200).get();
  const value = snapshot.docs.flatMap((doc) => {
    const record = doc.data() as Omit<BusinessListingRecord, "id">;
    if (!record.service || serviceRuntimeBlocker(record)) return [];
    const loaded = toLoaded(doc.id, record);
    return loaded ? [loaded] : [];
  });
  publishedCache = { expiresAt: now + PUBLISHED_CACHE_TTL_MS, value };
  return value;
}

export function invalidateCallableServicesCache() {
  publishedCache = null;
}

export function decryptServiceSecrets(record: Omit<BusinessListingRecord, "id">): ServiceSecrets | null {
  const apiKey = decryptSecret(record.integration?.api_key_enc, record.integration?.api_key_iv);
  const signingSecret = decryptSecret(
    record.integration?.signing_secret_enc,
    record.integration?.signing_secret_iv
  );
  const userRefSalt = decryptSecret(record.service?.user_ref_salt_enc, record.service?.user_ref_salt_iv);
  if (!apiKey || !signingSecret || !userRefSalt) return null;
  return { apiKey, signingSecret, userRefSalt };
}

export function serviceEndpointConfig(
  loaded: LoadedServiceListing,
  secrets: Pick<ServiceSecrets, "apiKey" | "signingSecret">
): ServiceEndpointConfig {
  const integration = loaded.record.integration;
  return {
    serviceId: loaded.id,
    serviceName: loaded.record.name,
    endpointUrl: integration?.endpoint_url ?? "",
    authHeader: integration?.auth_header ?? "Authorization",
    authScheme: integration?.auth_scheme ?? null,
    apiKey: secrets.apiKey,
    signingSecret: secrets.signingSecret,
  };
}

/** Takes a misbehaving service out of routing until its owner re-checks it. */
export async function recordServiceHealth(listingId: string, health: BusinessListingServiceHealth) {
  try {
    await listingsCollection().doc(listingId).update({ "service.health": health });
    invalidateCallableServicesCache();
  } catch (error) {
    log.warn(`Unable to record health for service '${listingId}':`, error);
  }
}

/* ------------------------------------------------------------------------ */
/* Enablements                                                              */
/* ------------------------------------------------------------------------ */

function enablementsCollection() {
  return adminDb.collection(COLLECTIONS.SERVICE_ENABLEMENTS);
}

export function enablementDocId(userId: string, listingId: string) {
  return `${userId}__${listingId}`;
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function normalizeEnablement(id: string, data: Record<string, unknown>): ServiceEnablementRecord | null {
  if (typeof data.user_id !== "string" || typeof data.listing_id !== "string") return null;
  const link = (data.account_link && typeof data.account_link === "object"
    ? data.account_link
    : {}) as Record<string, unknown>;
  return {
    id,
    user_id: data.user_id,
    listing_id: data.listing_id,
    status: data.status === "enabled" ? "enabled" : "disabled",
    granted_tool_ids: readStringArray(data.granted_tool_ids),
    preferred: data.preferred === true,
    account_link: {
      status: link.status === "linked" ? "linked" : "not_linked",
      account_label: typeof link.account_label === "string" ? link.account_label : null,
      verified_at: typeof link.verified_at === "string" ? link.verified_at : null,
    },
    created_at: typeof data.created_at === "string" ? data.created_at : "",
    updated_at: typeof data.updated_at === "string" ? data.updated_at : "",
  };
}

export async function listUserServiceEnablements(userId: string): Promise<ServiceEnablementRecord[]> {
  const snapshot = await enablementsCollection().where("user_id", "==", userId).limit(200).get();
  return snapshot.docs
    .map((doc) => normalizeEnablement(doc.id, doc.data()))
    .filter((record): record is ServiceEnablementRecord => record !== null);
}

export async function getServiceEnablement(
  userId: string,
  listingId: string
): Promise<ServiceEnablementRecord | null> {
  const doc = await enablementsCollection().doc(enablementDocId(userId, listingId)).get();
  if (!doc.exists) return null;
  const record = normalizeEnablement(doc.id, doc.data() ?? {});
  return record && record.user_id === userId ? record : null;
}

export async function saveServiceEnablement(input: {
  userId: string;
  listingId: string;
  status: "enabled" | "disabled";
  grantedToolIds?: string[];
  preferred?: boolean;
}): Promise<ServiceEnablementRecord> {
  const ref = enablementsCollection().doc(enablementDocId(input.userId, input.listingId));
  const now = new Date().toISOString();

  return adminDb.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const existing = snapshot.exists ? normalizeEnablement(snapshot.id, snapshot.data() ?? {}) : null;
    const next: ServiceEnablementRecord = {
      id: ref.id,
      user_id: input.userId,
      listing_id: input.listingId,
      status: input.status,
      granted_tool_ids: input.grantedToolIds ?? existing?.granted_tool_ids ?? [],
      preferred: input.preferred ?? existing?.preferred ?? false,
      account_link: existing?.account_link ?? { status: "not_linked", account_label: null, verified_at: null },
      created_at: existing?.created_at || now,
      updated_at: now,
    };
    const { id: _id, ...stored } = next;
    transaction.set(ref, stored);
    return next;
  });
}

export async function recordServiceAccountLink(input: {
  userId: string;
  listingId: string;
  linked: boolean;
  accountLabel: string | null;
}) {
  const now = new Date().toISOString();
  await enablementsCollection()
    .doc(enablementDocId(input.userId, input.listingId))
    .update({
      account_link: {
        status: input.linked ? "linked" : "not_linked",
        account_label: input.linked ? input.accountLabel : null,
        verified_at: now,
      },
      updated_at: now,
    });
}

/* ------------------------------------------------------------------------ */
/* Reliability stats                                                        */
/* ------------------------------------------------------------------------ */

export type ServiceOutcome = "succeeded" | "failed" | "uncertain";

/**
 * Counts outcomes per tool. Only failures that reflect on the service count
 * against it; a user's own spent allowance is not the service being unreliable.
 */
export async function recordServiceOutcome(
  listingId: string,
  toolId: string,
  outcome: ServiceOutcome,
  latencyMs: number | null
) {
  try {
    await adminDb
      .collection(COLLECTIONS.SERVICE_STATS)
      .doc(listingId)
      .set(
        {
          listing_id: listingId,
          // Map keys in `set` are literal, so tool ids containing dots are safe.
          tools: {
            [toolId]: {
              [outcome]: FieldValue.increment(1),
              ...(latencyMs !== null
                ? { latency_ms_total: FieldValue.increment(Math.max(0, Math.round(latencyMs))), timed: FieldValue.increment(1) }
                : {}),
            },
          },
          updated_at: new Date().toISOString(),
        },
        { merge: true }
      );
  } catch (error) {
    log.warn(`Unable to record an outcome for service '${listingId}':`, error);
  }
}

export async function loadServiceStats(
  listingIds: string[]
): Promise<Map<string, Map<string, { succeeded: number; failed: number }>>> {
  const result = new Map<string, Map<string, { succeeded: number; failed: number }>>();
  const unique = [...new Set(listingIds)].slice(0, 100);
  if (unique.length === 0) return result;

  try {
    const snapshots = await adminDb.getAll(
      ...unique.map((id) => adminDb.collection(COLLECTIONS.SERVICE_STATS).doc(id))
    );
    for (const snapshot of snapshots) {
      if (!snapshot.exists) continue;
      const tools = (snapshot.data()?.tools ?? {}) as Record<string, Record<string, unknown>>;
      const perTool = new Map<string, { succeeded: number; failed: number }>();
      for (const [toolId, counts] of Object.entries(tools)) {
        const succeeded = Number(counts.succeeded ?? 0);
        const failed = Number(counts.failed ?? 0) + Number(counts.uncertain ?? 0);
        perTool.set(toolId, {
          succeeded: Number.isFinite(succeeded) ? succeeded : 0,
          failed: Number.isFinite(failed) ? failed : 0,
        });
      }
      result.set(snapshot.id, perTool);
    }
  } catch (error) {
    // Track record is a tie-breaker; routing still works without it.
    log.warn("Unable to load service stats:", error);
  }
  return result;
}

/* ------------------------------------------------------------------------ */
/* Invocations                                                              */
/* ------------------------------------------------------------------------ */

function invocationsCollection() {
  return adminDb.collection(COLLECTIONS.SERVICE_INVOCATIONS);
}

function normalizeInvocation(id: string, data: Record<string, unknown>): ServiceInvocationRecord | null {
  if (typeof data.user_id !== "string" || typeof data.invocation_id !== "string") return null;
  return { id, ...(data as Omit<ServiceInvocationRecord, "id">) };
}

export async function loadServiceInvocation(
  userId: string,
  toolCallId: string
): Promise<ServiceInvocationRecord | null> {
  const doc = await invocationsCollection().doc(invocationDocId(userId, toolCallId)).get();
  if (!doc.exists) return null;
  const record = normalizeInvocation(doc.id, doc.data() ?? {});
  return record && record.user_id === userId ? record : null;
}

export async function loadServiceInvocationById(
  userId: string,
  id: string
): Promise<ServiceInvocationRecord | null> {
  if (!/^[a-f0-9]{64}$/.test(id)) return null;
  const doc = await invocationsCollection().doc(id).get();
  if (!doc.exists) return null;
  const record = normalizeInvocation(doc.id, doc.data() ?? {});
  return record && record.user_id === userId ? record : null;
}

type NewInvocationFields = Pick<
  ServiceInvocationRecord,
  "listing_id" | "tool_id" | "approval_required" | "access" | "plan_id" | "quote" | "approval_source"
>;

/**
 * Persists that a tool call needs the user's approval, with the verified
 * quote the user is about to see. The AI SDK asks `needsApproval` again when
 * the user's answer arrives; this record makes that second answer identical
 * to the first, and it is where the approval card reads the cost from. The
 * first decision wins: a later preflight can never change what was approved.
 */
export async function recordApprovalRequest(input: {
  userId: string;
  toolCallId: string;
  fields: Omit<NewInvocationFields, "approval_required">;
}): Promise<ServiceInvocationRecord> {
  const ref = invocationsCollection().doc(invocationDocId(input.userId, input.toolCallId));
  const now = new Date().toISOString();

  return adminDb.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (snapshot.exists) {
      const existing = normalizeInvocation(snapshot.id, snapshot.data() ?? {});
      if (existing && existing.user_id === input.userId) return existing;
    }
    const record: ServiceInvocationRecord = {
      id: ref.id,
      user_id: input.userId,
      tool_call_id: input.toolCallId,
      invocation_id: randomUUID(),
      state: "awaiting_approval",
      approval_required: true,
      job: null,
      receipt_id: null,
      failure: null,
      attempts: [],
      created_at: now,
      updated_at: now,
      ...input.fields,
    };
    const { id: _id, ...stored } = record;
    transaction.set(ref, stored);
    return record;
  });
}

/**
 * Records the person's approval of a hosted call, given on Rearvy's approval
 * page. Only a call that is still waiting, was asked for through the API, and
 * belongs to this person can be approved; anything else returns null.
 */
export async function approveHostedInvocation(input: {
  userId: string;
  toolCallId: string;
}): Promise<ServiceInvocationRecord | null> {
  const ref = invocationsCollection().doc(invocationDocId(input.userId, input.toolCallId));
  return adminDb.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const existing = snapshot.exists ? normalizeInvocation(snapshot.id, snapshot.data() ?? {}) : null;
    if (
      !existing ||
      existing.user_id !== input.userId ||
      existing.approval_source !== "hosted" ||
      existing.state !== "awaiting_approval"
    ) {
      return null;
    }
    if (existing.approved_at) return existing;
    const now = new Date().toISOString();
    transaction.update(ref, { approved_at: now, approved_by: input.userId, updated_at: now });
    return { ...existing, approved_at: now, approved_by: input.userId, updated_at: now };
  });
}

/**
 * Claims a tool call for execution. Exactly one request moves it to
 * `running`; every other concurrent or repeated request learns it is already
 * running, already done, or needs its outcome resolved — so a double-submitted
 * approval can never run or charge twice.
 */
export async function claimServiceInvocation(input: {
  userId: string;
  toolCallId: string;
  fields: NewInvocationFields;
  now?: number;
}): Promise<{ claim: InvocationClaim; record: ServiceInvocationRecord }> {
  const ref = invocationsCollection().doc(invocationDocId(input.userId, input.toolCallId));
  const nowMs = input.now ?? Date.now();
  const now = new Date(nowMs).toISOString();

  return adminDb.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const existing = snapshot.exists ? normalizeInvocation(snapshot.id, snapshot.data() ?? {}) : null;
    if (existing && existing.user_id !== input.userId) {
      throw new Error("This tool call belongs to a different account.");
    }

    const claim = planInvocationClaim(existing, nowMs);
    if (claim.action !== "start") return { claim, record: claim.record };

    const record: ServiceInvocationRecord = existing
      ? {
          ...existing,
          // The approved quote and decision stay exactly as the user saw them.
          access: existing.access ?? input.fields.access,
          plan_id: existing.plan_id ?? input.fields.plan_id,
          quote: existing.quote ?? input.fields.quote,
          state: "running",
          failure: null,
          updated_at: now,
        }
      : {
          id: ref.id,
          user_id: input.userId,
          tool_call_id: input.toolCallId,
          invocation_id: randomUUID(),
          state: "running",
          job: null,
          receipt_id: null,
          failure: null,
          attempts: [],
          created_at: now,
          updated_at: now,
          ...input.fields,
        };
    const { id: _id, ...stored } = record;
    transaction.set(ref, stored);
    return { claim, record };
  });
}

export async function updateServiceInvocation(
  id: string,
  patch: Partial<Omit<ServiceInvocationRecord, "id" | "user_id" | "tool_call_id" | "invocation_id">> & {
    attempt?: ServiceInvocationRecord["attempts"][number];
  }
) {
  const { attempt, ...fields } = patch;
  await invocationsCollection()
    .doc(id)
    .update({
      ...fields,
      ...(attempt ? { attempts: FieldValue.arrayUnion(attempt) } : {}),
      updated_at: new Date().toISOString(),
    });
}

/* ------------------------------------------------------------------------ */
/* Receipts                                                                 */
/* ------------------------------------------------------------------------ */

/**
 * Stores a service's receipt once. Keyed by service and invocation, so a
 * replayed response can never record a second charge.
 */
export async function storeServiceReceipt(
  receipt: Omit<ServiceUsageReceiptRecord, "id" | "recorded_at">
): Promise<string> {
  const id = `${receipt.listing_id}__${receipt.invocation_id}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 700);
  const ref = adminDb.collection(COLLECTIONS.SERVICE_USAGE_RECEIPTS).doc(id);
  try {
    await ref.create({ ...receipt, recorded_at: new Date().toISOString() });
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    // ALREADY_EXISTS: the same invocation's receipt was stored before.
    if (code !== 6 && code !== "already-exists") throw error;
  }
  return id;
}
