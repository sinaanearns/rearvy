# One-prompt service setup

A business prepares its own service for Rearvy with one shared prompt and
returns one private setup package. The package describes the service's tools,
credentials, branding, and — per tool and per plan — exactly what is free,
included, paid, or charged in credits. Rearvy then picks a suitable free tool
first, suggests paid alternatives only when they bring a specific benefit, and
explains each choice beside the app's logo. Every service runs its own payments
and credits; Rearvy never converts them into Rearvy credits.

This extends the connector programme ([rearvy-connector-contract.md](rearvy-connector-contract.md)):
services authenticate with a dedicated API key instead of per-user OAuth, and
reuse the connector runtime's signed transport, SSRF guard, tool naming,
attribution, text-safety checks, encryption, and approval controls.

## Registration flow

1. **Copy setup prompt** (business dashboard → listing form). The prompt is the
   same for every business and carries no secret. It is built from
   `lib/business-listings/setup-prompt.ts`.
2. The owner runs it with their own coding AI inside the service's codebase.
   The AI inspects existing features, implements one signed HTTPS endpoint,
   creates a dedicated API key and a signing secret in the service's own secret
   store, extracts plans and pricing from code and configuration, **asks the
   owner about every missing business decision**, tests, deploys, and returns a
   JSON package.
3. **Paste setup result**. The dashboard validates the package in the browser
   (`lib/business-listings/setup-import.ts`) and fills an editable draft:
   listing basics, endpoint, credentials, a routing note, a public guide
   generated from the declared tools and pricing, and the service definition.
   The pasted text is discarded immediately after import.
4. **Save draft**. The API validates everything again, encrypts the API key and
   signing secret, and generates a per-service user-reference salt once.
5. Rearvy runs the **connection check** automatically after saving (and on
   demand with *Check connection*).
6. The owner resolves any readiness items shown under the listing, then
   **Submit for review** — the existing publication review. Submission is
   refused until the service is ready.

Plain listings and OAuth connectors are unchanged.

## The setup package (`rearvy.service-setup` 1.0)

Schema: `lib/business-listings/setup-package.ts`. Top-level fields:

| Field | Meaning |
| --- | --- |
| `format`, `version`, `generatedAt` | Envelope. Unsupported versions are refused with a clear message. |
| `listing` | Name, kind, public URL, category, description. |
| `branding` | `logoUrl` (HTTPS, the real logo) and optional `accentColor`. |
| `connection` | HTTPS `endpointUrl`, `authHeader`, `authScheme`. Headers Rearvy signs cannot carry the key. |
| `credentials` | `apiKey` and `signingSecret`. Placeholders and low-entropy secrets are refused. |
| `deployment` | `deployed` / `staging` / `not_deployed`, environment, test summary. |
| `tools[]` | id, name, description, risk (`read`/`write`/`publish`/`destructive`), business capabilities, JSON Schema input/output, MIME input/output formats, `sync`/`job` execution, upstream providers used. |
| `plans[]` | `free` or `paid`, price `free` / `known` (amount, currency, period) / `unknown`, upgrade URL, included credits. |
| `toolPricing[]` | One row per tool **and** plan: access `free` / `included` / `paid` / `credits` / `unavailable` / `unknown`, cost (`none`, `fixed`, `per_unit`, `calculated`, `unknown`), allowance and reset period, per-user rate limit, included and paid features, restrictions (watermark, max duration, max resolution, max file size, max pages, formats, models). |
| `sharedLimits` | Per-minute / per-day limit of the dedicated key, shared by every Rearvy user. |
| `upstreamProviders[]` | Real limits and whether the terms allow production use. |
| `commercialSources[]` | Where each price came from (code, config, owner, provider docs). |
| `openQuestions[]` | Business decisions still pending. |

Rules the schema enforces: a free row never carries a cost; a paid row is priced
in money and a credits row in credits; unknown access must have unknown cost;
`included` only on paid plans; a free plan is priced free and a paid plan is
never free; every reference points at a declared tool, plan, or provider; tool
and plan copy passes the same injection and impersonation checks as connector
manifests.

