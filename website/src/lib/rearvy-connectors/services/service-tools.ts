import { randomUUID } from "crypto";
import { jsonSchema, tool, type ToolSet } from "ai";
import { writeAuditEvent } from "@/lib/audit/writer";
import {
  holdServicePayment,
  releaseServicePayment,
  settleServicePayment,
} from "@/lib/developer/api-credit-store";
import { createServerLogger } from "@/lib/server-logger";
import { buildConnectorToolDescription } from "../connector-tools";
import { connectorFailure } from "../webhook-executor";
import { serviceAudienceAllows } from "./service-audience";
import { resolveServiceTarget } from "./service-client";
import {
  ServiceExecutor,
  toolNameFor,
  type ServiceExecutorDeps,
  type ServiceRuntimeEntry,
} from "./service-executor";
import {
  consumeServiceCallLimits,
  readServiceCooldown,
  recordServiceCooldown,
} from "./service-limits";
import {
  SERVICE_STATUS_TOOL_NAME,
  serviceRuntimeBlocker,
  serviceUserRef,
} from "./service-runtime-state";
import {
  claimServiceInvocation,
  decryptServiceSecrets,
  listCallableServices,
  listUserServiceEnablements,
  loadServiceInvocation,
  loadServiceInvocationById,
  loadServiceListings,
  loadServiceStats,
  recordApprovalRequest,
  recordServiceHealth,
  recordServiceOutcome,
  storeServiceReceipt,
  updateServiceInvocation,
} from "./service-store";

/**
 * Exposes the services a user enabled as chat tools, in the connector `ext_`
 * namespace so they get the branded card and stay out of the public API.
 */

const log = createServerLogger("ServiceTools");

type AiJsonSchemaInput = Parameters<typeof jsonSchema>[0];

export function createServiceExecutorDeps(userId: string): ServiceExecutorDeps {
  return {
    now: () => Date.now(),
    resolveTarget: resolveServiceTarget,
    loadInvocation: loadServiceInvocation,
    loadInvocationById: loadServiceInvocationById,
    recordApprovalRequest,
    claimInvocation: claimServiceInvocation,
    updateInvocation: updateServiceInvocation,
    storeReceipt: storeServiceReceipt,
    recordOutcome: recordServiceOutcome,
    recordHealth: recordServiceHealth,
    consumeLimits: consumeServiceCallLimits,
    readCooldown: readServiceCooldown,
    recordCooldown: recordServiceCooldown,
    audit: async (event) => {
      await writeAuditEvent({ userId, category: "connector", ...event });
    },
    payments: {
      hold: (input) => holdServicePayment({ userId, ...input }),
      async settle(input) {
        await settleServicePayment({ userId, ...input });
      },
      async release(input) {
        await releaseServicePayment({ userId, ...input });
      },
    },
  };
}

/** The user's enabled services that Rearvy may call right now. */
export async function loadServiceRuntimeEntries(userId: string): Promise<ServiceRuntimeEntry[]> {
  const enablements = (await listUserServiceEnablements(userId)).filter(
    (enablement) => enablement.status === "enabled" && enablement.granted_tool_ids.length > 0
  );
  if (enablements.length === 0) return [];

  const loadedListings = await loadServiceListings(enablements.map((enablement) => enablement.listing_id));
  // An unlisted service stays usable only while the person is in its audience,
  // e.g. until they disconnect its app in Rearvy.
  const allowed = await Promise.all(
    loadedListings.map((loaded) => serviceAudienceAllows(loaded.record, userId))
  );
  const listings = loadedListings.filter((_, index) => allowed[index]);
  return listings.flatMap((loaded) => {
    const blocker = serviceRuntimeBlocker(loaded.record);
    if (blocker) return [];
    const enablement = enablements.find((candidate) => candidate.listing_id === loaded.id);
    const secrets = decryptServiceSecrets(loaded.record);
    if (!enablement || !secrets) {
      if (enablement) log.warn(`Service '${loaded.id}' credentials could not be decrypted.`);
      return [];
    }
    return [{ loaded, enablement, secrets, userRef: serviceUserRef(secrets.userRefSalt, userId) }];
  });
}

/**
 * One executor per request, shared by the tools and the routing note so the
 * reasons shown after a call match the decision the model was given.
 *
 * `routing` loads what only routing needs — the published catalogue for
 * suggestions and the reliability counters — so a turn that implies no
 * service capability costs one small enablement lookup and nothing more.
 */
