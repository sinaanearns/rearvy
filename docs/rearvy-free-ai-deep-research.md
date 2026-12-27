# Rearvy Free AI: Deep Research, Limitation Audit, and Product Plan

**Audit date:** 2026-09-09  
**Scope:** `C:\Users\developer\rearvy2.0` web application, desktop shell, AI tools, connector runtime, and current product positioning.  
**Audience:** Rearvy product and engineering owners.

## Executive findings

Rearvy already has a wider foundation than a free chat wrapper. The repository contains a universal chat workspace, public web search, file and media workflows, editable voice input, long-term memory, document generation, model routing, desktop automation, MCP connectors, connector workflow persistence, autonomous missions, notifications, and a public API. The strongest product direction is therefore an outcome-based Free workspace: a person should be able to research, understand, create, organize, and prepare work in one place, while every consequential action remains visible and reviewable.

The main weakness was at the boundary between those capabilities. The unified execution brain exposed `approvalMode` and `maxSteps`, but discarded them; high-impact direct tools could be reached before an approval decision; generated dependencies were not enforced; dependent synthesis steps received none of the earlier research output; generic research could be sent to connector orchestration and stop at a missing connector; and `executionRun` reported success for failed or waiting work. Those defects were fixed in this pass in the shared execution policy and its callers.

The next product bottleneck is durable, user-visible completion across every execution surface. Native plans now have a resumable Firestore task, owner-scoped status, worker leases, crash recovery, native approval, cancellation, and resume endpoints, plus a bounded source ledger for native web research. Explicit multi-step chat requests now use a narrow canary into the unified brain and render the existing execution card, and the compatibility SSE route now uses that same brain. Per-step provider receipts, claim-level citations, and export formats remain the main execution-quality gaps. Rearvy can become the best free AI work product when it turns its existing breadth into a reliable loop:

> understand the request → show the plan and sources → do safe work → pause before consequential work → show receipts and artifacts → remember only what the user intends.

Free should remain a real workspace. Pro can offer higher limits, longer-running missions, advanced model capacity, and broader connected execution after the core Free loop is trustworthy.

## What the current repository already provides

| Capability | Current evidence | Product value | Current confidence |
|---|---|---|---|
| Universal workspace and chat | `website/src/app/api/chat/route.ts`, `website/src/components/chat/` | One place for business questions, projects, history, traces, files, and tool results. | High from source inspection; authenticated rendered coverage still needs live verification. |
| Free plan foundation | `website/src/lib/plans.ts`, `website/src/app/page.tsx` | Free workspace access is represented as a real plan and Pro is positioned as optional. | High. |
| Multi-model routing | `website/src/lib/ai/model-router.ts`, `model-catalog.ts` | Auto, fast, quality, vision, structured output, fallback, health, and usage metadata. | High from source and existing router tests. |
| Public web research | `website/src/lib/ai/tools/web.ts`, `website/src/lib/ai/execution/research-ledger.ts` | Search and readable page retrieval with public URL checks, specialized search types, bounded native source records, and source links in the execution card. | High from source and tests; claim-level citations and export remain incomplete. |
| Memory and knowledge | `website/src/lib/memory-store.ts`, `website/src/lib/knowledge/`, `website/src/app/api/chat/_helpers/auto-memory.ts` | Personal context, profile facts, project scope, retrieval, and automatic memory candidates. | High from source; long-term recall quality needs real account evaluation. |
| Documents and media | `website/src/lib/ai/tools/document.ts`, `media-analysis.ts`, `clips.ts`, `subtitles.ts` | Downloadable business documents, public media analysis, clipping, and subtitles. | High from source; external provider paths need live checks. |
| Voice and files | `website/src/components/chat/chat-input.tsx`, upload and transcription routes | Editable dictation and file-assisted work inside the existing message surface. | High from source; browser/device permissions need live verification. |
| Connected apps | `website/src/lib/ai/tools/slack.ts`, `notion.ts`, `google-drive.ts`, `gmail.ts`, `website/src/lib/ai/mcp/` | Read and write capabilities across approved integrations, with encrypted connection patterns. | High from source; real OAuth accounts are intentionally unverified. |
| Persistent connector workflows | `website/src/lib/ai/mcp/orchestrator.ts`, `workflow-runtime.ts`, approval routes | Dependency graph, connector assignment, retries, ownership checks, approval, resume, audit events. | High from source and focused connector tests. |
| Autonomous work | `website/src/lib/work/mission-runtime.ts`, mission approval queue and run routes | Budgets, schedules, scopes, action approval, pause/resume, kill switch, and receipts. | High from source; production worker and external-account proof remain open. |
| Desktop and browser automation | `desktop-app/main.cjs`, `website/src/lib/browser-use/`, desktop-control tools | Local software and browser execution with live views and approval-aware workflows. | High from source; packaged installer and real browser sessions remain open. |
| API and developer surface | `website/src/app/api/v1/`, public API auth, OpenAPI helpers | Chat, responses, embeddings, images, knowledge, tools, automations, and API keys. | High from current source; deployment and external API smoke beyond local evidence remain open. |

