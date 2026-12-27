# Rearvy Ongoing Agent — Free Beta

Rearvy gives each user **one personal agent** that works through the existing
mission engine. Its tasks are missions ([Autonomous Mission Engine](./AUTONOMOUS_MISSION_ENGINE.md)),
so plans, leases, approvals, receipts, and kill switches are unchanged. The free
beta is funded by Rearvy, is invite-only, and is bounded by a per-user monthly
allowance and one shared platform ceiling.

This document covers the current safety, entitlement, agent conversation, and
computer paths. Timed wakes, additional channels, phone-specific features, and
SMS remain later delivery steps.

## What a user gets

Per user, per UTC calendar month:

| Allowance | Limit |
| --- | --- |
| Background AI runs (task cycles and plan drafts) | 30 |
| Cloud-browser time | 15 minutes |
| Cloud-coding time | 10 minutes |
| Active schedules at once | 5 |

Also: one agent per account, one running task at a time, and any number of
tasks under that agent up to 25 unfinished ones. Interactive chat limits are
separate and unchanged. Nothing is charged to the user; when an allowance or
the shared budget is used up, work pauses and says why. Reviewing, pausing,
exporting, and resetting are never blocked by a limit.

Only the background-run counter is wired to a code path today. The browser and
coding counters exist in the ledger and are reserved by the same call once the
cloud-browser and cloud-coding steps ship.

## Who is entitled

`resolveAgentEntitlement` (`website/src/lib/work/agent/agent-entitlement.ts`)
decides from server state only:

| Tier | Who | Effect |
| --- | --- | --- |
| `paid` | Account on the Pro plan | Not drawn from the sponsored pool. Keeps per-mission budgets and two concurrent tasks. The safety floor still applies. |
| `beta` | Active document in `work_agent_invites/{uid}` | Sponsored: metered against the allowance and the platform ceiling, one running task, five schedules. |
| `none` | Everyone else, a closed program, or an unreadable entitlement | No new work starts. Existing tasks stay reviewable, pausable, and deletable. |

An entitlement read that fails returns `none` (`entitlement_unavailable`, HTTP
503): it never falls back to a permissive tier. Set `AGENT_BETA_ENABLED=off` to
close the sponsored program to new work without touching invites.

> **Assumption to confirm:** paying accounts are treated as `paid` rather than
> being counted against the sponsored allowance. If Pro should share the free
> allowance instead, change `resolveAgentEntitlement`.

## The platform ceiling

`AGENT_PLATFORM_MONTHLY_CEILING_CENTS` is capped in code at **10,000 cents
($100) per UTC month**. The environment can lower it for a pilot but never
raise it. Every reservation adds its worst-case cost to `work_platform_usage/{YYYY-MM}`
in the same transaction that checks it, so the ceiling cannot be exceeded by
racing claims.

Worst-case unit prices are conservative launch defaults until the internal cost
pilot replaces them with measured figures:

| Variable | Default | Meaning |
| --- | --- | --- |
| `AGENT_RUN_COST_CENTS` | 20 | Reserved per background run |
| `AGENT_BROWSER_MINUTE_COST_CENTS` | 2 | Per cloud-browser minute |
| `AGENT_CODING_MINUTE_COST_CENTS` | 3 | Per cloud-coding minute |

A zero, negative, or non-numeric value falls back to the default, never to
free. At the defaults one user's whole allowance costs at most **660 cents**, so
the ceiling covers **15** invitees. `POST /api/work/agent/beta` refuses an
invite beyond `floor(ceiling / worst-case-per-user)`, so the beta cannot open
wider than the budget can bear. Replace the unit prices with pilot-measured
ones to change that number.

## How usage is accounted

`agent-usage-ledger.ts` reserves before work starts and settles after.

1. **Reserve** (`reserved`): in one transaction, check the user's month
   allowance and the platform ceiling, then write the reservation, the user's
   counter, and the platform counter. A reservation key makes this idempotent:
   the same key returns the original outcome.
2. **Commit** (`committed`): the provider was called and the charge stands. The
   cycle claim reserves; `startCycle` commits in the transaction that flips the
   cycle to `running`, so "running" and "charged" cannot disagree and a
   redelivered event does not charge again.
3. **Release** (`released`): the provider was never reached, so the charge is
   refunded to the user and the platform. Only a `reserved` entry can be
   released; a spent run cannot be refunded.

