# Free cloud AI for Rearvy

Website users can chat without installing Ollama or downloading a model. This
configuration reuses Rearvy's existing provider router, streaming, authentication,
tenant checks, usage telemetry, and fallback handling. The visible model remains
Rearvy. The optional local setup menu is unchanged.

## Configuration

Use an existing **Groq Free-plan** account and store its key only in the server's
environment. Do not upgrade the account or attach a paid plan for this profile.
`costTier: free` describes the selected route; it cannot override provider billing.

```dotenv
GROQ_API_KEY=<server-side key>
FREE_CLOUD_AI_ENABLED=1
FREE_CLOUD_AI_USER_DAILY_LIMIT=10
FREE_CLOUD_AI_SHARED_DAILY_LIMIT=25
LOCAL_AI_ENABLED=0
LOCAL_AI_ONLY=0
AI_ROUTER_MODE=heuristic
```

Apply these variables to `website/.env.local` for development and to the website's
deployment environment for hosted access. Redeploy after changing production
environment variables. Local configuration alone does not update the public site.
Firebase Admin access is required, as it already is for authenticated chat.

## Routing and capacity

- Text requests prefer Groq's `openai/gpt-oss-120b`, using low reasoning effort
  for normal replies. Explicit Thinking uses medium effort. Responses are capped
  at 512 completion tokens, including reasoning, to fit the free account's token
  allowance. Longer answers can be cut short by this budget.
- Image input uses existing vision-capable routes. Groq is never offered for
  image understanding. Existing deterministic tool paths are retained.
- Free-cloud chat uses compact instructions while retaining loaded tenant memories,
  retrieved knowledge and project context. Specialist video/clip playbooks are
  included for matching tasks. Desktop tools are discovered from the already
  permission-filtered registry; only the discovery schema and up to three selected
  action schemas are sent per step. Discovery performs no external action and
  the original tool executors retain all authorization and approval checks.
  Exact tool names in the request can be loaded immediately. Multi-step work and
  long conversations still consume the shared provider token allowance.
- NVIDIA's Step 3.7 Flash endpoint returned `410 Gone` with a retirement date of
  August 28, 2026. It is excluded from every automatic candidate list; old task
  environment overrides referencing it fall back to an active catalog entry.
  A provider header timeout skips that provider rather than repeatedly queuing
  alternate models against the same endpoint.
- NVIDIA inference and OpenRouter's `:free` models are fallback routes when their
  existing keys are configured. Their own quotas, access terms, model availability,
  and trial expiry still apply. Unavailable services result in the existing honest
  failure state. Mistral and local inference are excluded from this cloud profile.
- The profile ignores database provider/model overrides and skips the extra AI
  routing call. Explicit local-only configuration still takes precedence to
  preserve its no-cloud boundary. Disable both local flags for this profile.
- There is no automatic paid-model fallback or account upgrade. Inference bypasses
  AgentAds in this profile, consistent with the current Free plan's no-ads policy.
- Groq currently publishes 30 requests/minute, 1,000 requests/day, 8,000 tokens/minute
  and 200,000 tokens/day for GPT-OSS 120B on Free. These are **shared across the
  provider account**, not granted separately to each Rearvy user. A long system
  prompt uses most of one minute's allowance. A 413 token-size rejection and a
  429 throttle can fall back before text is committed. Quotas may change.
  A 429 with a provider-specified reset of at most 60 seconds waits and retries
  that rejected inference once, using the existing tool results. Stop cancels
  the wait. Longer/daily quotas and a second rejection fail normally; no tool
  actions are repeated. Multi-step turns can therefore pause for a minute reset.
- The conservative Rearvy beta allowance is 10 started chat turns per user/day
  and 25 across the site/day, resetting at midnight UTC. Auxiliary AI calls and
  token consumption can exhaust a provider earlier. Failed/stopped turns still
  count; internal provider fallback attempts do not consume another chat turn.
  Increasing Rearvy's settings does not increase a provider's limits.

Counters use a Firestore transaction across a shared document and a hashed-user
document in `free_cloud_chat_allowances`; no messages or raw user identifiers are
stored there. Client access is denied. Store failure returns 503 rather than
allowing unbounded use; exhaustion returns 429 with a daily `Retry-After` header.
Deploy the Firestore rules alongside the website. The collection is already denied
by the existing default-deny rules. Optionally enable a Firestore TTL policy for
`expires_at` to remove old counter documents after seven days.

The allowance covers authenticated `/api/chat` turns. It is not a universal quota
for separate automation, developer API, media, or external connector endpoints;
those retain their existing access and billing policies. Hosting, Firebase, tools,
and other services can have their own costs. This is a limited free inference
configuration, not an unlimited free hosting promise.

## Checking the daily allowance

`GET /api/ai/usage` verifies Firebase authentication and reads the same user/shared
counter transaction as enforcement. It writes nothing, consumes no daily allowance,
and returns only the caller's used requests, effective remaining requests, personal
limit, shared-availability indicator, and server-measured reset/timestamp. Responses
are private and uncached. Neither query parameters nor desktop headers can select
another user's balance. Store failures return 503, never an invented full balance.

Maria's small usage ring and spoken answers use this snapshot. Usage-only chat
questions also take a deterministic read-only path after the existing chat/project
authorization checks and before allowance consumption; history is preserved.
Other turns retain their existing counting and gates. Model-backed turns receive
their current post-consumption allowance as a concise trusted system fact.

The snapshot's unit is `requests`, and `remainingTokens` is explicitly `null`:
Rearvy does not currently enforce or track a per-user daily token balance. The
context-window meter, provider-wide quota, and AssemblyAI session limits are
different measurements. A percentage is shown only for a verified daily request
allowance. Reset is midnight UTC, formatted in the user's device timezone.

## Privacy and verification

Cloud inference sends the request's system context and conversation to the serving
provider. Groq documents no inference-data retention by default, with limited
reliability/abuse exceptions. Zero Data Retention is an account setting and has not
been enabled by this change. Fallback providers have their own policies, so do not
describe the entire fallback chain as private local inference or universal ZDR.

Primary references: [Groq limits](https://console.groq.com/docs/rate-limits),
[model](https://console.groq.com/docs/model/openai/gpt-oss-120b),
[data policy](https://console.groq.com/docs/your-data), and
[billing](https://console.groq.com/docs/billing-faqs).

Verify an authenticated website reply and inspect its server-side route/usage
telemetry. Provider probes alone do not establish full chat latency. Tests cover
free-route restrictions, vision fallback, paid-model rejection, local-only
precedence, concurrent shared counters, user isolation, UTC reset, and fail-closed
store behavior. Disable `FREE_CLOUD_AI_ENABLED` to restore the regular router;
`GROQ_ENABLED=1` separately opts Groq into that router.
