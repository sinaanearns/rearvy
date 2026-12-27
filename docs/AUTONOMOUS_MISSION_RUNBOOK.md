# Autonomous Mission Engine — Operator Runbook

Procedures for running, halting, and recovering Rearvy's Autonomous Agent in
production. The architecture is in
[AUTONOMOUS_MISSION_ENGINE.md](./AUTONOMOUS_MISSION_ENGINE.md); this document is
what you follow when something needs to stop or has already gone wrong.

Two principles govern everything below:

1. **Stopping is always safe.** Every halt path preserves in-flight state and
   reconciles truthfully. You never have to choose between stopping a mission
   and knowing what it did.
2. **A receipt is the record.** Mission summaries, model output, and UI progress
   are secondary. When they disagree with `work_action_receipts`, the receipt is
   correct.

---

## 1. Kill switches

Kill switches block **new cycle claims and new actions**. They do not roll back
work already committed to an external system, and they do not cancel missions —
a halted mission pauses with the switch's reason as its last error.

### Scopes

| Scope | Stops | Use when |
| --- | --- | --- |
| `global` | Every mission for every user | Platform incident, bad deploy, model provider outage |
| `provider` | Missions that may use one MCP server id | One connector is misbehaving or compromised |
| `tenant` | One tenant's missions | Tenant-specific incident or contractual hold |
| `user` | One user's missions | Runaway account, support request, abuse review |
| `mission` | One mission | A single mission is behaving wrongly |

The **broadest active scope wins** and is the reason reported, so an operator
reading a paused mission sees the switch that actually stopped it.

### Setting one

```bash
curl -X POST https://<host>/api/work/missions/kill-switch \
  -H "Authorization: Bearer <id-token>" \
  -H "Content-Type: application/json" \
  -d '{"scope":"global","active":true,"reason":"Investigating connector incident 2026-08-28"}'
```

- `global`, `provider`, and `tenant` require a Rearvy admin (`REARVY_ADMIN_UIDS`
  or an `admin` custom claim).
- `user` and `mission` are self-serve for the owner — a user can always stop
  their own agent without waiting for an operator.
- `expiresAt` (ISO 8601) sets an automatic lift. Prefer it for planned windows so
  a forgotten switch does not silently disable the product.

### Clearing one

Send the same request with `"active": false`. Missions do not resume on their
own: they were paused, so an owner resumes them from `/work/autonomous` or
`PATCH /api/work/missions/:id`.

### Verifying

```bash
curl "https://<host>/api/work/missions/kill-switch?missionId=<id>" \
  -H "Authorization: Bearer <id-token>"
```

Switches are unreadable and unwritable from any client SDK — Firestore rules
deny all direct access, so a halted mission cannot inspect or clear its own stop
signal. The API above is the only path.

### Fail-closed behavior

If switch state cannot be read at all (Firestore outage, permissions fault),
`resolveMissionKillSwitch` returns **blocked**. Missions stop. This is
deliberate: an operator who cannot be consulted must not be overridden by an
autonomous worker.

---

## 2. Stuck leases

**Symptom:** a mission sits in `running` or `waiting_external` with
`lease_expires_at` in the past. The `stuck_lease` alert from
`detectMissionAlerts` fires at `critical`.

**Cause:** a worker died mid-cycle — a deploy, an OOM, a timeout.

**Procedure:**

1. Confirm the lease is genuinely expired, not merely long-running. External work
   legitimately holds a lease for up to 30 minutes.
2. Run the scheduler's recovery pass:

   ```bash
   curl -X POST https://<host>/api/internal/work/scheduler/run \
     -H "x-work-scheduler-secret: <secret>"
   ```

   `recoverExpiredMissionCycles` releases the lease, marks the orphaned cycle
   `skipped`, and makes the mission due again. Receipts from the dead cycle are
   retained.
3. If the mission immediately gets stuck again, set a `mission`-scoped kill
   switch and investigate before letting it retry.

