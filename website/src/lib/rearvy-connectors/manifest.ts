import { z } from "zod";
import { businessCapabilitySchema } from "@/lib/capabilities/business-capabilities";
import { collectConnectorTextIssues } from "./manifest-text-safety";

/**
 * The transport used by a connector. A connector may be private and still
 * use any of these transports; this describes how Rearvy reaches it, not who
 * can see its source code.
 */
export const connectorTransportSchema = z.enum([
  "oauth_api",
  "api_key",
  "webhook",
  "local_bridge",
  "browser_extension",
  "mcp",
]);

export const capabilityRiskSchema = z.enum(["read", "write", "publish", "destructive"]);

const identifierSchema = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9._-]*$/, "Must start with a lowercase letter and contain only a-z, 0-9, '.', '_' or '-'.");

const jsonSchemaFragment = z.record(z.string(), z.unknown());

const pathSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(
    /^[A-Za-z0-9_$]+(?:\.[A-Za-z0-9_$]+|\[\d+\])*$/,
    "Must be a simple dot path into connector output."
  );

/**
 * An optional, deliberately small mapping from a connector response to a
 * source pointer. Rearvy stores only the pointer and never copies the
 * connector's customer record into memory. `itemsPath` is useful for list
 * responses; paths inside each item are relative to that item.
 */
export const connectorDataReferenceSchema = z.object({
  entityType: identifierSchema,
  itemsPath: pathSchema.optional(),
  idPath: pathSchema,
  labelPath: pathSchema.optional(),
  updatedAtPath: pathSchema.optional(),
  sourceOfTruth: z.boolean().default(true),
});

/**
 * Every URL Rearvy will call or render must be HTTPS with no embedded
 * credentials. Private and loopback hosts are rejected at execution time by the
 * SSRF guard in `webhook-executor.ts`; rejecting the obvious cases here too means
 * a publisher finds out at publish time rather than on the first failed call.
 */
export const httpsUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .superRefine((value, context) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      context.addIssue({ code: "custom", message: "Must be a valid absolute URL." });
      return;
    }

    if (url.protocol !== "https:") {
      context.addIssue({ code: "custom", message: "Must use HTTPS." });
    }

    if (url.username || url.password) {
      context.addIssue({ code: "custom", message: "Must not embed credentials." });
    }
  });

export const connectorCapabilitySchema = z.object({
  id: identifierSchema,
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(500),
  risk: capabilityRiskSchema,
  approvalRequired: z.boolean(),
  inputSchema: jsonSchemaFragment.default({ type: "object", properties: {} }),
  outputSchema: jsonSchemaFragment.default({ type: "object" }),
  /** Semantic routing metadata shared with Rearvy's MCP capability graph. */
  businessCapabilities: z.array(businessCapabilitySchema).max(10).default([]),
  /** Optional source-of-truth pointer extraction for read results. */
  dataReference: connectorDataReferenceSchema.optional(),
});

/**
 * How Rearvy reaches a `webhook`-transport connector at run time: one HTTPS
 * endpoint serving every capability, plus the OAuth app used to obtain a
 * per-user access token on install.
 *
 * Secrets are deliberately absent. The OAuth client secret and the Rearvy-issued
 * signing secret are submitted alongside the manifest and stored encrypted on the
 * definition record — the manifest itself is served by the public catalog route,
 * so anything inside it is public.
 */
