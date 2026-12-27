# Autonomous Workers ("Slaves"): Dedicated Execution Bots

In **Rearvy — The Superintelligence System**, Autonomous Workers ("Slaves") are dedicated, high-capability AI bots engineered to carry out complete delegation of any task assigned to them—deep research, business operations, browser tasks, coding, client outreach, talent hiring, and data processing.

### Core Worker Directives
- **Complete Delegation**: Hand off multi-step business objectives with full execution autonomy. The worker owns the outcome from initial planning to completion.
- **Unrestricted Action Space**: Empowered to execute end-to-end work across tools, local systems, browser sessions, and connected cloud environments without synthetic roadblocks.
- **Autonomous Follow-up**: Proactively initiates messages, reports milestones, and flags blockers independently without waiting for user prompts.
- **Autonomous by Default**: Executes directly in the background with maximum velocity under Full access, surfacing only critical actions for explicit approval.

Every task an Autonomous Worker takes is a mission, so plans, leases, approvals, immutable receipts, spend ceilings, kill switches, and token allowances are managed by the [Autonomous Mission Engine](./AUTONOMOUS_MISSION_ENGINE.md).

> **The label.** The word shown to users is configured in `website/src/lib/work/coworkers/coworker-labels.ts`. Code, routes, Firestore collections, and API endpoints use "coworker", ensuring seamless interoperability with zero breaking data or URL changes.

## What you get

| Where | What it does |
| --- | --- |
| **Roster rail** (`/work/autonomous`) | Every Slave with a live state dot: Working, Needs you, Scheduled, Stopped, Idle. Pinned ones float up, hidden ones fold away. |
| **Conversation** | One persistent conversation per Slave. Switch the box between **Chat** (ask, or steer its current task) and **Work on its own** (hand it a job). Its cycles appear as one-line entries that expand to the detail. A pending approval shows above the box. |
| **Computer panel** | **Screen**: the existing live browser viewer, including taking the wheel and handing it back. **Activity**: every action the Slave took, was refused, or is waiting on, with the rule that decided it. |
| **All Slaves** | Cards to open, edit, pin, hide, duplicate or delete. |
| **Tasks & routines** | The full task controls (plans, schedules, limits, approvals, receipts), narrowed to the selected Slave. |
| **Boundaries** | Your own deny / ask-first rules, with presets. |
| **Message box** | Chat or Work on its own, Ask first or Full access, options, and a mic (browser speech recognition; words are added to the draft and nothing is sent until you press send). |
| **Starters** | Role presets when adding a Slave (researcher, operations, marketing, support, engineer, analyst, writer, assistant) and eight job templates on an empty conversation. |
| **Audit trail** | Everything, filterable by outcome and by Slave. |

A Slave has a name, a title, a standing role (how it works), the abilities it
may use (or "everything I have"), and a preferred computer. The default Slave is
your existing personal agent: renaming either renames both.

### Scheduling is requested, not offered by default

The message box defaults to **Answer me directly**. Its **Options** hide
**Check in on a schedule** and the interval field until the current message
explicitly asks for scheduling or repetition, such as "Schedule this report"
or "Check competitor prices every day." The owner then selects that mode and
the interval; typing the request alone does not start or choose a schedule.
Clearing the message or changing it to ordinary work resets an interval
selection to chat. The worker start API also rejects interval work without an
explicit scheduling request, before creating any task or conversation entry.
Existing scheduled tasks and the mission scheduler continue unchanged.

## Working on its own, until you stop it

Choosing **Work on its own** starts a *continuous* mission. There is no timer and
no "cycle" in what you see: when a step succeeds it goes straight on to the next
one, and only a failed or empty step gets a short breather before it tries
something different. Nothing in it ends the run except:

* you (**Stop**, pause, cancel, or revoking autopilot),
* an operator kill switch,
* a deadline or a model-spend ceiling **you** set (the default is no ceiling),
* the objective being verifiably complete.

What it does **not** stop for, unlike an interval mission:

* the cycle, action and runtime counts,
* a failure streak, a no-progress streak, or a tripped loop guard. It backs off
  (5 s, doubling to 90 s) and is told to change approach, then resets on the
  first cycle that makes progress.

What does **not** change, because those are protections rather than reasons to
stop thinking:

* what may run without asking is the **access level** below: by default reads
  and drafts run on their own and every write, publish and financial action
  waits for your exact approval; with Full access only the critical things wait;
* a pending approval pauses that task until you decide (the planner is told to
  put such actions last in a cycle);
* the sponsored-beta allowance and the shared platform ceiling still apply. When
  an allowance is used up the Slave sleeps until it resets and says why;
* an unresolved external action still parks the task rather than risk a
  duplicate side effect.

### Ask first or Full access

Each job is started in one of two modes, chosen with the switch beside the
message box (the choice is remembered on the device, never assumed):

