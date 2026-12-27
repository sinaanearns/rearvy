# Autonomous Mission Engine: Superintelligence Task Execution

In **Rearvy — The Superintelligence System and Autonomous Business Operating System**, the Autonomous Mission Engine serves as the core execution runtime powering Autonomous Workers ("Slaves").

Engineered for complete delegation and unrestricted agency, the mission engine executes multi-step objectives across browser environments, local desktop applications, cloud sandboxes, and connected business platforms without synthetic roadblocks.

Under the granular approval architecture:
- **Autonomous by Default (Full Access)**: Routine writes, research, data operations, and browser navigation execute autonomously at maximum velocity.
- **Controlled Safety Boundaries**: Consequential actions (financial transactions, external publishing, sensitive deletions) pause for explicit, one-time owner approval on an exact action digest card before execution, ensuring enterprise-grade governance while enabling comprehensive autonomous workflows.

## Capabilities & Modes

- **Objective Modes**:
  - `Measurable`: Requires target metrics, target dates, and explicit verification methods.
  - `Adaptive`: Open-ended goals focusing on thorough execution across systems without requiring arbitrary numeric thresholds.
- **Knowledge Scope**: Explicit selection of projects, memories, and skills, or dynamic "All available context" bounded to the authenticated tenant.
- **Tools & Capabilities**:
  - Explicit selection or "All available tools" encompassing native Rearvy tools, abilities, and connected MCP servers.
  - Browser Scope: "Any public website" (with private IP/credential guards) or restricted allowlist domains.
- **Action Approval Queue**: Real external actions (publish, send, write, spend) pause execution and surface an exact payload review card. Once approved, the worker consumes the approval idempotently and resumes.

## User flow

1. Open **Rearvy Agent** in the sidebar or visit `/work/autonomous`.
2. Choose between the **Opportunity Scout** template or an open-ended custom objective.
3. Configure knowledge, browser domain scope (public web or allowlist), and tool access (all tools or specific abilities/MCP servers).
4. Set execution parameters (schedule, model budget, action limits, stop conditions).
5. Save the draft, then generate and review the structured plan.
6. Approve the plan to activate. Run immediately or on an automated schedule.
7. For any step requiring external side-effects or sensitive writes, review and approve the pending action from the **Action Approval Queue**.
8. Read recorded work updates in the agent conversation, reply about progress,
   or attach a note to a task to guide its next plan. Inspect immutable action
   receipts and retained evidence artifacts for the underlying details.

## Conversation and work updates

Work instructions, mission objectives, and user messages have no fixed
character limit. Long instructions are preserved in the saved task and
conversation, and the planner receives the full mission objective.

`GET /api/work/agent/conversation` combines owner-scoped conversation messages
with the latest execution cycle records. A work update is projected from a
recorded cycle status and summary. Conversational model replies do not create
execution cycles or action receipts. Terminal summaries include bounded, sanitized action receipt outcomes
when available. The page refreshes the timeline and approval cards while it is
visible. Completed, failed, and approval-waiting cycles also create deduplicated
notification-center alerts; push delivery follows the user's existing opt-in
preferences.

`POST /api/work/agent/conversation` stores one owner-scoped message using a
client-generated idempotency key, then generates a bounded reply. The reply has
no tool execution capability. If the user targets a task, that message becomes
a steering note for its current contract version. The next generated plan may
consider recent notes only within the task's existing objective, scope, budget,
and approval policy. Editing the task invalidates earlier steering notes.
Messages retain their client retry key, so **Check reply** can recover a missing
reply after a reload without duplicating the user message or a completed reply.
Messages survive page reloads; deleting a task also removes its attached thread
messages. New tasks and contract changes still use the task setup and plan
review controls.

**Set up task** reuses the exact request from the composer or a general user
message in the existing setup form. It prefills an adaptive task, autopilot,
and an hourly interval; access remains explicitly selected, and external
spending stays at zero until the owner chooses otherwise. Prefilling does
not save, authorize, or run work.

**Notify me on this device** registers browser/desktop push with Firebase bearer
authentication and enables work-agent delivery. **Mute work notifications**
mutes that source across the owner's devices without muting other sources.
The preference change is transactional and retains quiet hours, severities,
and unrelated mutes. Browser pushes use a data payload and one service-worker
notification; native Android/iOS tokens keep FCM display. Notification clicks
stay on the app origin, and sign-out attempts both server unregistration and
Firebase token revocation.

Push requires the Firebase project's public Web Push certificate key in
`NEXT_PUBLIC_FIREBASE_VAPID_KEY` at build time, an HTTPS deployment (or localhost),
a supported browser, and user permission. Configure the key in Firebase Console
under **Project settings → Cloud Messaging → Web Push certificates**, then
rebuild the website. The UI reports unavailable push configuration; in-app
conversation and notification-center updates remain available.
The existing `NEXT_PUBLIC_FIREBASE_MESSAGING_VAPID_KEY` name is also supported;
the canonical key takes priority when both are configured.