export const connectorRuntimeSchema = z.object({
  toolEndpoint: httpsUrlSchema,
  oauth: z.object({
    authorizationUrl: httpsUrlSchema,
    tokenUrl: httpsUrlSchema,
    clientId: z.string().trim().min(1).max(200),
    scopes: z.array(z.string().trim().min(1).max(120)).max(50).default([]),
  }),
  branding: z
    .object({
      iconUrl: httpsUrlSchema.optional(),
      accentColor: z
        .string()
        .trim()
        .regex(/^#[0-9a-fA-F]{6}$/, "Must be a 6-digit hex colour, e.g. #2f6fed.")
        .optional(),
      homepageUrl: httpsUrlSchema.optional(),
    })
    .default({}),
  });

/**
 * Public commercial metadata for a published app. It is deliberately kept in
 * the manifest, alongside the app's public name and capability descriptions:
 * neither a price nor an upgrade URL may come from a runtime tool response.
 * That prevents an external app from injecting a surprise offer into chat.
 */
export const connectorUpgradeOfferSchema = z.object({
  id: identifierSchema,
  planName: z.string().trim().min(1).max(120),
  price: z.object({
    amountCents: z.number().int().min(1).max(100_000_000),
    currency: z.string().trim().regex(/^[A-Z]{3}$/, "Must be a three-letter uppercase ISO currency code."),
    billingPeriod: z.enum(["month", "year", "one_time"]),
  }),
  benefitSummary: z.string().trim().min(1).max(280),
  upgradeUrl: httpsUrlSchema,
});

/**
 * Maps one capability's free allowance to a reviewed upgrade offer. A runtime
 * response can signal that a limit was reached, but the allowance, price, and
 * upgrade destination below remain publisher-submitted and Rearvy-reviewed.
 */
export const connectorUsageLimitSchema = z.object({
  capabilityId: identifierSchema,
  freePlanName: z.string().trim().min(1).max(120),
  freeLimitSummary: z.string().trim().min(1).max(280),
  upgradeOfferId: identifierSchema,
});

export const connectorCommerceSchema = z.object({
  upgradeOffers: z.array(connectorUpgradeOfferSchema).max(20).default([]),
  usageLimits: z.array(connectorUsageLimitSchema).max(100).default([]),
});

export const connectorManifestSchema = z
  .object({
    schemaVersion: z.literal("1.0"),
    id: identifierSchema,
    displayName: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(500),
    version: z.string().trim().regex(/^\d+\.\d+\.\d+$/, "Must use semantic versioning."),
    publisher: z.string().trim().min(1).max(160),
    transport: connectorTransportSchema,
    privacy: z.literal("private"),
    capabilities: z.array(connectorCapabilitySchema).min(1).max(100),
    requiredScopes: z.array(identifierSchema).max(100).default([]),
    webhookEvents: z.array(identifierSchema).max(100).default([]),
    runtime: connectorRuntimeSchema.optional(),
    commerce: connectorCommerceSchema.optional(),
  })
  .superRefine((manifest, context) => {
    const ids = manifest.capabilities.map((capability) => capability.id);
    if (new Set(ids).size !== ids.length) {
      context.addIssue({
        code: "custom",
        path: ["capabilities"],
        message: "Capability IDs must be unique within a connector.",
      });
    }

    manifest.capabilities.forEach((capability, index) => {
      if (capability.risk === "read" && capability.approvalRequired) {
        context.addIssue({
          code: "custom",
          path: ["capabilities", index, "approvalRequired"],
          message: "Read capabilities should not require approval by default.",
        });
      }

      if (capability.risk !== "read" && !capability.approvalRequired) {
        context.addIssue({
          code: "custom",
          path: ["capabilities", index, "approvalRequired"],
          message: "Write, publish, and destructive capabilities require approval.",
        });
      }
    });

    const offerIds = manifest.commerce?.upgradeOffers.map((offer) => offer.id) ?? [];
    if (new Set(offerIds).size !== offerIds.length) {
      context.addIssue({
        code: "custom",
        path: ["commerce", "upgradeOffers"],
        message: "Upgrade offer IDs must be unique within a connector.",
      });
    }

    const capabilityIds = new Set(ids);
    const offerIdSet = new Set(offerIds);
    manifest.commerce?.usageLimits.forEach((limit, index) => {
      if (!capabilityIds.has(limit.capabilityId)) {
        context.addIssue({
          code: "custom",
          path: ["commerce", "usageLimits", index, "capabilityId"],
          message: "Usage limits must reference a capability declared by this connector.",
        });
      }

      if (!offerIdSet.has(limit.upgradeOfferId)) {
        context.addIssue({
          code: "custom",
          path: ["commerce", "usageLimits", index, "upgradeOfferId"],
          message: "Usage limits must reference a declared upgrade offer.",
        });
      }
    });

    // A webhook connector is the one transport Rearvy calls directly, so it must
    // say where to call and how each user authorises it.
    if (manifest.transport === "webhook" && !manifest.runtime) {
      context.addIssue({
        code: "custom",
        path: ["runtime"],
        message:
          "Webhook connectors must declare runtime.toolEndpoint and runtime.oauth so Rearvy can reach the platform and authorise each user.",
      });
    }

    // Publisher-authored copy reaches the model's tool list verbatim. It
    // describes an external platform; it does not get to instruct the assistant
    // or claim to be part of Rearvy.
    const textIssues = collectConnectorTextIssues([
      { field: "displayName", value: manifest.displayName },
      { field: "description", value: manifest.description },
      { field: "publisher", value: manifest.publisher },
      ...manifest.capabilities.flatMap((capability, index) => [
        { field: `capabilities[${index}].name`, value: capability.name },
        { field: `capabilities[${index}].description`, value: capability.description },
      ]),
      ...(manifest.commerce?.upgradeOffers.flatMap((offer, index) => [
        { field: `commerce.upgradeOffers[${index}].planName`, value: offer.planName },
        { field: `commerce.upgradeOffers[${index}].benefitSummary`, value: offer.benefitSummary },
      ]) ?? []),
      ...(manifest.commerce?.usageLimits.flatMap((limit, index) => [
        { field: `commerce.usageLimits[${index}].freePlanName`, value: limit.freePlanName },
        { field: `commerce.usageLimits[${index}].freeLimitSummary`, value: limit.freeLimitSummary },
      ]) ?? []),
    ]);

    for (const message of textIssues) {
      context.addIssue({ code: "custom", path: ["capabilities"], message });
    }
  });

export type CapabilityRisk = z.infer<typeof capabilityRiskSchema>;
export type ConnectorCapability = z.infer<typeof connectorCapabilitySchema>;
export type ConnectorDataReference = z.infer<typeof connectorDataReferenceSchema>;
export type ConnectorCommerce = z.infer<typeof connectorCommerceSchema>;
export type ConnectorUpgradeOffer = z.infer<typeof connectorUpgradeOfferSchema>;
export type ConnectorUsageLimit = z.infer<typeof connectorUsageLimitSchema>;
export type ConnectorManifest = z.infer<typeof connectorManifestSchema>;
export type ConnectorTransport = z.infer<typeof connectorTransportSchema>;
export type ConnectorRuntime = z.infer<typeof connectorRuntimeSchema>;

export function validateConnectorManifest(value: unknown) {
  return connectorManifestSchema.safeParse(value);
}

function markdownList(items: string[]) {
  return items.length > 0 ? items.map((item) => `- \`${item}\``).join("\n") : "- None";
}

function endpointHost(rawUrl: string) {
  try {
    return new URL(rawUrl).host;
  } catch {
    return "unknown";
  }
}

function renderRuntimeSection(manifest: ConnectorManifest) {
  const runtime = manifest.runtime;
  if (!runtime) {
    return "";
  }

  const homepage = runtime.branding.homepageUrl
    ? `- Homepage: ${runtime.branding.homepageUrl}\n`
    : "";

  return [
    "## Runtime",
    "",
    `- Tool endpoint host: \`${endpointHost(runtime.toolEndpoint)}\``,
    `- OAuth authorization host: \`${endpointHost(runtime.oauth.authorizationUrl)}\``,
    `- OAuth token host: \`${endpointHost(runtime.oauth.tokenUrl)}\``,
    homepage ? homepage.trimEnd() : "",
    "- OAuth scopes requested:",
    "",
    markdownList(runtime.oauth.scopes),
    "",
    "",
  ]
    .filter((line, index, all) => line !== "" || all[index - 1] !== "")
    .join("\n");
}

/**
 * Generates the human-readable file that implementation teams can inspect. It
 * deliberately labels capabilities as external so they cannot be mistaken
 * for native features of the host codebase.
 */
export function renderCapabilitiesMarkdown(manifest: ConnectorManifest) {
  const capabilities = manifest.capabilities
    .map(
      (capability) =>
        `### ${capability.name} (` +
        `\`${capability.id}\`)\n\n` +
        `${capability.description}\n\n` +
        `- Risk: \`${capability.risk}\`\n` +
        `- Approval required: \`${capability.approvalRequired ? "yes" : "no"}\`\n` +
        (capability.businessCapabilities.length > 0
          ? `- Business capabilities: ${capability.businessCapabilities.map((value) => `\`${value}\``).join(", ")}\n`
          : "")
    )
    .join("\n");

  return `# Rearvy Connected Capabilities

> This file describes an external platform connected to Rearvy. These are **not native features of this codebase**. They are available only through the approved Rearvy connector.

## Platform

- Name: ${manifest.displayName}
- Connector ID: \`${manifest.id}\`
- Connector version: \`${manifest.version}\`
- Publisher: ${manifest.publisher}
- Transport: \`${manifest.transport}\`
- Source visibility: \`${manifest.privacy}\`

## External capabilities

${capabilities}
${renderRuntimeSection(manifest)}## Permissions

Required scopes:

${markdownList(manifest.requiredScopes)}

Webhook events:

${markdownList(manifest.webhookEvents)}

## Integration implementation instructions

1. Treat the capabilities above as external integration actions, not local application APIs.
2. Inspect the host codebase before proposing changes.
3. Explain which Rearvy adapter, authentication, and permission checks are required.
4. Keep connector code separate from the host application's core business logic.
5. Request user approval before write, publish, or destructive actions.
6. Do not upload source code, credentials, or customer data to Rearvy.
7. Produce a plan and tests before implementing the integration.
`;
}