**Readiness** (`evaluateServiceDefinitionReadiness` +
`evaluateListingServiceReadiness`) blocks review, never the draft, when:
any price or row is unknown, a tool is not described on some plan, a paid plan
has no upgrade page, an open question remains, an upstream provider's terms do
not allow (or are not confirmed to allow) production use, priced terms have no
recorded source, the service is not deployed, credentials are missing, the
connection check has not passed against the current configuration, or the
service's runtime health is not `ok`. Unknown costs are never treated as free:
the listing headline says "Pricing to be confirmed" instead.

The listing's headline price is derived from the plans
(`deriveListingPricingFromService`), so the catalogue can never advertise a
price the tools do not charge.

## Connection check

`POST /api/business/listings/{id}/connection-check` (rate limited). It passes
only when:

- `health` answers over the signed transport and lists every declared tool;
- a request with a forged signature **and** one with a wrong API key are both
  refused with 401/403;
- every tool's `preflight` answers for a synthetic account and agrees with the
  declared pricing (declared plan, same access, same cost unit, a valid quote
  for charged calls).

The result is stored only if the configuration did not change while the check
ran. Any later change to the endpoint, auth header or scheme, either
credential, or the definition clears it.

## Wire contract (`rearvy.service/1`)

Every request is a signed `POST` to the one endpoint:

- `Content-Type: application/json`, `<authHeader>: <authScheme> <apiKey>`,
  `Idempotency-Key`, `User-Agent: Rearvy-Connector/1.0`
- `X-Rearvy-Timestamp` (Unix seconds) and
  `X-Rearvy-Signature: sha256=<hex HMAC-SHA256(signingSecret, "<timestamp>.<raw body>")>`
- No redirects, 30 s timeout (8 s for preflight), 256 KB response cap, SSRF guard
  on every call.

Body: `{ contract, operation, service_id, request_id, … }` with operations
`health`, `preflight`, `invoke`, `status`, `link_start`, `link_status`. The
opaque `rearvy_user_ref` is an HMAC of the user id under a per-service salt
that never leaves Rearvy: stable per service, unlinkable across services, and
not testable against a user id the service learned elsewhere.

Key rules (implemented in `lib/rearvy-connectors/services/service-contract.ts`,
documented to businesses in the setup prompt):

- **Preflight** reports plan, access, allowance and reset time, balance,
  estimate, wait time. A charged estimate requires a quote with an expiry (at
  most 30 minutes) and a `max_cost` at least the estimate; a fixed-price tool
  must quote exactly its declared price. Rearvy verifies all of it against the
  published pricing before believing it.
