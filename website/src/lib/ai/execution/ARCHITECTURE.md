# Rearvy Execution Architecture (Chat → Execution + Intelligent Tool Router)

This document describes the unified execution layer that transforms Rearvy from a
chatbot into an **AI Executive Operating System** where natural language is
automatically translated into intelligent tool execution.

## 1. Problem Statement

Prior to this layer, Rearvy had **four disconnected planning systems**:

| System | Location | Gap |
|---|---|---|
| Deterministic if/else chain | `website/src/app/api/chat/route.ts` (~4310 lines) | Brittle, requires memorized commands |
| Orchestrator planner | `website/src/lib/ai/planner/` | Not wired into chat streaming |
| Executive planner | `website/src/lib/executive/` | Orphaned, most capabilities unsupported |
| Workflow planner | `website/src/lib/ai/desktop-control/` | Desktop-only |

None fed results back to the LLM between steps, and none provided a single
entry point for natural-language-first execution.

## 2. Solution: Unified Execution Brain

`website/src/lib/ai/execution/` provides a single brain that:

1. **Parses intent** from natural language (`router.ts`).
2. **Routes** to one of three paths:
   - `chat` → conversational response (legacy path untouched).
   - single tool → direct execution via the existing tool registry.
   - multi-step / sensitive → structured plan with confidence + approval gates.
3. **Executes** plans step-by-step, re-invoking the LLM for `llm_reasoning` /
   `data_analysis` steps so downstream steps benefit from upstream results.
4. **Applies** a shared execution policy for approval mode, step budgets,
   high-impact tool calls, dependency validation, and blocked dependent steps.
5. **Persists** connector workflows through `MultiMcpOrchestrator` and
   approval-gated native plans through the shared `OrchestratorTask` store.
   Native approvals are owner-scoped, retain the original execution context,
   and use an atomic claim before resuming.

### Files

| File | Responsibility |
|---|---|
| `router.ts` | LLM-first intent classification with keyword-heuristic fallback |
| `brain.ts` | `executeGoal()` — the unified orchestrator |
| `chat-delegate.ts` | Safe wrapper the chat route can call before legacy handlers |
| `router.test.ts` | Unit tests for intent schema + fallback |

### API

`POST /api/ai/execute`

```jsonc
{
  "message": "Read my invoices, summarize them, upload to Drive and email the accountant",
  "projectId": "…",
  "chatId": "…",
  "isDesktopApp": false,
  "approvalMode": "auto",  // auto | require_all | safe_only
  "maxSteps": 10,
  "idempotencyKey": "client-request-123"
}
```

Returns `{ executionId, status, understood, plan, steps, summary, confidence, needsApproval, resumeAvailable, researchSources, intent }`.
The API also returns the normalized `approvalMode` and `maxSteps`. An optional
`Idempotency-Key` header or `idempotencyKey` body value makes retries resolve to
the same owner-scoped native task. A request
that needs review returns HTTP `202` and every affected step is marked
`awaiting_approval`; no step is executed before that gate. When `executionId`
is present, the native plan can be read with `GET /api/ai/execute/:executionId`
and approved once with `POST /api/ai/execute/:executionId/approve`. An
unapproved plan can be declined with `POST /api/ai/execute/:executionId/cancel`;
running external work is never silently interrupted by that endpoint. If a
worker lease expires, `POST /api/ai/execute/:executionId/resume` recovers
replay-safe read and reasoning steps; a state-changing step is moved back to
the approval gate instead of being replayed automatically.

### Tool

`executionRun` (`website/src/lib/ai/tools/execution.ts`) is registered in the
main tool registry. The LLM can call it during streaming chat to handle complex
natural-language goals without the user memorizing commands.

## 3. Intent Categories

`router.ts` classifies into 15 capability domains that map to the existing
tool registry:

`browser, chat, code, desktop, email, file, memory, media, research, terminal,
trading, automation, calendar, knowledge, integration`

Unknown apps/sites are resolved generically (see Desktop Control) or searched.

## 4. Backward Compatibility

- The existing `chat/route.ts` remains the compatibility boundary. The
  `chat-delegate.ts` canary handles explicit compound requests and emits the
  same structured execution card; all other chat requests continue through the
  legacy flow.
- All existing tools remain in the registry; the brain only *adds* a new
  orchestration path on top of them.
- The deterministic handlers in `chat/route.ts` still win for explicit commands;
  the brain handles ambiguous/vague/complex requests.

## 5. Example Flows

| User says | Router | Brain |
|---|---|---|
| "Open Spotify" | `desktop` | single tool → `executeWorkflow` (launch) or web fallback |
| "Draft an email to the accountant" | `email` | single tool → `prepareGmailMessage` |
| "Summarize yesterday's Slack and post to Notion" | `integration` + `requiresMultiStep` | plan → Slack tool → Notion tool |
| "Hey, how's it going?" | `chat` | `fallback: true` → legacy chat |

## 6. Connector orchestration

Connector planning and MCP execution use the persistent workflow path. Generic
public research uses the native web tools when no connector is explicitly
requested, so a missing connector cannot hide an available public-web path.

## 7. Live native execution progress

The compatibility stream at `/api/ai/orchestrate` forwards the claimed plan and
step transitions after each corresponding task-store write. Starting, approving
and recovering a native execution use the same request-local reporter. The
final snapshot supplies missing transitions for blocked steps, replayed tasks
and connector runs. Each event type is sent at most once per task and step in
the request. Disconnecting the stream does not cancel a worker or retry a tool.
Use the explicit cancel action to stop a task.

## 8. Next Iterations

1. Add per-step idempotency keys and immutable receipt records so a retry can
   prove which provider call or external write was recorded before a worker
   disappeared. Native leases, safe recovery, and approval cancellation are
   already enforced by the shared task store.
2. Extend live progress to the multi-connector orchestrator.
3. Native web research now persists bounded public source records under the
   execution task and returns them to the existing workflow card. Bind
   synthesis claims to those retrieved URLs and add export formats next.
4. Migrate the remaining deterministic chat handlers to delegate to the brain in small,
   tested slices.