**Do not** edit `lease_owner` or `lease_expires_at` in Firestore by hand. The
claim path validates them transactionally; a hand-edit can produce two workers
on one mission.

---

## 3. Ambiguous external writes

**Symptom:** a receipt is `waiting_external` and you cannot tell whether the
side effect happened — a browser session that closed, a device that went offline
mid-job.

**The engine already prevents the dangerous case.** Starting external work never
marks it complete, and reconciliation is idempotent on a deterministic receipt
id, so a retry cannot duplicate a submission.

**Procedure:**

1. Reconcile — safe to call repeatedly, and a no-op while work is genuinely still
   running:

   ```bash
   curl -X POST https://<host>/api/work/missions/<id>/reconcile \
     -H "Authorization: Bearer <id-token>"
   ```

2. If the external system reports terminal success or failure, the receipt
   becomes `succeeded` or `failed` and the cycle resumes at the next unexecuted
   action. The completed action is never re-run: its receipt is already terminal.
3. If the wait has outlived its lease, reconciliation resolves it as a **timeout
   failure**. The mission records that it does not know the outcome — which is
   the truthful state — rather than assuming either result.
4. For a write you must confirm, check the destination system directly. The
   receipt's `idempotency_key` (`mission:<mission>:cycle:<cycle>:action:<action>`)
   is the correlation handle.

**Never** hand-edit a receipt to `succeeded`. If a write did land and the receipt
says otherwise, record it in the incident, leave the receipt as-is, and let the
owner decide.

---

## 4. Compromised connector

**Symptom:** an MCP server or OAuth connector is suspected of leaking data,
returning hostile content, or acting outside its scope.

**Procedure:**

1. **Halt first, investigate second.** Set a `provider`-scoped kill switch on the
   MCP server id. This stops every mission that could reach it, across all users:

   ```bash
   -d '{"scope":"provider","targetId":"<mcp-server-id>","active":true,"reason":"..."}'
   ```

2. Revoke the connector's credentials at the provider.
3. Audit what it touched. Query `work_action_receipts` by `mcp_server_id` — every
   invocation has a receipt with its input summary, output summary, policy
   reasons, and timestamps. Receipts are immutable and never contain secrets.
4. Check for authority widening. Connector output is untrusted evidence: it
   cannot grant capability. If a receipt shows an action outside the mission's
   `capability_scope`, that is a policy-engine bug and a security incident —
   escalate rather than patching the mission.
5. After remediation, clear the provider switch. Affected missions stay paused
   until their owners resume them.

---

## 5. Data deletion

Mission data spans several collections. Deleting a mission means all of them:

| Collection | Contains | Delete |
| --- | --- | --- |
| `work_missions` | The contract, usage, lease | Yes |
| `work_mission_cycles` | Plans and execution cycles | Yes — filter `mission_id` |
| `work_action_requests` | Approval records | Yes |
| `work_action_receipts` | Immutable execution evidence | Yes, on account deletion |
| `work_mission_memories` | Episodes and loop history | Yes |
| `work_mission_procedures` | Learned procedures | Yes |
| `work_artifacts` | Evidence artifacts (`artifact_type: mission_execution`) | Yes |
| `work_local_jobs` | Dispatched device jobs | Yes |

**Order matters.** Pause or cancel the mission first, and confirm no cycle is
`running` or `waiting_external`. Deleting a mission out from under a live worker
leaves an orphaned device job that a paired machine may still execute.

For a full account deletion, also remove `push_tokens` and
`notification_preferences` for that user.

Receipts are the audit trail for actions taken on a user's behalf. Retain them
for the account's retention window; delete them on account deletion.

---

## 6. Rollback

### Rolling back a contract

Mission contracts are versioned. Editing objective, scope, policy, schedule, or
budget increments `version` and invalidates the approved plan and any pending
approval created under the old version. There is no in-place downgrade: to
return to earlier behavior, edit the contract back to the previous values, which
creates a *new* version, then re-approve the plan.

Loop history is scoped to a contract version, so a rescoped mission is allowed to
retry an approach the guard had previously stopped.