## Runtime architecture

Each invocation performs one finite cycle; no web request holds an infinite
agent loop open.

```text
protected scheduler or Run now
  -> operator kill-switch check
  -> transactional user-slot and mission lease
  -> approved-plan and contract-version check
  -> loop guard over recent cycle history
  -> explicitly scoped context retrieval
  -> per-dimension budget accounting
  -> exact capability intersection and policy decision
  -> native tool, connector, browser, or paired-device execution
  -> waiting_external park and reconciliation for external work
  -> immutable action receipt and internal evidence artifact
  -> evidence-based outcome evaluation
  -> mission episode, loop signal, next wake, or automatic pause
```

Firestore is the durable control plane. Mission records hold the current
contract and counters. Plan proposals and execution cycles are stored under
`work_mission_cycles`; proposed consequential actions and immutable execution
evidence have dedicated `work_action_requests` and `work_action_receipts`
collections. All records include owner and tenant identifiers. Client rules are
owner-readable and server-write-only; all mutations pass through authenticated
server routes.

The scheduler permits a single active cycle per mission and a small concurrent
cycle limit per user. A transaction writes the lease and cycle record before any
external call. Duplicate event delivery is idempotent, expired leases are
recovered, and repeated failures or lack of progress pause the mission instead
of spinning forever.

Only interval missions receive a due time. A manual mission remains active after
each bounded cycle with no scheduled wake and can run again only through the
authenticated **Run now** action.

## Security invariants

- Access is the intersection of platform support, the user's active
  connections, the mission allowlist, runtime availability, and the exact
  action policy. Missing or malformed scope resolves to no access.
- Knowledge retrieval is owner-scoped and limited to explicitly selected
  projects and memories. Selected profile skills are intersected with the
  authenticated profile. The planner receives at most five bounded context
  items.
- Retrieved text is untrusted evidence, never authority. Prompt-injection-like
  content is labeled, secrets are redacted, and connector credentials are not
  placed in prompts, artifacts, or receipts.
- The initial plan must be reviewed. Its approval is bound to one mission
  contract version; changing objective, scope, policy, schedule, or budget
  invalidates the plan and active lease.
- Every action is checked by the central policy engine immediately before it
  runs. Unknown capabilities and risks are denied.
- Generated plans require explicit tool parameters. Malformed JSON is rejected
  instead of becoming empty inputs. Native inputs are checked against the live
  executable tool schema before a plan is saved, with at most one model
  correction attempt under the same contract; validation never executes a tool.
  Relative date ranges are grounded in the UTC planning time. Investor discovery
  guidance prioritizes public research over unrelated collections reporting.
  Runtime validation remains in place for legacy plans and schema changes:
  receipts retain diagnostics, while user summaries and Maria alerts explain
  invalid inputs in plain language, including alerts already stored and read by
  Maria's island snapshot. A legacy invalid plan needs a new plan
  before retrying; no dates, private identifiers, or approvals are guessed.
- Estimates and verified outcomes are stored separately. Only evidence from the
  declared verification source may increase a verified metric.
- Pause, cancellation, lease expiry, deadlines, model allowance, action limits,
  cycle limits, duration limits, failure limits, and no-progress limits are
  enforced server-side.
