# Rearvy Automations

Automations are n8n-style workflows that **Rearvy builds, tests, runs and manages for you from chat**. There is no workflow editor and no new page: you describe what you want, Rearvy designs the graph, shows you what it does, tests it safely, and only switches it on after you approve. Everything lives in `website/src/lib/flows/`; the chat tools are in `website/src/lib/ai/tools/automations.ts`.

This is a clean-room engine. It borrows n8n's *ideas* (trigger → nodes → items, expressions, retries, sub-workflows, error workflows, data tables) and can import a core subset of exported n8n workflows, but it shares no code with n8n, whose licence does not permit reuse.

## What you can ask for

- "Every weekday at 9 send me yesterday's revenue." → schedule trigger → `getRevenue` → AI summary → chat message.
- "When a lead posts to my form, save it and tell me." → private webhook → tidy fields → data table → chat message.
- "Triage my inbox every 30 minutes and draft replies, never send." → Gmail read → de-duplicate → AI classify → AI draft → Gmail **draft**.
- "Ask me before posting this to Slack." → approval step, then Slack.
- "Import this n8n workflow." → converted where possible; unsupported steps become steps that fail loudly and are listed.

Ten ready-made templates ship with the engine (`templates.ts`): revenue digest, lead capture, inbox triage, competitor price watch, low-stock alert, negative-review alert, weekly report, Slack-with-approval, morning meeting brief, uptime check, research brief.

## The chat tools

| Tool | What Rearvy uses it for | Approval card |
| --- | --- | --- |
| `automationCatalog` | Learn node types, exact parameters, expressions, callable tools, templates, limits | no |
| `saveAutomation` | Create or replace a full definition (validated; saved as a draft) | no |
| `editAutomation` | Patch steps and connections, or restore an earlier version | no |
| `getAutomation` | List automations, or show one with outline, diagram, effects, runs, versions | no |
| `testAutomation` | Safe end-to-end test: reads run, everything else is only described | no |
| `runAutomation` | Run once for real | **yes**, when it can send or change anything |
| `manageAutomation` | activate / pause / archive / rotate a webhook URL | **yes** for activate and archive |
| `automationRuns` | list / get (with a step's output) / pending approvals / retry / cancel / approve / reject | **yes** for approve and retry |
| `automationStorage` | Data tables and encrypted secrets | **yes** for deleting rows or secrets |
| `importAutomation` | From a template or an n8n export | no (result is a draft) |

Approval cards use the existing chat mechanism (`needsApproval`). Each carries a required plain-language `requestedAction` that the owner reads: exactly what will happen and what it can change.

## How an automation works

An automation is a directed **acyclic** graph. Data moves as a list of *items* (JSON objects). Every node processes the whole list, so there are no loops: "Edit fields" changes every item, "If" sends each item down `true` or `false`, and a branch that receives no items does not run. A node runs when every connection into it has resolved (data arrived or the branch was skipped), so a Merge waits for both of its branches. Independent branches run concurrently (up to 4).

Definition shape (plain JSON, never executable code):

```json
{
  "nodes": [{ "name": "Every weekday", "type": "trigger.schedule", "parameters": { "mode": "weekly", "days": ["mon","tue","wed","thu","fri"], "time": "09:00" } }],
  "connections": [{ "from": "Every weekday", "to": "Get revenue", "output": "main", "input": 0 }],
  "settings": { "timezone": "Europe/London", "errorFlowId": null, "notifyOnFailure": true, "concurrency": "allow" }
}
```

### Node library (43 nodes)

| Category | Nodes |
| --- | --- |
| Triggers | `trigger.manual`, `trigger.schedule` (interval / hourly / daily / weekly / monthly / cron, timezone-aware), `trigger.webhook`, `trigger.sub_flow`, `trigger.error` |
| Flow | `core.if`, `core.switch`, `core.filter`, `core.merge` (append, by position, by key, cross join, choose), `core.wait`, `core.approval`, `core.stop_error`, `core.noop`, `core.sub_flow` |
| Data | `data.set`, `rename`, `remove`, `sort`, `limit`, `dedupe` (within a run or across runs), `aggregate`, `split_out`, `summarize`, `compare`, `chunk`, `json`, `text`, `math`, `datetime`, `crypto`, `csv`, `html` |
| Apps | `app.tool` (any Rearvy tool or installed connector), `app.http` (auth, pagination, SSRF-safe), `app.notify` (message in your chat), `app.outreach` (send one researched email per item, with opt-out, suppression, and hard daily ceiling) |
| AI | `ai.generate`, `ai.extract`, `ai.classify` (each category is an output), `ai.summarize`, `ai.sentiment` |
| Memory | `storage.table` (up to 20 tables × 5,000 rows), `storage.variable` |

Every node also accepts settings: `disabled`, `retryOnFail` / `maxTries` / `waitBetweenTriesMs`, `onError` (`stop`, `continue`, `error_output`), `alwaysOutputData`, `executeOnce`, `timeoutMs`.

There is deliberately **no Code node**: arbitrary JavaScript on Rearvy's servers with the owner's authority is not something to offer. The expression language (below) and the Rearvy tool/HTTP nodes cover the same ground.

### Expressions

`{{ ... }}` inside any text parameter. A parameter that is exactly one expression keeps its type. The language (`expr/`) is a hand-written lexer, parser and tree-walking evaluator for a pure subset of JavaScript: literals, member access, optional chaining, calls to a **whitelist** of string/array/object/number/date methods, arrow functions, operators, ternaries, template strings, regex literals. No assignment, `new`, `this`, statements, loops, prototype or global access, and no `eval` anywhere. Evaluation is bounded (30,000 steps, depth 48, 1 MB strings); regexes with nested repetition are refused to prevent catastrophic backtracking.

Scope: `$json`, `$input`, `$("Node")` / `$node["Node"]` (with item lineage), `$trigger`, `$vars`, `$now`, `$today`, `$workflow`, `$run`, `$index`, helpers (`$if`, `$ifEmpty`, `$date`, `$min`, `$max`, `$uuid`), and `$secrets` (HTTP and Crypto nodes only). Dates are timezone-aware (`FlowDate`). `automationCatalog topic=expressions` returns the full guide, generated from the same file Rearvy reads.

## The Automations page

`/automations` (sidebar, under Insights) lists the owner's automations with a 30-day run chart, a Runs tab and the template gallery. Clicking an automation opens a dialog with **Overview** (icon and color, name, trigger editor, instructions) and **Runs** (success/failure bar and each run's title and report). API: `GET/POST /api/automations`, `GET/PUT/PATCH/DELETE /api/automations/[id]`, `POST /api/automations/[id]/run`, `POST /api/automations/templates`; the logic lives in `lib/flows/editor.ts` and `lib/flows/dashboard.ts`.

