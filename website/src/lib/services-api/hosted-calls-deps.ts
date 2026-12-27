import { adminDb } from "@/lib/firebase/admin";
import {
  COLLECTIONS,
  type ServiceCallRecord,
  type ServiceDelegationRecord,
  type ServiceEnablementRecord,
} from "@/lib/firebase/schema";
import { serviceAudienceAllows } from "@/lib/rearvy-connectors/services/service-audience";
import { ServiceExecutor } from "@/lib/rearvy-connectors/services/service-executor";
import {
  serviceConnectorId,
  serviceRuntimeBlocker,
  serviceUserRef,
} from "@/lib/rearvy-connectors/services/service-runtime-state";
import {
  approveHostedInvocation,
  decryptServiceSecrets,
  getServiceEnablement,
  listCallableServices,
  loadServiceInvocation,
  loadServiceListing,
  loadServiceListings,
  type LoadedServiceListing,
} from "@/lib/rearvy-connectors/services/service-store";
import { createServiceExecutorDeps } from "@/lib/rearvy-connectors/services/service-tools";
import { delegationDocId, type HostedCallDeps } from "./hosted-calls";
import { parsePublicServiceToolName, publicServiceToolName } from "./tool-names";

/**
 * Every service this person may call right now: the published catalogue, plus
 * unlisted services they own.
 */
export async function listServicesVisibleTo(userId: string): Promise<LoadedServiceListing[]> {
  const published = await listCallableServices();

  const unlistedIds = new Set<string>();
  const listings = adminDb.collection(COLLECTIONS.BUSINESS_LISTINGS);
  const owned = await listings.where("owner_user_id", "==", userId).where("status", "==", "unlisted").limit(50).get();
  for (const doc of owned.docs) unlistedIds.add(doc.id);

  const unlisted = (await loadServiceListings([...unlistedIds])).filter(
    (loaded) => !serviceRuntimeBlocker(loaded.record)
  );
  const allowed = await Promise.all(unlisted.map((loaded) => serviceAudienceAllows(loaded.record, userId)));
  return [...published, ...unlisted.filter((_, index) => allowed[index])];
}

/** The tool row an app sees in the catalogue. */
export function describeServiceTools(loaded: LoadedServiceListing) {
  return loaded.definition.tools.map((tool) => ({
    name: publicServiceToolName(loaded.connectorId, tool.id),
    service: {
      id: loaded.id,
      name: loaded.record.name,
      url: loaded.record.url,
      reviewed: loaded.record.status === "published",
    },
    title: tool.name,
    description: tool.description,
    risk: tool.risk,
    input_schema: tool.inputSchema,
    output_schema: tool.outputSchema,
    execution: tool.execution,
    pricing: loaded.definition.toolPricing
      .filter((row) => row.toolId === tool.id)
      .map((row) => ({
        plan: loaded.definition.plans.find((plan) => plan.id === row.planId)?.name ?? row.planId,
        access: row.access,
        cost: row.cost,
        allowance: row.allowance,
        rate_limit: row.rateLimit,
      })),
  }));
}

/**
 * A grant of exactly one tool, used to run a hosted call. The executor then
 * cannot route the call to any other service or tool.
 */
function singleToolEnablement(
  userId: string,
  listingId: string,
  toolId: string,
  real: ServiceEnablementRecord | null
): ServiceEnablementRecord {
  const now = new Date().toISOString();
  return {
    id: `${userId}__${listingId}`,
    user_id: userId,
    listing_id: listingId,
    status: "enabled",
    granted_tool_ids: [toolId],
    preferred: false,
    account_link: real?.account_link ?? { status: "not_linked", account_label: null, verified_at: null },
    created_at: real?.created_at ?? now,
    updated_at: now,
  };
}