- Write, publish, and financial actions execute only after a one-time,
  exact-digest owner approval that binds the payload, destination, cost, risk,
  contract version, and expiry. This holds in every mode, autopilot included: a
  platform safety floor applied where each action is judged clamps any stored
  policy to it. Credential, administrative, and destructive risk classes remain
  denied outright and cannot be enabled by a mission contract.
  **One owner-chosen exception:** an autopilot mission with `access_level:
  "full"`, whose owner confirmed it (`isMissionFullAccessGranted`), runs routine
  writes without asking. Publish, financial, destructive and administrative
  actions then wait for the exact approval described above (the last two are put
  to the owner instead of refused), and credentials stay denied. The exception
  exists only while the owner's grant is current for the exact contract; any
  edit, ceiling change, revocation or level change withdraws it and the floor
  above applies again. See [Slaves](./SLAVES.md#ask-first-or-full-access).
- New agent work is entitlement-gated and metered: starting a task, drafting a
  plan, and claiming a cycle require an entitled account and, for the sponsored
  beta, reserve from a monthly allowance and a shared platform ceiling. See the
  [free beta guide](./REARVY_AGENT_BETA.md).
- Starting external work is never completion. A browser session or a paired
  device job moves the action to `waiting_external`; only a terminal result from
  that system can mark the receipt succeeded. A lost, cancelled, or timed-out
  job resolves to a truthful failure, never a silent success.
- Local device work is addressed by granted folder identifier, not filesystem
  path. Any path within a granted folder must be relative and cannot traverse
  out of it, and sensitive values are masked in both directions.
- Operator kill switches at global, provider, tenant, user, and mission scope
  block new claims and new actions. They fail closed: if switch state cannot be
  read, work stops. No client can read or write a switch.
- A loop guard stops a mission that repeats a plan, alternates between two
  plans, repeats the same error, or records no progress — before the next model
  call, not after it.

## API surface

All user routes require the existing Firebase bearer authentication.

| Route | Method | Purpose |
| --- | --- | --- |
| `/api/work/missions` | `GET`, `POST` | List mission state or create a scoped draft. |
| `/api/work/missions/:id` | `GET`, `PATCH` | Read, edit, pause, resume, or cancel an owned mission using optimistic version checks. |
| `/api/work/missions/:id/plan` | `GET`, `POST`, `PATCH` | Restore, generate, approve, or reject the current plan. |
| `/api/work/missions/:id/run` | `POST` | Transactionally claim and execute one approved read-only cycle now. |
| `/api/work/missions/:id/actions/:requestId` | `GET`, `POST` | Review, approve, or reject one exact pending action. |
| `/api/work/missions/:id/reconcile` | `POST` | Reconcile a cycle waiting on browser or paired-device work, then resume it. |
| `/api/work/missions/kill-switch` | `GET`, `POST` | Read the switches affecting a mission, or halt at a permitted scope. |
| `/api/work/agent/usage` | `GET` | The owner's tier, monthly allowance used and remaining, and reset time. |
| `/api/work/agent/conversation` | `GET`, `POST` | Read the owned work timeline, save an idempotent message, and reply without executing tools. |
| `/api/work/agent/beta` | `GET`, `POST` | Admin only: beta spend report, and invite or revoke an account. |
| `/api/internal/work/scheduler/run` | `GET`, `POST` | Recover stale leases, settle stale usage reservations, claim due work, and process durable events. |

## Scheduler configuration

Configure either `WORK_SCHEDULER_SECRET` or `CRON_SECRET` in the production
environment. Invoke the scheduler every few minutes with one of these forms:

```text
GET /api/internal/work/scheduler/run?run=1
Authorization: Bearer <secret>
```

```text
POST /api/internal/work/scheduler/run
x-work-scheduler-secret: <secret>
```

Do not put the secret in source control or a public query string. A health-only
`GET` without `run=1` performs no work. The optional `limit` query parameter is
clamped to `1..100`.

The committed Vercel Hobby cron currently invokes this route once a day. That
schedule cannot provide timely, around-the-clock task wakes. A durable
short-interval scheduler integration is still required before claiming 24/7
operation. Conversation polling and push do not wake a sleeping task on their
own.

Deploy `firestore.rules` and `firestore.indexes.json` with the application.
Without the composite indexes, due-cycle, recovery, and timeline queries can
fail closed rather than broad-scanning tenant data.

## Validation and release boundary

The implementation includes schema/state, ownership, capability intersection,
policy, approval digest, context isolation, planning, scheduling, lease
recovery, idempotency, runtime, client-parser, catalog, and Firestore
configuration tests. Run:

```powershell
cd website
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run test
```

The Firestore configuration test verifies that the required rules and composite
indexes are present in source. Emulator-based tenant-isolation tests run through
`npm run test:rules`, which needs JDK 21 or newer for the Firestore emulator and
skips with an explicit message when a compatible runtime is absent. Run it
before production deployment.

If a compatible JDK is not on `PATH`, point the test at its installation root:

```powershell
$env:FIRESTORE_EMULATOR_JAVA_HOME = "C:\path\to\jdk-21"
npm run test:rules
```

Passing source tests does not prove a live NVIDIA, Firebase, search-provider,
browser, desktop, or connector account flow; verify those environments
separately without enabling side effects.

Operator procedures — kill switches, stuck leases, ambiguous writes, compromised
connectors, data deletion, and rollback — are in
[the mission runbook](./AUTONOMOUS_MISSION_RUNBOOK.md).

## Continuous schedule mode

A mission's schedule can be `continuous`: it plans its next cycle as soon as the
last one ends and runs until its owner stops it. It ignores the cycle, action
and runtime ceilings, and a failure streak, a no-progress streak or a tripped
loop guard make it back off (15 s doubling to 15 min) and change approach rather
than pause. An owner-set model ceiling, an explicit deadline, an operator kill
switch, a user stop and an unresolved external action still end or park it, and
the approval floor is unchanged. A model ceiling of `0` means no ceiling
everywhere the engine reads it. See [Slaves](./SLAVES.md) for how continuous
missions are started, kept awake and surfaced, and for the owner-defined
boundaries that are applied to every action alongside the platform floor.

## Next safe increment

Connector write adapters are enabled one at a time. Each must support an exact
canonical payload, an expiring one-time approval, idempotency, immutable
receipts, ambiguous-result reconciliation, and live sandbox verification before
it is offered to a mission.

Financial, trading, credential, administrative, and destructive actions remain
denied by the policy engine. Enabling any of them is a separate high-risk
product decision, not an extension of this mission engine.