| | Ask first (default) | Full access |
| --- | --- | --- |
| Reads, drafts | automatic | automatic |
| Routine writes (browser tasks, saving, calendar, documents, notes) | **ask** | **automatic** |
| Outbound messages and public posts | ask | **ask** |
| Money | ask | **ask** |
| Deletion and admin / system changes | refused | **ask** |
| Reading a password, key or token | never | never |
| Signing in with a login you saved | ask (the browser step) | automatic |

Full access also tells the planner to be bold: act when it has a solid reason,
and when something fails work out why and try another way instead of stopping.

How it is kept safe:

* It is the owner's explicit, recorded choice. Starting a job with Full access
  needs its own confirmation (`acknowledgeFullAccess`), and authorizing an
  existing mission with it needs `acknowledgedFullAccess`, which the authorize
  dialog collects after saying exactly what it means.
* It only applies to autopilot missions, and only while the owner's grant is
  current for that exact contract (`isMissionFullAccessGranted`). Editing the
  mission, changing a ceiling, revoking autopilot, or switching the level all
  withdraw it, and the careful floor applies again immediately. Switching the
  level re-derives the policy instead of carrying the old lists across.
* The policy still runs on every action, and your **Boundaries** still bind a
  worker with Full access (a deny rule beats it), as does an operator kill
  switch.
* Nothing becomes automatic that was not asked for: the careful setting rejects
  any attempt to make writes automatic.

### How it keeps going when nobody is watching

1. **Scheduler chain** (`continuous-chain.ts`). Each scheduler run looks for the
   next continuous wake. If it is within 2 min it schedules one more run for that
   moment with `after()`. A chain only ends after 120 consecutive links that
   found nothing to do, so a Slave that is working is never cut off and a
   spinning chain cannot run forever. Disable with `WORK_CONTINUOUS_CHAIN=off`.
2. **An open workspace** nudges a due, unleased continuous task through the
   normal run endpoint.
3. **The cron and the desktop app** repair any gap.

Starting a task also wakes the scheduler immediately. Because the cron on the
current Vercel plan fires once a day, a Slave on a deployment where the secret
is not configured only advances while a tab or the desktop app is open. Set
`WORK_SCHEDULER_SECRET` (or `CRON_SECRET`).

## When it is blocked, it asks and keeps going

A Slave never parks itself waiting for you. It asks, then carries on with
everything else it can do, and picks up your answer on its next step.

* **Logins.** If a site needs a login it does not have, it first checks the
  vault. If there is none it puts a card above the message box: **Sign up for me**
  (recommended), **Check my credentials**, or **Try another way**, plus *I'll add
  the login myself*. Each question is asked once per task and site.
  * *Sign up* generates a strong password server-side, stores it, and the browser
    fills the registration form.
  * *Check my credentials* is the only thing that lets it search. It then looks
    for that one site in your saved memories and in what you have said to your
    Slaves, and stores what it finds. Saved memories have passwords blanked when
    they are written, and files on your computer are not searched.
  * *Add it myself* sends the password straight to the vault.
* **The vault** (`lib/work/logins/`). Passwords are encrypted at rest with the
  integration key. A model sees `linkedin.com (me@work.com)` and nothing more:
  the browser step writes `{{REARVY_LOGIN_PASSWORD}}` and the engine swaps the
  real value in just before it runs, **only on a page of that login's own site**
  (a `linkedin.com.evil.io` page is refused), then scrubs it from every log,
  receipt and step result. There is no route that returns a password. Delete a
  login with `DELETE /api/work/logins/:id`. A login may also carry an authenticator
  secret, opt-in and acknowledged, so the browser can finish a 6-digit sign-in step;
  see [PERSONAL_AGENT.md](./PERSONAL_AGENT.md).
* **What people say back.** `recordReplyFeedback` keeps each reply and the lesson
  in it ("great product, no users yet"). The planner reads the tally every step.
  When three replies make the same point the Slave raises an **insight** card:
  *Yes, update the work* or *No, keep going as is*. It keeps working either way
  and applies a yes straight away.

Every task has these tools whatever abilities its Slave was given
(`owner-contact`). They are classed read or private-draft, so they never wait
for approval; signing in itself is a browser action and follows the access level.

## A team that grows and prunes itself

The roster is a small team, not a list:

* **Groups, breeding and lessons** (see `coworker-ecosystem*.ts`): Slaves can be
  grouped, two can be bred into a child that inherits only the abilities both
  have and only lessons backed by real successful receipts, and shared lessons
  never carry credentials or grants.
* **Hand-over to the best Slave.** A Slave (or Rearvy chat) can pass work on with
  `handOffToSlave` (missions) or `assignToSlaves` (chat). The recipient is chosen
  by `rankWorkersForWork` from fit (role, title, proven lessons), whether it holds
  the abilities the work needs, its track record (actions taken per cycle) and how
  busy it is. The result is an ordinary task for that Slave under every normal
  gate; a hand-over never carries Full access, never goes straight back to the
  sender, and at most five handed-over tasks may be alive at once so work cannot
  circle. The mission tool is classified `write`, so under Ask first it waits for
  approval and under Full access it runs.