The breadth is a strength only when the user can tell which capability ran, which source supports an answer, what is waiting, and what still needs their decision.

## The Free AI baseline

The comparison below uses official product documentation available during this audit. Limits and plan names change, so these are benchmarks for product expectations rather than permanent promises.

| Product | Free expectation established by official documentation | Lesson for Rearvy Free |
|---|---|---|
| ChatGPT | The Free tier includes limited model use, web search, data analysis, file and image uploads, GPT access, image creation, and Library storage. Separate limits apply to some tools. [1] | Basic research, files, images, and a useful history/library loop are table stakes. |
| ChatGPT Deep Research | A research run can propose a plan, accept source choices, show progress, be interrupted, and produce a cited report with links and downloadable formats; availability and usage depend on plan. [2] | Rearvy needs a first-class research run with a source ledger, progress, interruption, and export. |
| Gemini | Usage is governed by compute-based limits that refresh on a schedule; the no-cost experience has a smaller context window and lower limits than paid tiers. [3] | Free limits should be visible, fair, and tied to work units rather than unexplained failures. |
| Perplexity | Free accounts provide core search, a small number of Pro Searches, limited uploads, Collections, sessions, and Discover. The current plan comparison limits Research and excludes advanced agent capabilities from Free. [4][5] | Source quality and search clarity are valuable even when deep agent runs are capped. |
| Claude | Claude Free includes web, desktop/mobile access, code and data visualization, writing, file/image analysis, and web search. Projects, Research, and broader capacity are paid features. [6] | A free user should be able to work with files and produce useful analysis before advanced projects and research become upgrades. |
| Microsoft Copilot | The free assistant covers chat, writing, image creation, real-time web answers, and signed-in history/voice. File upload supports common office, image, text, data, and PDF formats with documented file and size limits. [7][8] | File and voice entry points should be discoverable and dependable in Free. |

Rearvy should compete on business outcomes, privacy, memory, and controlled execution rather than trying to imitate every premium model. The product claim should be specific: Free gives a useful private workspace and safe assistance; Pro expands capacity and connected execution.

## Limitations found and changes made

