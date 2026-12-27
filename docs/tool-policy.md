# Tool risk and approval policy

One lookup answers "how risky is this native tool, and does it need the owner's
approval?" for missions, the execution brain, chat and Maria's voice requests.

| Piece | Where | Role |
| --- | --- | --- |
| Mission table | `website/src/lib/work/mission-policy.ts` | Tools missions and automations may use. A class here also grants access. |
| Chat-only table | `website/src/lib/ai/tool-risk.ts` | Tools deliberately not usable unattended, each with a risk class and reason. |
| `getToolRisk` / `toolRequiresApproval` | `tool-risk.ts` | Single lookup. Unknown tools require approval. |
| Execution brain floor | `ai/execution/policy.ts` | Single-tool calls pause for approval when the tool is publish, financial, destructive, credential or admin class. |
| Chat approval gate | `applyChatApprovalPolicy` in `createToolRegistry` | Chat and voice pause (the existing approve button / notch card) on those classes plus Notion, Drive and cloud-file writes, unless the tool declares its own `needsApproval`. Mission registries are left alone: they have their own approval queue. |

## Adding a tool

Register it, then classify it. `tool-risk.test.ts` builds the real registry and
fails if the tool is in neither table. Put it in the mission table only if
missions and automations should be able to run it unattended.

Dynamic tools (MCP servers, connectors, Composio, service tools) are not in
these tables; they declare risk and approval through their own descriptors.

## Composio writes

Composio is read-only by default. Set `COMPOSIO_ENABLE_WRITES=true` to open write
tools; every Composio tool except search, schema lookup and connection helpers
then pauses for the owner's approval in chat. Proxy execution and the sandbox
stay off in both modes.

## Hiring from the roster

Maria can search the hiring roster (`searchRoster`, read-only) and hire a role
(`hireFromRoster`). The hire pauses for the owner's approval of the exact role,
and the worker only gets the abilities that role lists. See `docs/agent-roster.md`.

## Live activity

`lib/ai/execution-events.ts` derives one event stream (called, approval needed,
completed, failed) from a reply's tool parts. The voice dock mirrors it into the
activity island through the `work` source adapter, showing the real current step
and elapsed time, never an invented percentage.

## Checked and deliberately unchanged

- **Browser tasks** already enforce domain allowlists, private-network blocking,
  a 15-step cap with per-step timeouts, approval before submissions, and login
  placeholders. No second browser runtime was added.
- **Background jobs** already run on the durable `agent-events` queue with
  retries, dedupe and scheduler/runner routes. Trigger.dev was not needed.
- **Tenant isolation** is enforced by closed Firestore rules for server-only
  collections plus `user_id`/`tenant_id` on every record.
- **Desktop actions** are typed (move path, list windows, capture screenshot,
  open URL and so on); there is no free-form "do anything" action.