Releases happen when a cycle fails to queue, when it is paused, canceled, or
its contract edited before it starts, and when `startCycle` skips it. A crash
that leaves a reservation open only over-counts. `sweepStaleAgentReservations`,
run by the scheduler, settles anything older than 15 minutes: a cycle that
never started is refunded, everything else is committed.

Plan drafting counts as one run (`plan:<planId>:<claimId>` key). It is refunded
only if it fails before the provider is reached.

Refusals return HTTP 429 with a stable `code` (`monthly_limit`, `platform_ceiling`,
`schedule_limit`, `task_limit`) or 403 (`not_invited`, `program_closed`), the
user-facing message, and, for a monthly limit, `resetsAt`. A **scheduled** wake
that is refused does not run: the task stays active, records the reason in
`last_error`, and sleeps until the month resets (monthly limit), an hour
(platform ceiling), 15 minutes (entitlement unreadable), or six hours (not
invited). A **manual** run only reports the refusal and leaves the schedule
alone.

The platform document is a single hot spot. That is fine while claims are
processed one after another by the scheduler, but it will need sharded counters
before hundreds of claims per second. Under racing claims the emulator test
shows contended transactions can abort after their retries; the caller sees an
error and nothing is charged.

## The safety floor

`applyAgentSafetyFloor` (`agent-action-floor.ts`) wraps
`evaluateMissionActionPolicy`, the single place every action is judged, so it
holds for manual runs, scheduled wakes, retried deliveries, resumed approvals,
autopilot, and missions whose stored policy predates it. It only ever tightens:

- `write`, `publish` (outbound messages, public posts), and `financial` actions
  need the owner's **exact** approval of that payload, even if a contract or a
  stored policy says `allow`.
- `destructive`, `credential`, and `admin` actions are never run by the agent.
- **Autopilot** now means "keep working between check-ins": reads and drafts
  run on their own, everything above still waits for approval. A newly submitted
  autopilot policy that asks for automatic writes is rejected; an autopilot
  mission saved earlier loads with those automatic writes withdrawn.
- **Full access** is the one exception, and only the owner can choose it: for an
  autopilot mission whose owner confirmed it, routine `write` actions run on
  their own while `publish`, `financial`, `destructive` and `admin` ask for exact
  approval and `credential` stays denied. The floor applies it only while that
  confirmation is current for the exact contract. See [Slaves](./SLAVES.md).

The scheduling tool in chat (`scheduleMonitor`) goes through the same entitlement,
task-cap, and schedule gates as the API.

## Operating the beta

Invite, revoke, and report (Rearvy admins only, `REARVY_ADMIN_UIDS` or the
`admin` claim):

```bash
# report: shared spend this month, unit prices, worst-case per user, invite capacity
curl -H "Authorization: Bearer $ID_TOKEN" https://<host>/api/work/agent/beta

# invite by uid or email; revoke the same way
curl -X POST -H "Authorization: Bearer $ID_TOKEN" -H "Content-Type: application/json" \
  -d '{"action":"invite","email":"person@example.com"}' https://<host>/api/work/agent/beta
```

Users read their own allowance from `GET /api/work/agent/usage` (tier, used,
remaining, reset time, and whether the shared budget is exhausted; never
platform-wide figures).

An authenticated user can load their personal agent profile with
`GET /api/work/agent/profile` and change its name with `PATCH` containing
`name` and `expectedVersion`. The name is owner-scoped, length-bounded, and
version-checked; a stale tab receives HTTP 409. The existing Autonomous Agent
page provides this edit. It does not change the agent's permissions or launch
work. The page now puts a conversation above task controls. It reads owner-scoped
messages and recorded cycle updates from `GET /api/work/agent/conversation`.
Messages sent to a selected task are stored as notes for that task's current
contract version; the next plan may consider them within its approved scope.
General conversation and model replies cannot execute tools or change access.
Cycle completion, failure, and approval needs create notification-center alerts,
with push sent only when the user opted in. The page refreshes visible updates
and approval cards every 20 seconds.

