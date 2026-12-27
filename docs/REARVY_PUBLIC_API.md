# Rearvy Public API v1

Rearvy API keys authenticate the versioned `/api/v1` surface. Keys use the
`rvy_` prefix, are displayed once, and are stored by Rearvy only as SHA-256
hashes. Send a key in either of these headers:

```http
Authorization: Bearer rvy_...
```

```http
X-Rearvy-API-Key: rvy_...
```

The examples below use `https://www.rearvy.com` as the base URL. Use the deployed
Rearvy origin for your environment.

Every `/api/v1` operation except the OpenAPI document requires an active key
with the matching scope. This keeps the account-owned API-credit balance
enforceable: an app cannot bypass its balance by omitting its key.

Each business starts with a one-time **$5.00** API-credit balance. After that,
top up in Rearvy with prepaid, pay-as-you-go credits. All active keys belonging
to the same business share one balance.

## Capabilities and routes

| Capability | Method and route | Notes |
| --- | --- | --- |
| OpenAPI contract | `GET /api/v1/openapi.json` | OpenAPI 3.1 contract for client and SDK generation. |
| Key identity | `GET /api/v1/key` | Returns the authoritative key identity and scopes. |
| Credit balance | `GET /api/v1/credits` | Returns the shared balance, compact warning status, pricing, and checkout path. |
| Model catalog | `GET /api/v1/models` | Lists chat, embedding, and image models. |
| Chat | `POST /api/v1/chat/completions` | OpenAI-style response; supports streaming. |
| Responses clients | `POST /api/v1/responses` | Responses-compatible text and client-executed tool calls; supports streaming. |
| Vision | `POST /api/v1/chat/completions` | HTTPS or supported base64 image input. |
| Embeddings | `POST /api/v1/embeddings` | One or up to 32 query/passage inputs. |
| Safe tools | `GET /api/v1/tools` | Lists currently available read-only tools. |
| Safe tool execution | `POST /api/v1/tools/execute` | Direct execution is read-only. |
| Connected apps | `GET, POST /api/v1/connectors` | Register and list versioned external-app manifests with the same single key. |
| Knowledge documents | `GET, POST /api/v1/knowledge/documents` | Tenant-scoped text ingestion and pagination. |
| Knowledge document | `GET, DELETE /api/v1/knowledge/documents/{id}` | Ownership is checked on every operation. |
| Knowledge search | `POST /api/v1/knowledge/search` | Returns at most five cited matches. |
| Automations | `GET, POST /api/v1/automations` | API-created automations are approval-gated. |
| Automation | `GET, PATCH, DELETE /api/v1/automations/{id}` | Only API resources in the same Rearvy tenant are exposed. |
| Automation run | `POST /api/v1/automations/{id}/runs` | Queues a run awaiting approval in Rearvy. |
| Run status | `GET /api/v1/automation-runs/{runId}` | Reads status and output for an owned run. |
| Image generation | `POST /api/v1/images/generations` | Returns one base64-encoded image. |

## API credits and compact warning status

Call `GET /api/v1/credits` from an external assistant to render its balance
indicator. The response contains `credit_balance.available_display` and a
semantic `status` value:

| Status | Balance | Suggested presentation |
| --- | --- | --- |
| `healthy` | $2.25 or more | Green |
| `warning` | Below $2.25 and above $1.50 | Yellow |
| `critical` | $1.50 or less | Red |
| `empty` | $0.00 | Red and a “credits empty” message |

Successful inference responses include `X-Rearvy-Credits-Remaining` and
`X-Rearvy-Credit-Status`. For streaming responses those headers reflect the
reserved balance at stream start; call `GET /api/v1/credits` after the stream
for the settled amount.

When the account cannot reserve enough credit before provider work begins, the
API returns HTTP `402` with `error.type` of `credit_balance_exhausted` or
`insufficient_credits`, the current `credit_balance`, and a Rearvy checkout
path. No AI provider call is made for that request.

### Pricing

Each request is charged OpenRouter's list price for the model that actually
served it, plus $1 per 1M tokens (input and output each). Prices come from a
dated snapshot of OpenRouter's catalog (`pricing.price_snapshot_date` in
`GET /api/v1/credits`), so a request is never repriced while it runs.

| Work | Price |
| --- | --- |
| Input tokens | $1.00–$1.20 per 1M, depending on the route that serves the request |
| Output tokens | $1.00–$2.15 per 1M, depending on the route that serves the request |
| Embeddings, knowledge ingest and knowledge search | $1.00 per 1M tokens |
| Web search (`searchWeb`, and searches made by trading tools) | $8 per 1,000 searches |
| Image generation | $0.04 per image |
| Other tools (reads of your own connected data) | Free |