### Rolling back a procedure

Learned procedures version independently:

- A proposal is always a new version in `proposed` status and never mutates the
  active procedure.
- Activation requires a passing sandbox run **and** a human review. Neither alone
  is sufficient.
- `rollbackMissionProcedure` restores an earlier version, and refuses a target
  that is not an earlier version of the same procedure.

Statistics belong to the version that earned them and reset on a proposal, so a
rolled-back procedure keeps its own record.

### Rolling back a deploy

Set a `global` kill switch **before** rolling back, and clear it after the
rollback is verified. Missions paused during the window resume normally; cycles
that were mid-flight recover through the stuck-lease procedure above.

---

## 7. Alert reference

`detectMissionAlerts` is deterministic over a mission snapshot. Each alert and
its first response:

| Alert | Severity | First response |
| --- | --- | --- |
| `stuck_lease` | critical | Section 2 — run scheduler recovery |
| `receipt_mismatch` | critical | A finished cycle recorded actions but no receipts. Treat as a data-integrity bug; do not retry the mission |
| `approval_backlog` (expired) | critical | Approvals expired unreviewed. Notify the owner; expired approvals cannot be consumed and must be re-requested |
| `budget_anomaly` (over limit) | critical | Usage exceeded a budget. Halt the mission and audit receipts — enforcement should have prevented this |
| `budget_anomaly` (zero-spend) | critical | External spend recorded against a zero-spend budget. Halt immediately and audit |
| `repeated_provider_failure` | warning | One provider failing repeatedly. Consider a provider kill switch |
| `policy_violation` | warning | Actions were denied. Expected during normal operation; investigate if sustained |
| `budget_anomaly` (≥90%) | warning | Approaching a limit. Inform the owner |

---

## 8. Observability

Every mission log line is single-line JSON carrying the full correlation chain:
`mission_id`, `cycle_id`, `action_id`, `receipt_id`, `approval_request_id`,
`provider_id`, `worker_id`, `contract_version`.

Redaction happens in `mission-observability.ts`, not at the call site, so a new
caller cannot forget it. Free text is redacted, control characters stripped, and
anything still credential-shaped is dropped entirely. Identifiers that are not
structurally valid log as `[invalid-id]` rather than verbatim.

To trace one action end to end, filter on its `receipt_id`: the dispatch, the
external wait, and the terminal result all carry it.

Set `REARVY_LOG_LEVEL` to `warn` in production to see only lease expiry, kill
switch blocks, loop guard trips, budget blocks, and failures.

---

## 9. Pre-release checklist

Before enabling the agent for a new cohort:

The bounded live-test procedure and evidence template for the remaining
provider, connector, browser, and desktop checks is in
[`tasks/live-verification-boundaries.md`](../tasks/live-verification-boundaries.md).

Configuration presence check (2026-09-09): Vercel lists encrypted production
values for both `WORK_SCHEDULER_SECRET` and `CRON_SECRET`, and `vercel.json`
defines a daily scheduler invocation. The deployed scheduler returns 200 for
its metadata-only request and 401 for an execution request without its secret;
no production scheduler execution was triggered during this audit.

- [x] `npm run check:active` passes (lint, typecheck, full test suite).
- [x] `npm run test:rules` passes against the Firestore emulator (needs JDK 21+).
- [ ] `firestore.rules` and `firestore.indexes.json` are deployed. Without the
      composite indexes, due-cycle and timeline queries fail closed.
- [ ] `WORK_SCHEDULER_SECRET` or `CRON_SECRET` is set, and the scheduler is
      invoked on a schedule.
- [ ] A `global` kill switch has been set and cleared once, and the effect was
      observed on a live mission.
- [ ] One harmless approved write has been exercised end to end on a test
      account with disposable data, and its receipt matches what the destination
      system actually shows.
- [ ] Stuck-lease recovery has been exercised by killing a worker mid-cycle.
- [x] Product copy states the approval boundary and separates estimated from
      verified outcomes. It must not promise earnings.