| Priority | Limitation | Evidence | User impact | Resolution |
|---|---|---|---|---|
| P0 | The execution API read `approvalMode` and `maxSteps` but did not pass either value into the brain. `safe_only` therefore only changed the response text after execution. | `website/src/app/api/ai/execute/route.ts` before this pass. | A caller could request a safety mode that did not control the work. | Fixed. The normalized policy is passed into `executeGoal`; the response exposes the normalized values and returns `202` when review is required. |
| P0 | High-impact single tools could execute before their result was labeled as needing approval. | `website/src/lib/ai/execution/brain.ts` direct-tool path. | Fallback routing could reach terminal, browser, desktop, or external-write tools without a pre-execution gate. | Fixed. `policy.ts` blocks the call before the tool registry execute function is reached. |
| P0 | Plan dependencies were declared but the native brain executed every step in list order. | `OrchestratorStep.dependencies` and the native loop in `brain.ts`. | A failed or missing prerequisite did not reliably stop a dependent action. | Fixed. Plans are graph-validated; failed or unresolved dependencies produce `blocked` steps and are never executed. |
| P0 | Dependent reasoning steps received no output from the search, fetch, or analysis steps they depended on. | `runPlannedStep` and `handleReasoningStep` in `website/src/lib/ai/execution/brain.ts`. | A multi-step research plan could retrieve evidence and then ask the model to synthesize without that evidence, weakening citations and increasing unsupported claims. | Fixed. `step-context.ts` passes only declared dependency results, bounds each result and the total context, and instructs reasoning steps to preserve source URLs and mark missing or conflicting evidence. |
| P0 | Generic research, media, and automation goals were routed to MCP orchestration even when no connector was requested. | Native brain branch and `MultiMcpOrchestrator`. | A public research request could stop at `awaiting_connection` instead of using the built-in web path. | Fixed. MCP orchestration is selected for integrations or explicit connector/MCP requests. Native research can fall through to the native planner. |
| P0 | The no-model fallback could classify public research correctly but pass no query to `searchWeb`; media and memory fallback inputs had the same weakness. | `website/src/lib/ai/execution/router.ts`. | A deployment with no available routing model could fail on a request that did not need model-based routing to begin. | Fixed. The fallback derives bounded, request-only parameters for public research, memory lookup, public media URLs, and explicit terminal commands. State-changing commands remain gated. |
| P0 | Connector orchestration did not receive the caller's approval mode or step budget. | `website/src/lib/ai/mcp/orchestrator.ts`. | Connector workflows could ignore the same limits used by the direct API. | Fixed. Connector planning receives both values, caps tasks without dangling dependencies, and marks write operations for review in `safe_only` and every operation in `require_all`. |
| P0 | `executionRun` always returned `ok: true`, including failed tools and waiting workflows. | `website/src/lib/ai/tools/execution.ts`. | The model and UI could treat an incomplete action as successful. | Fixed. The tool returns `ok: false` for failures, blocked steps, and waiting or in-progress states while preserving the structured execution payload and lifecycle status. |
| P1 | Native plans previously had no durable task record or resumable approval flow. | `website/src/lib/ai/execution/ARCHITECTURE.md`, `brain.ts`; the separate planner task store was not used by the native brain. | A user could receive `awaiting_approval` without a native action to resume or decline that exact plan. | Fixed. Every native multi-step plan now stores its normalized context and step receipts in `OrchestratorTask`; owner-scoped status is available at `GET /api/ai/execute/:executionId`, approval uses an atomic lease claim at `POST /api/ai/execute/:executionId/approve`, pre-execution cancellation is available at `POST /api/ai/execute/:executionId/cancel`, and expired workers can be recovered at `POST /api/ai/execute/:executionId/resume`. Completed steps are preserved; uncertain state-changing steps return to approval instead of replaying automatically. |
| P1 | The chat delegate and SSE orchestration route could diverge from the shared execution lifecycle. | `website/src/lib/ai/execution/chat-delegate.ts`, `website/src/lib/ai/execution/serialization.ts`, `website/src/app/api/chat/route.ts`, and `website/src/app/api/ai/orchestrate/route.ts`. | Different entry points could apply different policy, leases, recovery, and result semantics. | Partially fixed. Explicit multi-step chat requests and the compatibility SSE route now use the shared brain and serializer; true live progress events and the remaining deterministic chat migration are still open. |
| P1 | The server model provider type currently exposes NVIDIA and Mistral, while README and marketing copy mention a wider set of providers. | `website/src/lib/ai/model-router.ts`, `README.md`, `website/src/app/page.tsx`. | Users may expect a provider or model that is not actually configured in this deployment. | Remaining. Make the model catalog the source of truth, label desktop/local integrations separately, and show configured versus unavailable providers in settings. |
| P1 | Chat rate limiting was process-local. | `website/src/app/api/chat/route.ts` used an in-memory `chatRateLimits`; Redis helpers existed elsewhere. | Limits reset per instance and did not coordinate across horizontally scaled servers. | Fixed. `website/src/lib/chat/rate-limit.ts` uses the existing Redis abstraction when configured, keeps a bounded fallback for local development or Redis outages, and returns standard retry headers. |
| P1 | Retrying a timed-out compound request could create a second native task and repeat planning work. | Native execution had no caller idempotency key or owner-scoped lookup. | A browser refresh or network retry could create duplicate plans and make later external retries unsafe. | Partially fixed. `Idempotency-Key` on `POST /api/ai/execute` and chat message IDs map to a deterministic owner-scoped task; an existing plan is returned instead of creating another task. Per-step provider idempotency and immutable receipts remain for external calls. |
| P1 | Web research had search and fetch tools but no durable source ledger that binds retrieval evidence to an execution. | `website/src/lib/ai/tools/web.ts`, system prompts, and the native execution layer. | Research answers could be useful but did not provide a reproducible source record for refreshes, approvals, or review. | Partially fixed. Native research now extracts bounded public search/page records, stores deterministic owner-scoped records in the execution task, attaches their IDs to retrieval steps, and returns safe source links in the existing execution card. Claim-level links, export formats, and connector research ledgers remain. |
| P1 | Several capabilities are source-complete but external-state proof is intentionally missing. | `tasks/live-verification-boundaries.md`, completion todo files, provider and connector code. | Local green tests do not prove OAuth, quotas, browser sessions, desktop packaging, or deployment behavior. | Remaining verification work, not a reason to fake completion. Run it with test accounts and explicit approval. |