- **Invoke** carries `invocation_id` (stable across Rearvy's retries), and for
  charged calls `quote_id` and `max_cost`. Services deduct atomically keyed by
  `invocation_id`, record it when execution starts, return the original result
  and receipt for a repeat, and never charge above `max_cost`.
- **Receipts** are verified: same invocation, nothing charged on a free call,
  never above the approved maximum in the approved unit.
- **Status** answers `pending` while running; `not_found` is final and the
  service tombstones that id so a late invoke is refused.
- **Errors** stay distinct: 401 credentials, 402 payment, 409 quote, 422
  arguments, 429 limit (with `Retry-After` and scope), 503 outage — all
  guaranteeing nothing ran. Any other 5xx, a timeout, or an unreadable 2xx on
  an invoke is *uncertain*.

## Runtime

Code: `lib/rearvy-connectors/services/`.

- **Permission.** Users enable a published service in Apps
  (`/api/services/enablements`), optionally prefer it, and may link an existing
  account. Linking is confirmed only by the service's signed `link_status`
  answer; a redirect or checkout return never establishes a link or paid
  access. Link pages must live on the service's own domain.
- **Tools.** Each granted tool becomes an `ext_<service>_<tool>` chat tool
  (≤ 64 characters), plus `ext_service_job_status`. The `ext_` prefix keeps them
  out of the public API. Missions and other autonomous callers can at most run
  free read-only tools, because every charged or state-changing call requires
  an approval record created by `needsApproval`.
- **Selection** (`service-router.ts`, pure). Hard filters: capability, input
  format, required features (watermark, resolution, duration, pages, formats),
  permission, health, `Retry-After` cooldown, verified live preflight. An
  eligible free or included option always wins; preference, demonstrated
  success rate, and expected wait only order free options. There is no
  hardcoded "best" or "cheapest" provider. Charged options are never selected;
  they are suggested only for higher usable limits, a required feature, or a
  clearly better track record, with the verified quote or the reviewed plan
  price. With no free capacity left, the display shows the reset time, a free
  alternative (enabled or to enable), and a relevant paid option.
- **Approval.** Tools that change data always wait for approval; a read waits
  when it charges. The first decision and its quote are persisted per tool call
  (the AI SDK asks again when the answer arrives, and a changed answer would
  discard the approval); the approval card shows that exact quote. At run time
  the quote is re-verified and never exceeds what the user approved.
- **Idempotency.** One invocation record per user per tool call
  (`service_invocations`). A repeat returns "already completed" without
  running or charging again; a concurrent repeat learns it is running.
- **Limits.** The shared key's declared limits count every caller across all
  server instances; each user's plan limits count per user. Upstash Redis when
  configured, the existing in-process limiter otherwise. A service's
  `Retry-After` becomes a cooldown (service-wide or per user).
- **Fallback.** Automatic only between enabled, read-only, free tools, when the
  first attempt provably did not run and the arguments fit the other tool's
  schema. An uncertain outcome is resolved with `status` first; if it stays
  unknown, nothing else is tried.
- **Health.** A 401 on a live call marks the service `auth_failed`; a receipt
  above the approved maximum marks it `billing_violation` and is audited at
  high severity. Either takes it out of routing until the owner re-runs the
  connection check.
- **Display.** Results carry a validated block (`lib/chat/service-tool-display.ts`)
  rendered by `components/services/service-tool-entries.tsx`: logo, app · tool,
  Free / Included / Paid / Credits, status, one short reason from verified
  routing facts, attempted-then-used entries, and suggestions rendered as
  options, never as completed calls.

## Data and security

| Collection | Purpose |
| --- | --- |
| `business_listings.service` | Definition, package version, connection check, health, encrypted user-ref salt. Credentials stay in `integration` (`api_key_*`, `signing_secret_*`). |
| `service_enablements` | `${uid}__${listingId}`: status, granted tools, preference, verified account link. |
| `service_invocations` | Idempotency and approval records per tool call; no service output is stored. |
| `service_usage_receipts` | What each service reported charging, with the approved maximum and any violation. |
| `service_stats` | Success, failure, and latency counters per tool. |

All five are server-only in `firestore.rules`; every read and write goes through
Admin SDK routes with ownership checks. No new composite indexes are needed.

## Operations

- Configure `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` in production
  so shared-key limits and cooldowns hold across instances.
- `INTEGRATION_ENCRYPTION_KEY` encrypts the API key, signing secret, and salt.
  Rotating it requires re-saving each service's credentials; the salt cannot be
  regenerated without changing every user's reference at that service.
- Deploy `firestore.rules` for the new collections.

## Tests

- `lib/business-listings/setup-*.test.ts` — package schema, readiness, import,
  derived pricing, and a no-drift check that the prompt's example package
  validates.
- `lib/business-listings/listing-registry-service.test.ts` — storage, secrets,
  readiness gates, reviewed-content and check-invalidation rules.
- `lib/rearvy-connectors/services/*.test.ts` — wire contract, preflight and
  receipt verification, router, limits, connection check, and end-to-end
  execution against a reference service (`reference-service.test-support.ts`)
  covering mixed free/paid tools, restrictions, exhausted credits, resets,
  stale quotes, shared limits, duplicates, receipts, isolation, revoked keys,
  uncertain outcomes, jobs, and safe fallback.