export function createHostedCallDeps(): HostedCallDeps {
  const calls = adminDb.collection(COLLECTIONS.SERVICE_CALLS);
  const delegations = adminDb.collection(COLLECTIONS.SERVICE_DELEGATIONS);

  return {
    now: () => Date.now(),

    async resolveTool(userId, toolName) {
      const parsed = parsePublicServiceToolName(toolName);
      if (!parsed) return null;
      const visible = await listServicesVisibleTo(userId);
      const loaded = visible.find((candidate) => candidate.connectorId === parsed.connectorId);
      const tool = loaded?.definition.tools.find((candidate) => candidate.id === parsed.toolId);
      if (!loaded || !tool) return null;
      return { listingId: loaded.id, serviceName: loaded.record.name, tool, toolName };
    },

    async executorFor(userId, resolved) {
      const loaded = await loadServiceListing(resolved.listingId);
      if (!loaded || serviceRuntimeBlocker(loaded.record)) return null;
      if (!(await serviceAudienceAllows(loaded.record, userId))) return null;
      const secrets = decryptServiceSecrets(loaded.record);
      if (!secrets) return null;
      // The connector id is re-derived so a rename between resolving and running cannot mismatch.
      if (serviceConnectorId(loaded.id, loaded.record.name) !== loaded.connectorId) return null;

      const real = await getServiceEnablement(userId, loaded.id);
      const entry = {
        loaded,
        enablement: singleToolEnablement(userId, loaded.id, resolved.tool.id, real),
        secrets,
        userRef: serviceUserRef(secrets.userRefSalt, userId),
      };
      const executor = new ServiceExecutor(userId, [entry], createServiceExecutorDeps(userId), {
        approvalSource: "hosted",
      });
      return {
        needsApproval: (args, toolCallId) =>
          executor.needsApproval(loaded.id, resolved.tool.id, args, toolCallId),
        execute: (args, toolCallId) => executor.execute(loaded.id, resolved.tool.id, args, toolCallId),
      };
    },

    async loadCall(callId) {
      if (!/^[a-f0-9]{40}$/.test(callId)) return null;
      const snapshot = await calls.doc(callId).get();
      return snapshot.exists ? ({ id: snapshot.id, ...snapshot.data() } as ServiceCallRecord) : null;
    },

    async createCall(record) {
      const { id, ...stored } = record;
      try {
        await calls.doc(id).create(stored);
        return true;
      } catch (error) {
        if ((error as { code?: number }).code === 6) return false; // ALREADY_EXISTS
        throw error;
      }
    },

    async updateCall(callId, patch) {
      const { id: _id, ...rest } = patch;
      await calls.doc(callId).update(rest);
    },

    async loadDelegation(userId, callerId, listingId) {
      const snapshot = await delegations.doc(delegationDocId(userId, callerId, listingId)).get();
      return snapshot.exists ? ({ id: snapshot.id, ...snapshot.data() } as ServiceDelegationRecord) : null;
    },

    async saveDelegation(record) {
      const { id, ...stored } = record;
      await delegations.doc(id).set(stored);
    },

    loadInvocation: (userId, toolCallId) => loadServiceInvocation(userId, toolCallId),

    async approveInvocation(userId, toolCallId) {
      return Boolean(await approveHostedInvocation({ userId, toolCallId }));
    },
  };
}

/** The person's app permissions, newest first, for the settings page. */
export async function listServiceDelegations(userId: string) {
  const snapshot = await adminDb
    .collection(COLLECTIONS.SERVICE_DELEGATIONS)
    .where("user_id", "==", userId)
    .limit(100)
    .get();
  const records = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as ServiceDelegationRecord);
  const listings = await loadServiceListings(records.map((record) => record.listing_id));
  const names = new Map(listings.map((loaded) => [loaded.id, loaded.record.name]));
  return records
    .filter((record) => !record.revoked_at)
    .sort((left, right) => right.updated_at.localeCompare(left.updated_at))
    .map((record) => ({
      id: record.id,
      app: record.caller_name,
      service: names.get(record.listing_id) ?? "A service",
      tools: record.granted_tool_ids,
      since: record.created_at,
    }));
}

export async function revokeServiceDelegation(userId: string, delegationId: string): Promise<boolean> {
  const ref = adminDb.collection(COLLECTIONS.SERVICE_DELEGATIONS).doc(delegationId);
  return adminDb.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const data = snapshot.data() as Omit<ServiceDelegationRecord, "id"> | undefined;
    if (!data || data.user_id !== userId) return false;
    transaction.update(ref, { revoked_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    return true;
  });
}