## Product definition for Rearvy Free

The Free plan should include the useful end-to-end work loop:

- Chat with automatic model selection, visible model/provider availability, and graceful fallback messages.
- Public web search with source links, current-page reading, source timestamps, and a compact research report mode.
- Common file and image upload, extraction, analysis, and document creation with clear size and usage limits.
- Editable voice dictation that writes into the existing composer and never auto-submits.
- Private memory with reviewable save suggestions, project scoping, search, correction, and deletion.
- Draft-first email and document workflows, with external sends, writes, publishes, payments, shell commands, and destructive changes behind approval.
- Basic read access to connected services and a small number of user-triggered safe automations.
- History, Library, export, notifications, and a clear run receipt that says what happened.
- Safe-only and approval-required modes for people who want a stricter execution posture.
- Local desktop capability where the desktop app is installed, subject to its existing scope and approval boundaries.

Pro can be an optional capacity and execution upgrade:

- Larger context, higher request and research budgets, longer-running missions, and faster queues.
- Advanced model choice and paid-provider pass-through where the operator has configured those providers.
- More connector writes, broader team controls, organization policy, and richer automation schedules.
- Advanced research runs, larger file/media budgets, and priority support.

The Free plan should never hide the workspace, history, memory, or basic assistance behind a subscription gate. Every limit should be visible before the user spends a run, and every fallback should say whether the issue is a provider quota, a missing connection, a missing input, or an approval decision.

## Build order that turns breadth into a great product

### 1. Make every execution resumable

Use one durable execution record for native and connector plans with:

1. a stable owner and project/chat scope;
2. the exact normalized goal, plan, assumptions, confidence, policy mode, and step budget;
3. idempotency keys and a lease for each running step;
4. step receipts, artifacts, provider usage, and errors;
5. an approval digest containing the exact operation, destination, inputs, and expected effect;
6. `approve`, `reject`, `cancel`, `retry`, and `resume` transitions that verify ownership;
7. SSE or polling events that survive a page refresh.

The native execution path now reuses the existing owner-scoped task store for
plans, step receipts, source records, worker leases, heartbeats, and crash
recovery. Safe read and reasoning steps can resume after an expired lease;
uncertain state-changing steps return to approval. The remaining hardening is
immutable idempotency and receipt records for provider calls, while the
connector workflow store, mission runtime, audit writer, and workflow runtime
remain the reuse points for those transitions.

### 2. Ship a real research run

The minimum high-quality research flow is:

1. Clarify the question only when the missing detail changes the result.
2. Create a short plan with assumptions and a confidence score.
3. Search multiple sources and retain the query, URL, title, snippet, retrieval time, and fetch outcome. Native web research now stores bounded public records under the execution and exposes them as source links in the existing workflow card. Dependent synthesis steps receive their declared retrieval evidence through a bounded context block.
4. Fetch the most relevant pages with public URL protections and bounded content.
5. Deduplicate sources and separate primary evidence from commentary.
6. Synthesize claims with inline source links and a Sources section. Native retrieval sources are now durable and reviewable; claim-level binding and downloadable reports remain.
7. Mark unsupported, conflicting, or stale facts explicitly.
8. Let the user stop the run, adjust the plan, or export Markdown, PDF, or DOCX.

The retrieval budget should stay bounded. Organizational RAG should continue to use a small top-k context, preserve tenant and project scope, and never merge private data with public research without an explicit reason.

### 3. Connect the chat surface to the brain carefully

Use `delegateChatToBrain` behind a feature flag for a narrow class of complex requests first: explicit multi-step goals that mention a connected service, a research deliverable, or a file artifact. Render plan, progress, waiting, approval, failure, and receipt states in the existing chat language. Keep the current deterministic paths during the canary and compare outcomes before migrating each handler.

### 4. Make model and usage behavior legible

Settings and each run should show:

- selected provider and model, or why a fallback was used;
- whether the model is local, free-tier, operator-configured, or paid;
- remaining request, research, upload, and media budget;
- provider rate-limit reset time when known;
- a retry action that cannot duplicate an external write.

This is especially important for a Free product. A model outage should produce a useful explanation and a safe alternative, not an opaque “something went wrong” response.

### 5. Verify the boundary that tests cannot prove

After the local gates are green, use dedicated test accounts to verify sign-in, Gmail drafts, calendar reads, one read-only connector, one approval-gated write, public research, file upload, voice permissions, browser live view, desktop IPC, packaged installation, quota behavior, and deployed health. Record each result with the environment, account class, timestamp, and whether an external side effect occurred. Keep billing, financial, credential, destructive, and publishing actions blocked until a human approves the exact payload.

## Validation snapshot

The post-change active quality gate is green for the latest focused website run: 1,354 tests pass and 1 is skipped; the website type check, lint, and production build pass, with 244 static pages and the native status, approval, cancellation, and recovery routes included. Desktop tests report 113 passing and API smoke reports 3 passing from the prior root gate. The change adds focused execution-policy, execution-result serialization, dependency-evidence, fallback-router, chat-rate-limit, source-ledger, and native lease-recovery tests. A fresh root gate is still required after the SSE adapter change.

Passing local tests do not establish live provider, OAuth, browser, desktop-installer, production deployment, or authenticated multi-tenant evidence. Those are separate verification levels and should remain labeled separately in release notes.

## Sources

1. [OpenAI, Using ChatGPT's Free tier FAQ](https://help.openai.com/en/articles/9275245-using-chatgpt-s-free-tier-faq) — Free capabilities and separate tool limits.
2. [OpenAI, Deep research in ChatGPT](https://help.openai.com/en/articles/10500283-deep-research) — Planning, source selection, progress, citations, and exports.
3. [Google, Gemini Apps limits and upgrades](https://support.google.com/gemini/answer/16275805?hl=en) — Compute-based limits, refresh windows, and context differences.
4. [Perplexity, Account management and security](https://www.perplexity.ai/help-center/en/articles/10352998-account-management-and-security) — Free account capabilities and limited Pro Searches/uploads.
5. [Perplexity, Which Perplexity plan is right for you?](https://www.perplexity.ai/help-center/en/articles/11187416-which-perplexity-plan-is-right-for-you?_sm_nck=1) — Current comparison of Free research, uploads, advanced models, and Browser Agent access.
6. [Anthropic, Claude pricing](https://www.anthropic.com/pricing?subjects=claude&type=product) — Free and Pro capability boundaries.
7. [Microsoft, The difference between Microsoft Copilot Free and Copilot in Microsoft 365](https://support.microsoft.com/en-us/microsoft-365-copilot/what-s-the-difference-between-microsoft-copilot-free-and-copilot-in-microsoft-365) — Free chat, web answers, writing, images, history, and voice.
8. [Microsoft, File upload in Microsoft Copilot](https://support.microsoft.com/en-us/microsoft-365-copilot/file-upload-in-microsoft-copilot) — Supported formats and documented file limits.