export async function createServiceExecutor(
  userId: string,
  options: { taskText?: string | null; routing?: boolean } = {}
): Promise<ServiceExecutor | null> {
  const entries = await loadServiceRuntimeEntries(userId);
  const enabledIds = new Set(entries.map((entry) => entry.loaded.id));
  const catalog = options.routing
    ? (await listCallableServices())
        .filter((loaded) => !enabledIds.has(loaded.id))
        .map((loaded) => ({ loaded }))
    : [];
  if (entries.length === 0 && catalog.length === 0) return null;

  const stats = options.routing
    ? await loadServiceStats([
        ...entries.map((entry) => entry.loaded.id),
        ...catalog.map(({ loaded }) => loaded.id),
      ])
    : new Map();
  return new ServiceExecutor(userId, entries, createServiceExecutorDeps(userId), {
    taskText: options.taskText ?? null,
    stats,
    catalog,
  });
}

function toolCallIdOf(options: { toolCallId?: string } | undefined) {
  // The AI SDK always supplies one. A direct caller that does not gets a fresh
  // id, so unrelated calls can never collapse onto one invocation record.
  return typeof options?.toolCallId === "string" && options.toolCallId ? options.toolCallId : randomUUID();
}

export function buildServiceToolSet(executor: ServiceExecutor): ToolSet {
  const tools: ToolSet = {};

  for (const { entry, tool: serviceTool } of executor.listTools()) {
    const name = toolNameFor(entry, serviceTool);
    const listingId = entry.loaded.id;
    const pricing = executor.pricingSummary(entry, serviceTool);

    tools[name] = tool({
      description:
        `${buildConnectorToolDescription(
          { displayName: entry.loaded.record.name },
          { description: serviceTool.description, businessCapabilities: serviceTool.capabilities }
        )}` +
        (pricing ? ` Pricing by plan — ${pricing}.` : "") +
        " Rearvy checks the user's live access and cost before it runs; charged runs need the user's approval.",
      inputSchema: jsonSchema(serviceTool.inputSchema as AiJsonSchemaInput),
      needsApproval: async (input, options) => {
        try {
          return await executor.needsApproval(listingId, serviceTool.id, input, options.toolCallId);
        } catch (error) {
          // Asking the user is always safe; the call still cannot charge
          // without a verified quote on record.
          log.error(`Approval check failed for service tool ${name}:`, error);
          return true;
        }
      },
      execute: async (input, options) => {
        try {
          return await executor.execute(listingId, serviceTool.id, input, toolCallIdOf(options));
        } catch (error) {
          log.error(`Service tool ${name} failed:`, error);
          return {
            ...(connectorFailure(
              `${entry.loaded.record.name} could not be reached through Rearvy right now.`
            ) as unknown as Record<string, unknown>),
          };
        }
      },
    });
  }

  if (executor.hasEntries()) {
    tools[SERVICE_STATUS_TOOL_NAME] = tool({
      description:
        "Check a background job or an unconfirmed request on a connected service, using the reference from its earlier result. Use it before retrying or trying another service for the same request.",
      inputSchema: jsonSchema({
        type: "object",
        properties: {
          reference: {
            type: "string",
            pattern: "^[a-f0-9]{64}$",
            description: "The reference returned with the earlier result.",
          },
        },
        required: ["reference"],
        additionalProperties: false,
      }),
      execute: async (input) => {
        const reference =
          input && typeof input === "object" && typeof (input as { reference?: unknown }).reference === "string"
            ? (input as { reference: string }).reference
            : "";
        try {
          return await executor.checkStatus(reference);
        } catch (error) {
          log.error("Service status check failed:", error);
          return connectorFailure("Rearvy could not check that request right now.");
        }
      },
    });
  }

  return tools;
}

/** Service tools for a user, from a shared executor when the caller has one. */
export async function getServiceTools(
  userId: string,
  options: { executor?: ServiceExecutor | null } = {}
): Promise<ToolSet> {
  try {
    const executor = options.executor ?? (await createServiceExecutor(userId));
    return executor ? buildServiceToolSet(executor) : {};
  } catch (error) {
    // One broken service must never take down the rest of the registry.
    log.error("Unable to build service tools:", error);
    return {};
  }
}