Before provider work starts, the API holds credit for the worst case: the most
expensive model routing could pick, the maximum output length, the tool
definitions and results re-read on each tool step, and — when a paid tool
(web search, memory search, media analysis, trading research, document or
reply drafting) is allowed — up to $1.50 of tool work. Tool results the
model re-reads are limited per request, and an oversized result is shortened. Settlement charges what
the request actually used and returns the rest of the hold. Every paid tool
call reserves its own worst case first, so a call that would exceed the hold
is refused rather than run unbilled. When a provider does not report token
usage (NVIDIA streams do not), the charge is estimated from the prompt and
knowledge context actually sent and the text, reasoning and tool results
actually produced.

## Chat, streaming, tools, knowledge, and vision

```bash
curl https://www.rearvy.com/api/v1/chat/completions \
  -H "Authorization: Bearer rvy_..." \
  -H "Content-Type: application/json" \
  -d '{
    "model": "rearvy",
    "messages": [{"role":"user","content":"Summarize our launch plan"}],
    "rearvy": {
      "knowledge": {"enabled":true,"project_id":"project-1","limit":5},
      "tools": {"enabled":true,"allowed":["searchWeb"]}
    }
  }'
```

Set `"stream": true` to receive OpenAI-compatible server-sent events ending in
`data: [DONE]`. Safe chat tools are opt-in. Rearvy permits classified read and
draft operations in chat, limits a completion to five tool steps, and does not
expose browser, terminal, desktop-control, administrative, publishing, or direct
write tools through this endpoint.

Vision messages use OpenAI-style content parts:

```json
{
  "model": "rearvy",
  "messages": [{
    "role": "user",
    "content": [
      {"type": "text", "text": "Describe this image"},
      {"type": "image_url", "image_url": {"url": "https://example.com/image.png"}}
    ]
  }]
}
```

Images must be public HTTPS URLs or base64 PNG, JPEG, WebP, or GIF data URLs.
A request accepts at most four images; each inline image is limited to 10 MiB.

## One-key connected-app registration

An app developer uses the same `rvy_...` key as the rest of the Rearvy API. The
For a remote website, the app publishes a versioned webhook manifest describing its capabilities, semantic
business domains, and—when it returns CRM records—a small source-pointer map.
Rearvy stores only the pointer (for example, `customer_id=123` in MyAICrm),
not a second copy of the customer record. The connected app remains the source
of truth, so Rearvy refreshes the live record before preparing an action.

Registration is intentionally separate from publication and user connection:
the API creates a `draft`, a Rearvy review publishes it, and each user still
authorizes their own account. A new app version is a new semantic version, so a
later update cannot silently replace an already reviewed contract.

```bash
curl https://www.rearvy.com/api/v1/connectors \
  -H "Authorization: Bearer rvy_..." \
  -H "Content-Type: application/json" \
  -d @- <<'JSON'
{
  "visibility": "private",
  "manifest": {
    "schemaVersion": "1.0",
    "id": "myaicrm",
    "displayName": "MyAICrm",
    "description": "Customer records and relationship management.",
    "version": "1.0.0",
    "publisher": "MyAICrm",
    "transport": "webhook",
    "privacy": "private",
    "capabilities": [
      {
        "id": "myaicrm.find-customer",
        "name": "Find customer",
        "description": "Find a customer by name or email.",
        "risk": "read",
        "approvalRequired": false,
        "businessCapabilities": ["crm"],
        "dataReference": {
          "itemsPath": "customers",
          "entityType": "customer",
          "idPath": "id",
          "labelPath": "name",
          "updatedAtPath": "updated_at",
          "sourceOfTruth": true
        },
        "inputSchema": {"type": "object"},
        "outputSchema": {"type": "object"}
      }
    ],
    "requiredScopes": ["customers.read"],
    "webhookEvents": [],
    "runtime": {
      "toolEndpoint": "https://api.example.com/rearvy/tools",
      "oauth": {
        "authorizationUrl": "https://api.example.com/oauth/authorize",
        "tokenUrl": "https://api.example.com/oauth/token",
        "clientId": "rearvy-client",
        "scopes": ["customers.read"]
      },
      "branding": {"homepageUrl": "https://example.com"}
    }
  },
  "oauth_client_secret": "replace-with-the-secret-stored-by-your-server"
}
JSON
```

For webhook connectors, the response contains `signing_secret` once. Store it
server-side and verify `X-Rearvy-Signature` on each signed invocation. Never
put the Rearvy API key, OAuth client secret, or signing secret in browser code.
The source lookup tool inside Rearvy can find a remembered record location, but
it cannot send an email by itself: Gmail drafting and sending remain separate,
approval-aware actions.

## Machine-readable contract and request tracing

The canonical machine-readable contract is available at
`GET /api/v1/openapi.json`. It covers every public v1 path and method, request
body limits, authentication requirements, idempotency headers, error envelopes,
and both JSON and server-sent streaming responses. Use it with an OpenAPI 3.1
client generator rather than maintaining a separate hand-written schema.