* **Automatic culling.** After a cycle, a Slave whose tasks have each run at least
  three cycles, with one at eight or more, and are all on a streak of eight or
  more cycles that produced nothing is **retired** with a stated reason
  (`assessCull`). Retiring keeps its history and lessons, stops its tasks and
  removes it from its groups; it is not deletion, and the roster shows it under
  "Hidden & retired". Waiting for your approval, being stopped, a used-up
  allowance and provider outages never count against a Slave, and the default
  Slave is never retired. One working task keeps a Slave alive.
* **Its own AI, or several.** Each Slave can list up to three preferred providers
  (NVIDIA, Groq, Mistral, OpenRouter, local). Planning and replies try them in
  order and fall back to Rearvy's automatic routing, so a Slave pinned to one
  provider never stops because that provider is down. The default is automatic.
  Which AI answers never changes what a Slave may do.
* **Rearvy chat offers it.** When a message in the main chat asks for ongoing
  business work ("find me clients", "start promoting my products"), Rearvy asks
  whether to let your Slaves do it. Only if you say yes does it call
  `assignToSlaves`, which starts the best-suited Slave under Ask first (chat can
  never start Full access). Questions and chit-chat are left alone.

## Boundaries

A rule is `deny` or `require_approval` and matches on any of: tool names (`*`
wildcards, `server/operation` for connector actions), ability, risk class, site,
shell command pattern, folder or file prefix, and which Slaves it covers. All
the groups a rule fills in must match. A rule that fills in none is refused.

* Boundaries run **after** the mission contract and the platform safety floor
  and can only tighten: a boundary can never turn an approval into an allow.
* They are read once per cycle and applied to every action, including one that
  was waiting for approval when the rule was added.
* **Fail closed.** If your rules cannot be read, the cycle's actions are refused
  with that reason; an unreadable rule that exists is never read as "no rules".
* Matching is linear in input size (no regular expressions), and paths are
  resolved before comparing so `/work/../etc` is judged as `/etc`.

## Audit trail

Read from the existing immutable action receipts, which are written before an
action runs and finalised after, so the trail cannot show an action that was not
recorded. A refusal always lists the reasons, so "why did it stop?" has an answer
on the page. Tenant isolation is enforced when each receipt is read, not only in
the query.

## API

| Route | Purpose |
| --- | --- |
| `GET/POST /api/work/coworkers` | List (with the ability catalogue) or add. |
| `GET/PATCH/DELETE /api/work/coworkers/:id` | Read; edit with `expectedVersion`, or `{ action: pin｜unpin｜hide｜unhide｜duplicate }`; delete. |
| `POST /api/work/coworkers/:id/start` | Hand it a job: `{ instruction, mode, acknowledgeContinuous, ... }`. Creates and authorizes the mission through the same gates as the task form. |
| `GET /api/work/agent/conversation?coworkerId=` | That Slave's timeline. |
| `GET/PUT /api/work/boundaries` | Read, or replace with `expectedVersion`. |
| `GET /api/work/audit?coworkerId=` | The audit trail. |
| `GET /api/work/owner-questions?coworkerId=` | Open questions a Slave has put to you. |
| `POST /api/work/owner-questions/:id` | Answer with `{ optionId }` or `{ dismiss: true }`. |
| `GET/POST /api/work/logins`, `DELETE /api/work/logins/:id` | Saved logins (site and username only; a password goes in, never out). |

Collections `work_coworkers`, `work_boundaries`, `work_owner_questions`, `work_logins` and
`work_feedback` are server-only in
`firestore.rules`. No new composite indexes are needed.

## What was not ported from OpenBot, and why

* **Bring your own AG-UI agent.** A remote agent would act outside Rearvy's
  approval and boundary checks unless every tool call routed back through a
  gateway. That needs its own design (SSRF-safe endpoint validation, encrypted
  credentials, a callback gateway) rather than a chat-only proxy.
* **A private computer per Slave.** The cloud computer is one per account (a
  Vercel Sandbox with a lease), shared by all of an owner's Slaves, and the panel
  says so. Per-Slave containers need a supervisor the platform does not have.
* **CEL policies.** Boundaries are declarative rules instead, to avoid a policy
  language and its evaluation risk.
* **Generative UI components and the in-browser playground, SAML/OIDC and people
  administration, Postgres, and the Intelligence thread store.** Rearvy has its own
  auth, Firestore and chat rendering; none of these were reimplemented.
* **One conversation per Slave** rather than many channels per coworker.

## Verification

```bash
npm --prefix website run typecheck
npm --prefix website run lint
npm --prefix website test
npm run test:rules   # needs JDK 21+; exits 0 with a SKIP line on older JDKs
```

New tests cover the continuous engine end to end against the real scheduler and
runtime, the wake chain, the roster store, starting work, boundaries (including a
real cycle stopped by a rule), the audit feed and the status logic.

`npm run test:rules` was **not** run where this was built (JDK 17), so the new
server-only rules for `work_coworkers` and `work_boundaries` have not been
exercised on the emulator. Run it with JDK 21 before deploying
`firestore.rules`.