The conversation's **Set up task** control prefills the existing task form from
the user's request, with an hourly adaptive autopilot task and zero external
spending. The owner reviews access and limits before saving and authorizing it.
**Notify me on this device** registers push through the authenticated token API.
The work-agent mute is transactional and preserves quiet hours and other
notification preferences. Web/desktop pushes display once through the worker;
native tokens keep FCM display. Sign-out attempts device-token revocation.
See [notification setup](./AUTONOMOUS_MISSION_ENGINE.md#conversation-and-work-updates)
for the Firebase Web Push certificate and browser permission requirements.

Deleting an individual mission now also removes its attached conversation
messages and owner-scoped memories,
procedure records, browser session records, and generated mission artifacts.
It first records a terminal deletion fence to prevent new cycle claims, and a
failed cleanup can be retried. It still refuses deletion while a live worker
holds the mission lease. This is an individual mission deletion path, not the
complete account-level Reset.
Deploy the new owner-and-mission Firestore composite indexes in
`firestore.indexes.json` before releasing this deletion path to production.
The conversation's Firestore collection is server-only; deploy its timeline,
steering, and deletion indexes before using it in production.

The scheduler (`/api/internal/work/scheduler/run`) also settles stale
reservations and reports `agentUsage` in its response.

All new collections (`work_agents`, `work_agent_invites`, `work_agent_usage`,
`work_agent_usage_reservations`, `work_platform_usage`) are server-only in
`firestore.rules`; clients cannot read or write them.

## The agent's computer

Every agent can use two kinds of computer, and the work decides which
(`website/src/lib/work/agent/computer/`):

| Work | Runs on | Why |
| --- | --- | --- |
| Code, scripts, data processing, builds | The **cloud computer**: a 1-vCPU Vercel Sandbox microVM per user, kept as a named persistent sandbox | Isolated. It holds none of the user's accounts and can reach only package registries and GitHub, so it is safe to run anything on. |
| The user's own files, installed apps, logged-in browser | The **user's PC** through Rearvy Desktop (existing paired-device path and Agent S, both off by default) | Only place those things exist, and it costs Rearvy nothing. |

The router (`computer-router.ts`) never lets the PC become a silent fallback for
code: if cloud time runs out it *suggests* the PC and waits for the owner.

Cloud computer behaviour:

- **Tools:** `computerStatus`, `computerRun`, `computerWriteFile`,
  `computerReadFile`, `computerListFiles`, under the `cloud-computer` ability.
  They are registered only when the computer is available, so a model is never
  offered one that would always refuse. In missions they are classified `read`
  (status, read, list) and `draft` (run, write): private and isolated, so the
  agent can use them unattended and the owner reviews what they produce.
- **Metered:** each call reserves at most 60 seconds plus 30 for boot and stop
  from the `coding_seconds` allowance and the shared ceiling, then settles to
  the wall-clock seconds actually used. The free beta gets 10 minutes a month;
  paying accounts get 60. A failed start is refunded.
- **Stopped after every call**, so nothing keeps running or billing. Files
  survive on the saved sandbox; the next call resumes it.
- **One session per user** at a time (a lease in `work_agent_computer_leases`),
  so two requests cannot stop each other's machine. A crashed call's lease
  expires on its own.
- **Bounded:** commands stop at 60 seconds, output at 20,000 characters, files
  at 2 MB, paths must stay in `/vercel/sandbox`.
- **Network:** an allow-list of npm, PyPI, and GitHub hosts, with private and
  metadata ranges denied. The policy is re-applied every time the machine opens.
  The provider filters by TLS server name, so plain-HTTP egress to arbitrary
  hosts is not blocked by the domain list; the monthly time cap is what bounds
  that risk, and it should be tested on a real sandbox before the beta opens.
- **Off by default.** Set `AGENT_COMPUTER_ENABLED=true`. On Vercel it
  authenticates itself; elsewhere set `VERCEL_TOKEN`, `VERCEL_TEAM_ID`, and
  `VERCEL_PROJECT_ID`.

`GET /api/work/agent/computer` returns the status (cloud time left, whether a
paired PC is online, and where each kind of work would run).
`DELETE /api/work/agent/computer` deletes the computer and its files; it needs
no entitlement, so an owner can always clear their data. A PC counts as online
if its last check-in was within five minutes; that window is an assumption, so
confirm it against Rearvy Desktop's real heartbeat interval.

## Verification

```bash
npm run typecheck
npm --prefix website test
npm run test:rules          # Firestore rules; needs JDK 21+ (see below)
npm run test:agent-ledger   # ledger against the Firestore emulator; needs JDK 21+
```

`test:rules` exits 0 with a `SKIP` line when the JDK is older than 21, which
reads as a pass; confirm the output ends with `N/N rules checks passed`.
`test:agent-ledger` fails instead of skipping. Point either at a JDK 21 with
`FIRESTORE_EMULATOR_JAVA_HOME`.

Conversation and notification validation on 2026-09-30: `npm run check:active`
passed lint, typecheck, 1,891 website unit tests (one additional test skipped),
five server tests, 185 desktop tests, six API smoke tests, four deployment-config
tests, and nine release tests. Firestore isolation completed **131/131** checks
on the emulator using an existing JDK 21. Live unauthenticated conversation,
notification-preference, and device-removal requests returned HTTP 401. The
browser reached the sign-in page; signed-in conversation, provider replies,
and actual device push delivery still require an authenticated qualification run.
The final notification teardown and reply recovery checks also passed in the
44-test focused suite; sign-out has a two-second cleanup limit so network
failures cannot leave the user waiting indefinitely.

The emulator run proves, on real transactions: racing reservations never exceed
the allowance, a duplicated key charges once, many users racing for a small
shared ceiling cannot overspend it, a refund frees exactly what was reserved
once, and ten workers racing for one mission produce one cycle and one charge.

## Email, app suggestions and the phone app (built 2026-10-13; never run live)

**Email as a channel.** Message your agent from your own email address.
`website/src/lib/work/email-channel.ts` and the `email` adapter in `lib/work/channels.ts`.
- Environment: `RESEND_API_KEY` and `AGENT_EMAIL_FROM` (the address people write to, which is also where replies are sent from) and `AGENT_EMAIL_WEBHOOK_SECRET`.
- Inbound: point your mail forwarder at `POST /api/work/webhooks/email`. It accepts a Resend `email.received` event or a plain JSON forwarder (`from`, `subject`, `text`, `message_id`). The request must be signed: Svix headers (Resend) or `x-rearvy-signature` = hex HMAC-SHA256 of the body with the same secret. **The body text must be in the payload**; Resend's own event may carry only an id, in which case use a forwarder (for example a Cloudflare Email Worker) that posts the text.
- Email is easy to forge, so mail is read only when the forwarder vouches for the sender (`authenticated: true`, DMARC pass, or SPF and DKIM pass). Anything else is dropped, never answered.
- Linking works like the other channels: Settings, Accounts, "Message your agent", Link, then email the code to the agent address from the address you want to use. Quoted history and signatures are stripped from replies.

**Suggestions from your apps (opt-in).** Settings, Accounts, "Suggestions from your apps".
- Off until the owner turns it on. Every few hours (never more often than every 3 hours per account, and not in the owner's quiet hours, default 21:00-08:00 in their time zone) the scheduler reads the synced Gmail messages from the last 3 days and the next 24 hours of Calendar.
- Plain rules, no model: a message from someone else, 6-72 hours old, asking a question or making a request, with no reply from the owner in the thread; and a meeting with other people, 2-24 hours away, whose event has no agenda.
- Each is a deduplicated assistant alert with a reason, what was checked, and a link to the source (the island's Review/Start/Dismiss and its dismiss memory already apply). At most 2 per review and 5 per local day. It never sends or changes anything.
- Code: `lib/work/agent/agent-review.ts` (rules), `agent-review-runner.ts`, `agent-review-runtime.ts`, `GET/PUT /api/work/agent/reviews`, run from `/api/internal/work/scheduler/run`.

**Phone app (PWA).** `public/site.webmanifest` adds a share target (`/share`, GET: title, text, link), and shortcuts for New chat and Meetings. Sharing to Rearvy opens a new chat with the shared text or link as a draft; nothing is sent. Signed-out visitors sign in first and return. `public/rearvy-sw.js` stays network-first and only shows `/offline.html` when a page load fails. Settings, "This device" shows an install button and which phone features work (share, files, camera, microphone, location, notifications), with a fallback line for each. On iPhone, install is Share, Add to Home Screen, and push only works after that.
- **Not built:** sharing files into Rearvy (needs a service worker handoff into the chat composer). Camera and microphone are used by existing chat features.

## Not yet covered

Still open: the cloud browser and coding tasks, sharing files to the phone app,
and two-way SMS. An
internal cost pilot must replace the default unit prices with measured worst-case
costs before invites open.