**Instruction automations.** New Automation creates a flow of `trigger.schedule` (or `trigger.manual`) -> `ai.agent` -> optional `app.notify`. The `ai.agent` node (`lib/flows/nodes/ai.ts`, gateway in `lib/flows/agent-gateway.ts`) runs the owner's instructions with Rearvy's tools through the worker tool policy (`selectDirectToolNames`): reading, research, drafts and the isolated cloud computer; with "Allow routine actions" also calendar events, notes, files and memories (a write side effect, so turning it on pauses the automation until it is activated again). It never gets the browser, terminal, automation-control tools, or anything that sends, posts, spends or deletes; test runs get read tools only. It reports `TITLE: ...` plus a summary, which become the run's title and report. Step-built automations made in chat can change their name, look and single schedule on the page; their steps are edited in chat.

**Access levels** for the AI worker: `standard` (research, read connected apps, drafts), `routine` (+ calendar events, notes, files, memories; a write side effect) and `full` (+ sending and posting through `sendGmailMessage`/`sendSlackMessage`, a writable Composio session, and the owner's MCP connections). `full` is a publish side effect that the owner turns on for that automation (`ownerAuthorizedPublish` on the node type), so it needs no `core.approval` step. It still pauses an active automation when it is switched on, and activating it from chat still needs the approval card. No level gets the browser, the terminal, automation-control tools, or MCP tools whose names mention delete, payment, refund, transfer, password or credential. Test runs get read tools only.

**Connections** (`lib/flows/connections.ts`, `/api/automations/connections`): Composio, Zapier, n8n or any other remote MCP server. The URL and API key are encrypted in `mcp_servers.connection_secret` (`lib/ai/mcp/connection-secret.ts`, needs `INTEGRATION_ENCRYPTION_KEY`), and the document's `url` keeps only the origin. Each connection is tested live before it is saved. Only `full` automations load these tools.

**Scheduling from chat**: the `scheduleTask` chat tool (approval card first) creates an instruction automation from a frequency, days, time or hourly window in the browser's timezone. It sets the chat as the run origin, so every run's report posts back into that chat. The result renders as `ScheduledTaskCard`.

**Templates**: `lib/flows/instruction-templates.ts` holds the instruction templates (sales, social, support, operations, finance, research, hiring, personal). Choosing one opens the editor pre-filled; nothing is saved until Create. The older step templates are listed under "Workflows" and are saved as drafts.

## Safety model

1. **Allowlist, not blocklist.** An `app.tool` step may call a native tool only if the mission risk table (`work/mission-policy.ts`) classifies it as read, draft, write or publish, and it is not on the deny list (`flows/policy.ts`: browser, terminal, local files, computer, profile changes, interactive tools, and the automation tools themselves). Connector tools (`ext_…`) take their class from their own `needsApproval` declaration. Unknown tools are refused.
2. **Anything that leaves Rearvy sits behind an approval.** Publish-class steps (Slack posts, `sendGmailMessage`, connector writes) are rejected at save time unless **every** path to them passes through a `core.approval` node's `approved` output (`computeGuarded` in `graph.ts`). The engine re-checks at run time in case a tool's class changed. Email is draft-only by default. Approval is bound to a digest of the exact data under review.
3. **Test runs perform no side effects.** In `testAutomation`, read tools really run; writes, sends, HTTP POST/PUT/PATCH/DELETE, table/variable changes, notifications and cross-run memory are described instead of done, and approvals auto-approve.
4. **Activation is the owner's approval of unattended behaviour.** `manageAutomation activate` shows the approval card with the owner-readable action. Editing an active automation so that it gains a *new* action pauses it until it is activated again.
5. **Secrets.** Stored per user with AES-256-GCM (`INTEGRATION_ENCRYPTION_KEY`), write-only (names can be listed, values never), decrypted only for the one request that uses them, masked in run data. No tool result or run record contains them.
6. **SSRF-safe HTTP** (`http.ts`). Every hop is resolved and checked against private, loopback, link-local, metadata, CGNAT, multicast and documentation ranges (IPv4 and IPv6, including mapped and NAT64 forms); the connection is pinned to the address that was checked; redirects are re-validated and credentials never follow a cross-site redirect; responses are capped at 2 MB (including decompressed size); cookies are never returned.
7. **Multi-tenant isolation.** Every document carries `user_id`; every lookup is scoped to the signed-in owner; webhook tokens resolve through a hash to an owner-checked flow; Firestore rules deny all client access to the `flow_*` collections.
8. **Prompt-injection posture.** AI nodes fence their input as untrusted data, cannot call tools, and only return text or typed values; control flow comes only from the graph the owner approved.
9. **Audit and observability.** Every run stores a per-step trace (status, counts, timings, notes, errors), run data is JSON on `flow_run_steps`, and failures notify the owner in chat. Repeated failures auto-pause a background automation (after 5 in a row).

## Execution model

- **Checkpointed runs.** `flow_runs/{id}` holds the status, the definition snapshot it started with, and per-node summaries; each node's output is saved to `flow_run_steps` as it finishes. A run can stop at an approval or a wait, run out of its time budget (40 s per worker invocation, 25 s inside a chat turn), or lose its worker, and resume from the checkpoint. A node that was in flight when a worker died runs again (at-least-once for that one node).
- **Leases.** One worker owns a run at a time (5-minute lease, renewed as nodes finish); expired leases are recovered by the scheduler.
- **Exactly-once starts.** Scheduled runs use `sched_<hash(flow,node,slot)>` as their id; webhook calls with an `Idempotency-Key` use `hook_<hash>`. Missed schedule slots are not replayed.
- **Retries and errors.** Per-node retry with a wait; `onError` continue or error-output routing; run failure triggers the optional error automation (a `trigger.error` flow) and a chat notice. `automationRuns retry` creates a new run that reuses every finished step.
- **Waits and approvals** are parked runs; the scheduler resumes a wait when it is due and treats an unanswered approval as rejected after its expiry (default 24 h, max 7 days).

### Limits

Per run: 60 nodes, 1,000 items and 400 KB per node, 6 MB of total data, 400 node executions, 60 HTTP calls, 60 tool calls, 12 AI calls, 3 levels of sub-automation. Per account: free 3 active / 10 total automations, 100 runs per day, schedules no closer than 15 minutes; Pro 30 / 100 / 2,000 / 5 minutes. All values are in `limits.ts`. AI steps use the free routing tier only (`maxCostTier: "free"`, no premium models).

## Scheduling cadence (important for operators)

Schedules and waits are driven by the Work scheduler tick (`/api/internal/work/scheduler/run`), which now also runs `runAutomationsTick` (`flows/tick.ts`): start due schedule triggers, continue queued / waiting / abandoned runs, prune history older than 30 days. `vercel.json` currently invokes it **once a day**, so a "every 15 minutes" automation only fires as often as the tick does. For real minute-level schedules, call the endpoint every minute from an external scheduler (see `docs/AUTONOMOUS_MISSION_RUNBOOK.md` for the secret and header), for example:

```bash
curl -X POST "https://<host>/api/internal/work/scheduler/run" -H "x-work-scheduler-secret: <secret>"
```

Webhook-started runs do not depend on the tick: the public endpoint accepts the call, replies, and finishes the run after the response.

## Outreach email (cold outbound)

The `app.outreach` node sends researched, one-to-one cold email for pilot-offer campaigns. It is a `publish`-risk node: it only runs behind a `core.approval` node, like anything that leaves the account.

Built-in guardrails (not configurable per-flow, deliberately):

- **Suppression:** every send first checks a deployment-wide Firestore list (`outreach_suppression`). Opt-outs recorded by `/api/outreach/unsubscribe` and bounce/complaint POSTs to the same route are global — an address that opts out of one campaign is removed from all. The node cannot be wired around this.
- **Opt-out footer:** every email carries a plain opt-out line; when `OUTREACH_UNSUBSCRIBE_URL` is set, a working one-click link.
- **Daily ceiling:** `OUTREACH_DAILY_CAP` (default 30) bounds sends across all automations per deployment per UTC day. Overshoot items are marked `blocked_daily_cap`, not queued.
- **Sender isolation:** the outreach Resend account and subdomain are separate from the transactional `RESEND_SENDER`, so a cold-outbound reputation problem cannot delay receipts or password resets.

Operator setup (one-time):

1. Create a Resend account for outbound and add a subdomain, e.g. `outreach.yourdomain.com`.
2. Add the DKIM/SPF/DMARC DNS records Resend shows, and verify the domain.
3. Set `OUTREACH_RESEND_API_KEY`, `OUTREACH_FROM`, `OUTREACH_REPLY_TO`, and `OUTREACH_UNSUBSCRIBE_URL` (must be the public URL of this Rearvy deployment).
4. Warm up: keep `OUTREACH_DAILY_CAP=30` for the first 2–4 weeks. Raise slowly only while bounce and complaint rates stay low. Never jump a fresh domain to hundreds per day.

Built-in templates: the **Pilot offer outreach** flow template (webhook-fed prospects → researched pitch → log → approval → `app.outreach`) and the **Pilot offer outreach (agencies & consultancies)** instruction template (daily research-and-verify agent brief). Both are test-run safe: in test runs nothing is sent, suppression checks still execute.

## Webhooks

`POST|GET|PUT|PATCH|DELETE /api/flows/hooks/<token>` (`src/app/api/flows/hooks/[token]/route.ts`). The token is 192 random bits and only its SHA-256 is stored, so it is shown **once** when the automation is activated (rotate to get a new one). Options on the trigger: accepted method, `auth` (`none`, `secret_header` via `X-Rearvy-Secret`, `hmac_sha256` via `X-Signature` over the raw body, both using a stored secret and constant-time comparison; missing secret fails closed), and `responseMode` (`immediate` replies 202 and finishes after the response; `last_node` waits up to ~25 s and returns the final item). Requests are rate limited (Redis if configured, plus a per-instance window), body-capped at 256 KB, and unknown tokens look identical to malformed ones (404). Sensitive and infrastructure headers are removed before the automation sees them.

## Data model (Firestore, server-only)

| Collection | Contents |
| --- | --- |
| `flows` | the automation: definition JSON, status, version, schedule state, stats |
| `flow_versions` | `flowId__version` snapshots (history and restore) |
| `flow_runs` | run header + definition snapshot + trigger data + decisions |
| `flow_run_steps` | one document per finished node: its output items |
| `flow_webhooks` | `sha256(token)` → owner, flow, node |
| `flow_tables`, `flow_table_rows` | data tables (keyed rows live at a deterministic id) |
| `flow_state` | per-automation variables and "already seen" keys |
| `flow_secrets` | AES-256-GCM ciphertext, never listed |
| `flow_usage` | per-user daily run counter |

Definitions and item data are stored as JSON strings so arbitrary content never meets Firestore's restrictions. All queries are equality-only (sorted in memory over bounded sets), so **no new composite index is needed**. `firestore.rules` denies every client read and write on these collections.

## n8n import

`importAutomation source=n8n` accepts an exported workflow. Converted: manual / schedule / webhook triggers, If, Filter, Switch, Set, Merge, Wait, NoOp, Stop and Error, Limit, Sort, Remove Duplicates, Split Out, Aggregate, HTTP Request (query, headers, JSON/form body; credentials are **not** imported), and common Gmail/Slack operations (publishing steps get an approval step inserted). Expression syntax is translated where it differs (`toFormat` → `format`, `$items()`, `$execution.id`). Code/Function nodes, credentials, pinned data, AI/tool wiring and anything else become `core.stop_error` placeholders listed in the report, so a draft fails loudly instead of silently skipping a step.

## Configuration

| Variable | Used for |
| --- | --- |
| `INTEGRATION_ENCRYPTION_KEY` | 64-hex-character key that encrypts stored secrets (already required by integrations) |
| `WORK_SCHEDULER_SECRET` / `CRON_SECRET` | authenticate the scheduler tick |
| `NEXT_PUBLIC_APP_URL` | base of the webhook URLs shown to the owner (default `https://rearvy.com`) |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | optional shared rate limiting for webhooks |
| `OUTREACH_RESEND_API_KEY` / `OUTREACH_FROM` | dedicated Resend account + subdomain for cold outbound. Both required or `app.outreach` refuses to send |
| `OUTREACH_REPLY_TO` | where replies to outreach land (your real inbox) |
| `OUTREACH_DAILY_CAP` | hard daily send ceiling across every outreach automation (default 30) |
| `OUTREACH_UNSUBSCRIBE_URL` | public URL of `/api/outreach/unsubscribe`; set it so every email carries a working opt-out link |

## Testing

```bash
cd website
node --require ./scripts/test-register.cjs --import tsx --test "src/lib/flows/**/*.test.ts"
```

Covers the expression engine (including sandbox-escape attempts and resource limits), graph validation and approval-gate analysis, the executor (branching, merge, retries, timeouts, wait/approval/resume, checkpoints, ceilings), every node, the SSRF-safe HTTP client against a local server, the runner (leases, schedules, idempotency, failure handling, error automations, sub-flows, retry) on an in-memory Firestore with real transactions, webhook intake, the chat-facing API, templates and the n8n importer.

## Operating notes

- **Stuck run:** `automationRuns action=get runId=…`; the scheduler recovers runs whose lease expired. `cancel` stops one.
- **Runaway automation:** `manageAutomation action=pause`. Five consecutive failures pause a background automation automatically and tell the owner.
- **Compromised webhook URL:** `manageAutomation action=rotate_webhook`.
- **Retention:** runs older than 30 days are deleted with their steps by the scheduler tick; data tables and variables are kept until deleted.

## Extending

Add a node by exporting a `NodeTypeDef` (`node-types.ts`) from a file under `nodes/` and listing it in `nodes/index.ts`: declare `params` (they drive validation, coercion and the catalog), `outputs`, a `risk` classification, and `execute`. Respect `ctx.run.dryRun` for anything with a side effect and `ctx.charge()` for anything metered. The catalog, validation, docs and tests pick it up automatically.
