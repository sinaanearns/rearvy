import { BUSINESS_CAPABILITY_VALUES } from "@/lib/capabilities/business-capabilities";
import {
  SERVICE_CONTRACT_VERSION,
  SERVICE_RESOLUTIONS,
  SERVICE_SETUP_FORMAT,
  SERVICE_SETUP_VERSION,
} from "./setup-package";

/**
 * The one prompt every business copies from its dashboard and gives to its own
 * coding AI. It is identical for every business and carries no secret: the
 * coding AI generates the dedicated credentials inside the business's own
 * infrastructure and returns them once, in the package, for the owner to paste
 * into Rearvy.
 *
 * The contract below is the other half of `lib/rearvy-connectors/services`.
 * Change them together; `setup-prompt.test.ts` fails if the example package
 * stops validating against the importer's schema.
 */

/** Placeholders the example uses; the importer refuses them as secrets. */
export const EXAMPLE_API_KEY_PLACEHOLDER = "<dedicated API key you generated for Rearvy>";
export const EXAMPLE_SIGNING_SECRET_PLACEHOLDER = "<signing secret you generated, at least 32 random bytes>";

export const SERVICE_SETUP_EXAMPLE_PACKAGE = {
  format: SERVICE_SETUP_FORMAT,
  version: SERVICE_SETUP_VERSION,
  generatedAt: "2026-01-01T12:00:00Z",
  listing: {
    name: "Acme Docs",
    kind: "app",
    url: "https://acme.example",
    category: "Documents",
    description: "Summarises business documents such as PDFs and Word files into clear key points.",
  },
  branding: {
    logoUrl: "https://acme.example/brand/logo-512.png",
    accentColor: "#2f6fed",
  },
  connection: {
    endpointUrl: "https://api.acme.example/rearvy",
    authHeader: "Authorization",
    authScheme: "Bearer",
  },
  credentials: {
    apiKey: EXAMPLE_API_KEY_PLACEHOLDER,
    signingSecret: EXAMPLE_SIGNING_SECRET_PLACEHOLDER,
  },
  deployment: {
    status: "deployed",
    environment: "production",
    testedAt: "2026-01-01T11:55:00Z",
    testSummary: "48 tests passed, including a signed end-to-end call against production.",
  },
  tools: [
    {
      id: "summarize",
      name: "Summarize document",
      description: "Summarises a PDF or Word document into key points.",
      risk: "read",
      capabilities: ["documents"],
      inputSchema: {
        type: "object",
        properties: {
          documentUrl: { type: "string", format: "uri", description: "HTTPS URL of the document." },
          length: { type: "string", enum: ["short", "detailed"] },
        },
        required: ["documentUrl"],
        additionalProperties: false,
      },
      outputSchema: {
        type: "object",
        properties: { summary: { type: "string" }, pages: { type: "integer" } },
      },
      inputFormats: [
        "application/pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ],
      outputFormats: ["text/markdown"],
      execution: { mode: "sync", typicalSeconds: 8 },
      upstreamProviderIds: ["model-host"],
    },
  ],
  plans: [
    {
      id: "free",
      name: "Free",
      type: "free",
      price: { status: "free" },
      upgradeUrl: null,
      credits: null,
    },
    {
      id: "pro",
      name: "Pro",
      type: "paid",
      price: { status: "known", amount: 12, currency: "USD", period: "month" },
      upgradeUrl: "https://acme.example/pricing",
      credits: { unit: "credits", included: 500, reset: "month" },
    },
  ],
  toolPricing: [
    {
      toolId: "summarize",
      planId: "free",
      access: "free",
      cost: { type: "none" },
      allowance: { amount: 10, unit: "summaries", reset: "day" },
      rateLimit: { perMinute: 4, perDay: 10 },
      features: { included: ["Documents up to 50 pages"], paid: [] },
      restrictions: [{ kind: "max_pages", value: 50 }],
    },
    {
      toolId: "summarize",
      planId: "pro",
      access: "credits",
      cost: { type: "per_unit", unit: "10 pages", credits: 1 },
      allowance: null,
      rateLimit: { perMinute: 30, perDay: null },
      features: { included: ["Documents up to 500 pages", "Detailed summaries"], paid: [] },
      restrictions: [{ kind: "max_pages", value: 500 }],
    },
  ],
  sharedLimits: { perMinute: 40, perDay: null },
  upstreamProviders: [
    {
      id: "model-host",
      name: "Example model host",
      access: "paid",
      productionUse: "allowed",
      limits: { perMinute: 60, perDay: null, notes: "Account-wide limit on the production key." },
      termsUrl: "https://model-host.example/terms",
    },
  ],
  commercialSources: [
    { kind: "code", reference: "src/billing/plans.ts (FREE_DAILY_SUMMARIES, PRO_PRICE_USD)" },
    { kind: "owner", reference: "Pro credit cost per 10 pages confirmed by the owner" },
  ],
  openQuestions: [],
} as const;

export interface ServiceSetupPromptOptions {
  /** Where the owner pastes the result, e.g. https://rearvy.com/business/dashboard. */
  dashboardUrl?: string;
}

export function buildServiceSetupPrompt(options: ServiceSetupPromptOptions = {}): string {
  const pasteLocation = options.dashboardUrl
    ? `"Paste setup result" on the listing form at ${options.dashboardUrl}`
    : '"Paste setup result" on the listing form in the Rearvy business dashboard';
  const exampleJson = JSON.stringify(SERVICE_SETUP_EXAMPLE_PACKAGE, null, 2);

  return `# Prepare this service for Rearvy (setup package ${SERVICE_SETUP_FORMAT} ${SERVICE_SETUP_VERSION})

You are a coding assistant working inside the codebase of a business's service. The owner wants Rearvy — an AI workspace that calls external services on its users' behalf — to use this service's tools. Prepare the codebase, test it, and finish by returning ONE JSON setup package.

Work through the steps in order. Do not invent anything you cannot find in the code or confirm with the owner.

## 1. Inspect before changing anything

- Map what the service already does: the features Rearvy could call as tools, the existing routes or handlers behind them, the authentication, and the account model. Reuse existing logic; do not rewrite it.
- Find the commercial rules in code and configuration: plans, prices and currencies, billing periods, credit systems and what each action costs, free allowances and when they reset, rate limits, feature gates (watermarks, duration or resolution caps, page or file-size limits, supported formats, which models each plan may use), and the pages where users upgrade or buy credits. Record where each rule came from (file path, config key, or "owner").
- Find the upstream providers the tools depend on (model APIs, media processors, data vendors). Read their actual current rate limits and terms of use. Some free tiers are not for production: NVIDIA, for example, states that free NIM API access through its Developer Program is for prototyping, research, development, and testing only, and production use needs an NVIDIA AI Enterprise license. Record the real limits and whether your current access may serve real end users.
- Check the terms of the platform that hosts the endpoint and the database too (for example a hobby or free hosting plan that is limited to personal, non-commercial use, or a database free quota shared by the whole project). Record them as upstream providers, and add an open question when the plan or quota cannot serve real users.
- Check whether a Rearvy endpoint already exists. If it does, test it against the contract below and change only what differs; do not rewrite it.

## 2. Ask the owner about every missing business decision

Stop and ask the owner — do not guess — when anything is missing: a price, a currency, what a plan includes, what a tool costs in credits or money, an allowance or its reset period, an upgrade page, or whether something is free.

- Never invent a price. Never call something free because you could not find its price.
- If the owner does not answer, write "unknown" (access "unknown" with cost {"type": "unknown"}, or a plan price {"status": "unknown"}) and add an entry to openQuestions. Rearvy imports that as a draft and will not publish it until the owner decides.

## 3. Implement one Rearvy endpoint

Add a single HTTPS endpoint (for example POST /rearvy) that implements the contract below by calling the service's existing logic. Keep the Rearvy code isolated (for example src/integrations/rearvy/).

### Authenticate every request

1. Create a dedicated API key used only by Rearvy — not a user's key and not an admin key. Store only its hash, defined exactly as the lowercase hex SHA-256 of the key's UTF-8 string (no salt, no trailing newline); hash the presented key the same way and compare the two hex strings in constant time, and answer 401 when it is missing or wrong. Rearvy sends it in the header you declare as connection.authHeader, prefixed by connection.authScheme (for example \`Authorization: Bearer <key>\`). Generate a new key; a stored hash cannot be turned back into the key, so an old key you no longer hold is of no use.
2. Generate a signing secret of at least 32 random bytes (hex or base64url). Keep it in the service's secret store or environment — never in the repository. On every request:
   - Read \`X-Rearvy-Timestamp\` (Unix seconds). Reject it with 401 if it is more than 300 seconds away from your clock.
   - Use the signing secret as its literal UTF-8 string as the HMAC key; do not hex- or base64-decode it. Compute \`"sha256=" + hex(HMAC-SHA256(signingSecret, timestamp + "." + rawBody))\` over the raw request body bytes, before parsing JSON, and compare it with \`X-Rearvy-Signature\` in constant time. Reject a mismatch with 401.
3. Rearvy also sends \`Content-Type: application/json\`, \`Idempotency-Key\`, and \`User-Agent: Rearvy-Connector/1.0\`. It does not follow redirects, stops reading responses larger than 256 KB, and gives each call 30 seconds.

### Request body

\`\`\`json
{
  "contract": "${SERVICE_CONTRACT_VERSION}",
  "operation": "health | preflight | invoke | status | link_start | link_status",
  "service_id": "<Rearvy's id for this service>",
  "request_id": "<uuid, unique for every HTTP request>"
}
\`\`\`

Extra fields by operation:

- preflight: \`tool_id\`, \`arguments\` (may be {} or partial), \`rearvy_user_ref\`.
- invoke: \`tool_id\`, \`arguments\` (valid against the tool's inputSchema), \`rearvy_user_ref\`, \`invocation_id\` (also sent as the Idempotency-Key header), and — when the call is chargeable — \`quote_id\` and \`max_cost\`.
- status: \`rearvy_user_ref\`, \`target_invocation_id\` (the invocation_id of an earlier invoke), and \`job_id\` when you returned one.
- link_start: \`rearvy_user_ref\`, \`return_url\`.
- link_status: \`rearvy_user_ref\`.

\`rearvy_user_ref\` is an opaque, stable reference to one Rearvy account (64 hex characters). It is different for every service and cannot be reversed. Associate plans, credits, allowances, and usage with it. Rearvy never shares the user's email or password.

### Responses (JSON; HTTP 200 unless stated)

**health** — \`{"ok": true, "contract": "${SERVICE_CONTRACT_VERSION}", "tools": ["<every tool id you declare>"]}\`. Rearvy's connection check calls it and also confirms that a wrong signature and a wrong API key are both refused with 401.

**preflight** — the user's current access and the cost of this call. It must not charge anything or change state.

\`\`\`json
{
  "available": true,
  "unavailable_reason": null,
  "plan": {"id": "<a plan id you declare>", "name": "Free"},
  "access": "free | included | paid | credits | rearvy_credits",
  "allowance": {"remaining": 7, "limit": 10, "unit": "summaries", "resets_at": "2026-01-02T00:00:00Z"},
  "credits": {"balance": 40, "unit": "credits"},
  "estimate": null,
  "quote": null,
  "estimated_wait_seconds": 5,
  "retry_after_seconds": null
}
\`\`\`

- \`unavailable_reason\` when \`available\` is false: plan_restricted, allowance_exhausted, credits_exhausted, rate_limited, input_not_supported, or maintenance. Include \`allowance.resets_at\` or \`retry_after_seconds\` whenever you know when access returns.
- \`estimate\` is null only when the call costs nothing (free, or included in the plan). Otherwise it is \`{"credits": 12}\` or \`{"amount": 1.5, "currency": "USD"}\`.
- Whenever \`estimate\` is not null you must return a \`quote\`: \`{"id": "...", "expires_at": "<at most 30 minutes ahead>", "max_cost": {"credits": 15}}\`. max_cost is at least the estimate, and you must never charge more than it for that quote.
- \`access\` and the cost must match what you declare in toolPricing for the user's plan. Rearvy checks this.

**invoke** — run the tool.

- Success: \`{"status": "succeeded", "output": {...}, "receipt": {...}}\`, where output follows the tool's outputSchema.
- Long-running tools (declared with execution.mode "job"): answer HTTP 202 \`{"status": "pending", "job": {"id": "...", "poll_after_seconds": 10}, "receipt": {...}}\` quickly and let status report the result.
- Receipt: \`{"invocation_id": "<the same id>", "access": "free | included | paid | credits | rearvy_credits", "charged": null, "balance_after": {"credits": 28, "allowance_remaining": 6}, "charged_at": "<ISO 8601>"}\`. \`charged\` is null when nothing was charged, otherwise \`{"credits": n}\` or \`{"amount": n, "currency": "USD"}\`.
- Charge exactly once. Check and deduct credits or allowance atomically — one database transaction or conditional update that also records the invocation_id. If the same invocation_id arrives again, do not run or charge again: return the original result (or current job state) and the original receipt.
- Record an invocation_id at the moment you start executing, before doing the work. If you refuse a call, nothing is recorded or charged, and Rearvy may send the same invocation_id again later.
- If quote_id and max_cost are present, charge at most max_cost. If the quote expired or the cost would exceed max_cost, refuse with 409 without running. A chargeable call that arrives without a valid quote_id is refused with 409 quote_required.

**status** — \`{"status": "pending | succeeded | failed | not_found", "job": {...} | null, "output": {...} | null, "receipt": {...} | null, "error": {"code": "...", "message": "..."} | null}\`. Answer \`pending\` while the invocation is still running. \`not_found\` means you never started it — and it is final: remember that invocation_id, and if an invoke with it arrives afterwards, refuse it with 409 invocation_abandoned without running it. Rearvy asks status whenever it could not tell whether an invoke ran, and it will not try another service until you answer.

**link_start** — \`{"link_url": "https://<your domain>/...", "expires_at": "<ISO 8601>"}\`. For users who already have an account with you: the user opens link_url, signs in to your site, and confirms. You then bind rearvy_user_ref to that account and redirect to return_url. Make the link single-use and expire it within 15 minutes.

**link_status** — \`{"linked": true, "account_label": "jane@acme.example"}\`. Rearvy trusts only this server-to-server answer. A redirect back to Rearvy never links an account or grants paid access by itself.

### Errors

Answer non-2xx statuses with \`{"error": {"code": "...", "message": "...", "retry_after_seconds": 30, "resets_at": "<ISO 8601>", "scope": "user | service"}}\` and keep the causes distinct:

- 401 unauthorized — bad API key, signature, or timestamp.
- 402 payment_required — the user's plan does not include the tool, or credits are insufficient.
- 404 unknown_tool.
- 409 quote_required, quote_expired, quote_exceeded, or invocation_abandoned.
- 422 invalid_arguments.
- 429 rate_limited — include a Retry-After header and say whether the limit is the user's or the whole service's (scope).
- 503 unavailable — a temporary outage; include Retry-After when you know it.

For refusals (401, 402, 404, 409, 422, 429, 503) you must not have executed or charged anything. Any other 5xx tells Rearvy the outcome is unknown, so it will call status before doing anything else.

### Payments and credits stay yours

Users upgrade and buy credits on your own site (a plan's upgradeUrl). Rearvy never charges users for your service and never converts your credits into Rearvy credits. After a purchase, reflect the new plan or balance in preflight — that is the only way Rearvy learns about it.

### Limits

Declare the per-user limits of each plan (toolPricing[].rateLimit) and the limit of the dedicated Rearvy key, which all Rearvy users share (sharedLimits). Rearvy enforces both across all of its servers, but you must still enforce your own limits and answer 429 with Retry-After.

## 4. Test it

- Unit tests: signature verification (valid, wrong secret, stale timestamp, tampered body), the API key check, every operation's response shape, atomic deduction with a repeated invocation_id (no second charge, same receipt), quote expiry and max_cost, a late invoke after status answered not_found, the 401/402/409/429/503 mapping, and job status.
- One end-to-end test that signs a request exactly as described above and calls the running endpoint.
- Run them and report the result honestly in deployment.testSummary.

## 5. Deploy

Deploy to production if you can. Set deployment.status to "deployed" only when the endpoint is live over HTTPS at connection.endpointUrl; otherwise use "staging" or "not_deployed". Rearvy runs its own connection check and will not publish the service until that check passes.

Before you return the package, install the key's hash and the signing secret in the deployed environment's secret store, redeploy so they take effect, and make one signed \`health\` call to the live endpoint with the new key. Expect 200; also confirm that a wrong key and a wrong signature each get 401. A package whose credentials are not installed in production fails Rearvy's connection check with 401, so do not mark the service "deployed" until this passes. If the hosting login lacks access to set the variables, say so, give the owner the exact variable names to set, and use "not_deployed".

## 6. Return the setup package

Reply with exactly one \`\`\`json code block containing the package. It holds the API key and the signing secret: the owner pastes it only into ${pasteLocation}. Do not commit it, log it, or send it anywhere else. If your session is shared, recorded, or synced, write the package to a git-ignored local file instead, name that file in your reply, and do not print the credentials in chat; otherwise return the code block.

Field rules:

- \`listing\`: name, kind (app, webapp, website, tool, or service), public https url, category, and a description of 20–1,200 characters.
- \`branding.logoUrl\`: an https URL of the service's real logo image (square PNG or SVG). \`accentColor\` is optional (#rrggbb).
- \`connection\`: the https endpoint, the header that carries the API key, and its scheme (null for a bare key). \`credentials\`: the dedicated apiKey and the signingSecret you generated.
- \`tools[]\`: \`id\` (lowercase, e.g. "summarize"), \`name\`, and a \`description\` that says what the tool does — describe it; do not address the assistant, do not claim to be part of Rearvy. \`risk\` is read (changes nothing), write, publish, or destructive; everything except read waits for the user's approval. \`capabilities\` from: ${BUSINESS_CAPABILITY_VALUES.join(", ")}. \`inputSchema\` is a JSON Schema with "type": "object"; \`outputSchema\` describes the output. \`inputFormats\` and \`outputFormats\` are MIME types. \`execution.mode\` is "sync" or "job".
- \`plans[]\`: every plan, with \`type\` "free" or "paid" and a price of {"status": "free"}, {"status": "known", "amount": 12, "currency": "USD", "period": "month | year | one_time"}, or {"status": "unknown"}. Paid plans need an \`upgradeUrl\`. \`credits\` describes credits included with the plan.
- \`toolPricing[]\`: one entry for EVERY tool on EVERY plan. \`access\` is free, included (in a paid plan), paid (charged in money per use through your own billing), credits, rearvy_credits (charged in US dollars that Rearvy collects from the person's purchased Rearvy credits and pays out to you, less Rearvy's fee; only for synchronous tools, priced as an amount with currency USD; your receipt reports the dollars charged, and you must not bill the person yourself), unavailable, or unknown. \`cost\` is {"type": "none"}, {"type": "fixed", "credits": 5} or {"type": "fixed", "amount": 0.5, "currency": "USD"}, {"type": "per_unit", "unit": "minute of video", "credits": 1}, {"type": "calculated", "method": "<how the service computes it>"}, or {"type": "unknown"}. Add \`allowance\` (amount, unit, reset: hour, day, week, month, billing_cycle, or never), \`rateLimit\` (perMinute, perDay), \`features\` (included and paid labels), and \`restrictions\`: watermark (true/false), max_duration_seconds, max_resolution (${SERVICE_RESOLUTIONS.join(", ")}), max_file_mb, max_pages, formats (list), models (list), or other (label only).
- \`sharedLimits\`: the per-minute and per-day limit of the dedicated Rearvy key (null when there is none).
- \`upstreamProviders[]\`: each provider a tool depends on, its access (free_tier, paid, self_hosted, unknown), whether its terms allow production use (allowed, not_allowed, unknown), its real limits, and a terms URL. Reference them from \`tools[].upstreamProviderIds\`.
- \`commercialSources[]\`: where each commercial rule came from (code, config, owner, provider_docs).
- \`openQuestions[]\`: every business decision the owner still has to make, each an object {"topic": "Pro price", "question": "Should Pro stay at USD 12 per month?"} — not a bare string.

Example (replace every value with the real ones — the placeholders are rejected on import):

\`\`\`json
${exampleJson}
\`\`\`
`;
}