Every v1 response includes `X-Rearvy-API-Version: v1` and an `X-Request-Id`.
Callers may send a safe `X-Request-Id` made from letters, numbers, `.`, `_`, `:`,
or `-` (maximum 128 characters); Rearvy echoes it. Otherwise Rearvy creates one.
Include that value in support reports so a request can be correlated with
provider telemetry without exposing prompts or credentials.

## Embeddings

```bash
curl https://www.rearvy.com/api/v1/embeddings \
  -H "Authorization: Bearer rvy_..." \
  -H "Content-Type: application/json" \
  -d '{"model":"rearvy","input":["first","second"],"input_type":"passage"}'
```

Only floating-point vectors are returned. Use `query` for search queries and
`passage` for content that will later be retrieved.

## Knowledge

```bash
curl https://www.rearvy.com/api/v1/knowledge/documents \
  -H "Authorization: Bearer rvy_..." \
  -H "Content-Type: application/json" \
  -d '{"title":"Launch plan","text":"Ship the public API...","project_id":"project-1"}'
```

Every document and chunk is written with the authenticated Rearvy user ID.
Listing, reading, searching, chat retrieval, and deletion reapply that tenant
boundary. Search is capped at the five highest-scoring matches and never returns
stored embedding vectors.

## Approval-gated automations

Automation creation and run requests require an `Idempotency-Key` header. The
same key and payload replay the original response; reusing a key with a different
payload returns a conflict.

```bash
curl https://www.rearvy.com/api/v1/automations \
  -H "Authorization: Bearer rvy_..." \
  -H "Idempotency-Key: daily-briefing-2026-08" \
  -H "Content-Type: application/json" \
  -d '{
    "name":"Daily briefing",
    "task":"Prepare the daily operating briefing",
    "schedule":"0 9 * * *",
    "timezone":"Asia/Calcutta"
  }'
```

Public API automation policy is fail-closed: `approval_required` is always
`true`, `auto_execute_enabled` is always `false`, and `trusted_scope` is always
`none`, even if a request asks for different values. Starting a run returns HTTP
202 with `awaiting_approval`; approval must happen through the authenticated
Rearvy interface, never through possession of the API key alone.

## Image generation

```bash
curl https://www.rearvy.com/api/v1/images/generations \
  -H "Authorization: Bearer rvy_..." \
  -H "Content-Type: application/json" \
  -d '{"model":"rearvy","prompt":"A calm glass office in a forest","size":"1792x1024"}'
```

The API currently returns one JPEG as `data[0].b64_json`. Supported sizes are
`1024x1024`, `1792x1024`, `1024x1792`, `1280x1024`, `1024x1280`, `1536x1024`,
and `1024x1536`.

Deployment configuration requires `NVIDIA_IMAGE_API_KEY` or `NVIDIA_API_KEY`.
`NVIDIA_IMAGE_GENERATION_URL` can override the hosted default. Embeddings use
`NVIDIA_EMBEDDING_API_KEY`, `NVIDIA_EMBEDDINGS_API_KEY`, or `NVIDIA_API_KEY` and
can be pointed at a compatible deployment with `NVIDIA_EMBEDDINGS_BASE_URL`.

## Limits and errors

Limits are per API key and use both minute and daily windows:

| Bucket | Per minute | Per day | Typical operations |
| --- | ---: | ---: | --- |
| Read | 120 | 10,000 | key, model, catalog, list, and status reads |
| Inference | 30 | 1,000 | chat, embeddings, search, tools, and images |
| Write | 10 | 200 | connector registration, knowledge and automation mutations/runs |

Responses include `X-RateLimit-Limit`, `X-RateLimit-Remaining`,
`X-RateLimit-Reset`, `X-Rearvy-API-Version`, and `X-Request-Id`. HTTP 429 also
includes `Retry-After`. Production deployments
should configure Upstash Redis for distributed enforcement; a bounded in-process
limiter remains active when Redis is unavailable.

Errors use a stable envelope:

```json
{
  "error": {
    "type": "invalid_request",
    "message": "Human-readable explanation"
  }
}
```

Common statuses are 400 for malformed JSON, 401 for a missing/invalid key, 402
for insufficient API credit, 403 for a missing scope, 404 for an inaccessible
resource, 409 for idempotency conflicts, 413 for oversized requests, 422 for
contract validation, 429 for rate limits, and 503 when a configured AI provider
is unavailable.

## Release verification

From the repository root, run this read-only check after deployment:

```powershell
npm run verify:api
```

Set `REARVY_API_BASE_URL` to check another HTTPS origin or a loopback development
server. Without a key it checks the contract and that protected endpoints,
including the model catalog, refuse anonymous requests. Optionally set
`REARVY_API_KEY` to also verify key identity, the model catalog, and the safe
tool catalog. The check never calls inference and never creates, changes, runs, or
deletes tenant data. It never prints the supplied credential.

Provider usage events from chat and Responses are tagged
with the public endpoint, request ID, and internal API-key document ID.
Plaintext API keys are never written to telemetry.
