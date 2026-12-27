# Business accounts, employee sign-in and the Work Twin assistant

Status: built and unit-tested, never run live: platform admin console, owner invites, employee invites, disable/enable, access guard, spending-cap rules and the owner cap API. Planned: spend metering, assistants, capture, phone.

Rearvy is enterprise only. Accounts are created by the Rearvy team, never by public signup.

## Account chain

```
Platform admin (Rearvy team)  -> creates a Business and issues an owner invite
Owner                         -> accepts the invite, then invites employees
Employee                      -> accepts an invite, chooses an employee name and password
```

- Roles: `owner` and `employee`. One business per person. No SSO.
- Every sign-in account is created from a one-time invite. The admin or owner never sees the final password.

## Sign-in

A member signs in with one string, `<business-id>-<employee-name>` (for example `acme-co-sara`), plus a password.

- Business ID: 3 to 32 characters, lowercase letters, numbers and single hyphens, immutable, with a reserved-word list (`rearvy`, `admin`, `support`, ...).
- Employee name: 2 to 32 characters, lowercase letters, numbers, dots and underscores. **No hyphens**, so the **last hyphen** always separates the two parts.
- Firebase Auth stores each member as an email/password account with a hidden email, `<employee>@<business-id>.members.rearvy.com`. The login form derives it; members never see it. Password-reset mail is not offered for business sign-ins: the owner issues a new invite.
- Custom claims `{ businessId, role }` are set when the invite is accepted. Authorization must read the claims server-side, never the username.
- Everyone else (existing individual accounts) still signs in with their email.

## Invites

- 256-bit random token, shown once, stored only as a SHA-256 hash (the hash is the document ID).
- Valid 72 hours, single use. Issuing a new owner invite revokes the previous pending one.
- Every failure for a bad, expired, revoked or used token returns the same message.
- Accepting an invite consumes it and creates the member in one Firestore transaction. If creating the sign-in account then fails, the invite is restored.

## Data (server-only; client rules deny everything)

| Collection | Contents |
|---|---|
| `account_businesses/{businessId}` | name, status, `platformCeilingUsdMonthly`, timestamps |
| `account_members/{businessId__employee}` | uid, role, status |
| `account_invites/{sha256(token)}` | businessId, role, status, expiry, consumedBy |

Code: `website/src/lib/business-accounts/` (`ids.ts`, `invite-token.ts`, `service.ts`, `firestore-store.ts`, `runtime.ts`).
Routes: `POST/GET /api/admin/businesses`, `POST /api/admin/businesses/[id]/owner-invite`, `POST /api/auth/invite/accept`.
UI: admin console "Business Accounts" tab, `/invite/[token]`, and the existing login form (now accepts a business sign-in).
Every admin action is written to `audit_logs` (category `business_accounts`).

## Team management (built)

- Owner page `/team` (reachable by URL; no sidebar entry yet): invite employees, revoke pending invites, disable or enable people.
- `requireBusinessMember(request, { role })` verifies the Firebase token **with revocation checked**, then confirms the stored member is active, the stored role matches the claim, and the business is active. Disabling a member revokes their sessions and takes effect at once.
- Routes: `GET /api/business-accounts/team`, `POST/DELETE .../team/invites`, `PATCH .../team/members`, `GET/PUT /api/business-accounts/caps`.
- The owner cannot be disabled and no one can disable themselves. Invite IDs are token hashes: they can revoke an invite but never redeem one.

## Spending caps (built: rules, owner API and screen, ledger and guard; only distillation spends so far)

- The platform admin sets a per-business **ceiling** (`platformCeilingUsdMonthly`, built). The owner can never set a cap above it.
- The owner sets a monthly money cap for the business and for each assistant, plus optional per-resource limits (model spend, phone minutes, SMS, outbound calls per day).
- 80%: notify the owner (in-app, or WhatsApp/Telegram when away). 100%: paid actions stop, the assistant says why, and only the owner can raise the limit.
- **Platform kill switch (built):** one flag, set only from the admin console's Business Accounts tab (`PUT /api/admin/kill-switch`), stops every paid action for every business at once: all charges are refused (refunds still pass), inbound calls are not answered and calls in progress end. It sits in front of the spend guard (`lib/platform/kill-switch.ts`), is cached for a few seconds, and if the switch cannot be read, spending is treated as paused. Stored in the server-only `platform_settings` collection.

## Work Twin assistant (reassign/share/combine/archive/delete logic built; nothing else)

`lib/business-accounts/assistants.ts` holds the tested owner operations (pure functions), plus `assistant-service.ts` (owner-only, member-validated, audited) and a Firestore store for `account_assistants` and `account_assistant_snapshots` (deny-all rules, emulator-tested, 259/259). Routes: `GET /api/business-accounts/assistants`, `POST .../assistants/[id]` (name, reassign, share, unshare, archive, restore, delete), `POST .../assistants/combine` (combine, or undo with `undoSnapshotId`). Accepting an invite also creates the new member's unnamed assistant (best effort). UI: `/assistant` (`components/team/assistants-panel.tsx`): everyone gets the "Hi, I'm your assistant. Name me to begin." prompt; the owner also gets share, reassign, archive, restore, delete (typed name) and combine with undo. Not yet viewed in a browser and not linked from any menu: reassign, share/unshare, archive/restore, delete (archived only, name typed), and combine (playbooks merged by title with conflicts left for the owner, memory deduplicated, styles blended, source archived, 30-day undo that refuses if the merged assistant changed since).


- Each employee and the owner get a personal AI assistant, like Maria. The employee names it ("Hi, I'm your assistant, name me to begin") and can rename it. It is always labeled as an AI to clients and coworkers.
- It learns from the employee's files and app timeline while helping them. Capture is enabled by the business, with notice acknowledged at first login, a visible indicator, and a pause control.
- Sensitive data is redacted on-device. The AI keeps practical playbooks and memory; raw captures are deleted once distilled. Owner and employee can see playbooks and the audit trail, never raw captures.
- Autonomy ramps per task: shadow, suggest, act-with-review, autonomous. Signing important documents and significant payments always need the owner's approval, even when the assistant predicts a yes.
- Owner-only operations: **reassign** (assistant and its knowledge move to another person), **share** (several people, actions labeled per person), **combine** (merge playbooks and memory, blended style, 30-day undo snapshot), **remove** (archive, or delete with typed confirmation).
- Customer-facing tone has a ceiling that defaults to professional; the business can raise it.

## Seeing and controlling what was learned (built; never opened in a browser)

- **Playbook viewer:** on `/assistant`, everyone who uses an assistant (and the owner) can open "What it learned": the routines it follows and what it remembers, each with **Forget**, and a "To decide" list where two versions of the same routine can be settled with **Keep current** or **Use new**. Routes: `GET /api/business-accounts/assistants/[id]` and the actions `resolveConflict`, `removePlaybook`, `removeMemory`.
- **Per-assistant limit:** the owner can set each assistant's own monthly limit (`setCaps`), never above the business cap in force. The business spending section also has the per-resource limits (phone minutes a month, texts a month, calls out a day).
- **What has been recorded about me:** each person can view, and delete in one click, the masked activity waiting on the server (`/api/business-accounts/capture/mine`). Only that person can read it, not even the owner.
- **Activity trail:** a plain-language list of what happened in the business (`/api/business-accounts/audit`): the owner sees the whole business, an employee only what they did themselves, never any message or call content. Every audit event now carries its business ID so a business's trail can be read back.

## Capture core (built: rules only; the desktop collector is not built)

`website/src/lib/capture/` holds the tested rules the desktop app will apply before anything is stored:
- `policy.ts`: capture runs only if the business enabled it, the person acknowledged the current notice version, it is not paused, and the app is not excluded. Password managers, banking and personal chat apps are always excluded; businesses and people can add their own. An unidentifiable app is never captured.
- `redact.ts`: on-device masking of card numbers (Luhn-checked), SSNs, passwords, tokens, API keys, private keys, URL credentials; file paths lose the account name and private folders or secret-looking files lose the file name; window titles are masked and shortened.
- `retention.ts`: raw events are deleted once distilled, and never kept longer than 72 hours.

### Collector (built, app-focus only; never run on a real desktop)

- **Server settings:** `GET/POST /api/business-accounts/capture`. The owner turns capture on or off (enabling stamps the current notice version); each person acknowledges the notice, pauses (up to 24 hours), resumes, and keeps their own excluded apps.
- **Desktop:** `desktop-app/lib/work-capture-rules.cjs` (on-device copy of the rules above, tested against the same cases; change both together), `work-capture-store.cjs` (local JSONL buffer, pruned once distilled or after 72 hours), `work-timeline.cjs` (watches the foreground window with one long-lived PowerShell process, only while settings allow capture), `work-capture-settings.cjs` (validates pushed settings; anything malformed means no capture). IPC: `desktop:work-capture:set-settings` and `:status`, trusted origins only.
- **Consent guarantees:** a window is recorded only if capture was allowed when it came into focus and still is when it leaves, so time before the person acknowledged is never recorded retroactively and pausing drops the current stretch. Turning capture off, or signing out, clears the buffer and stops the watcher.
- **Renderer:** `components/team/work-capture-gate.tsx`, mounted in the dashboard layout, desktop only. It syncs settings every minute and on focus, shows the notice dialog until acknowledged, and a visible "Learning is on / paused" chip with a pause button.

### Upload (built)

The signed-in page (which holds the session token) takes pending events from the desktop (`workCapture.peek`), uploads them to `POST /api/business-accounts/capture/events`, and confirms the IDs the server finished with (`workCapture.done`); only then are they deleted locally, so a failed upload loses nothing and retries. The server (`lib/capture/ingest.ts`) re-applies consent (business enabled, notice acknowledged; events from before a pause stay valid), re-masks titles, re-checks excluded apps, bounds every field and the batch size (200), and stores idempotently in the server-only `account_capture_events` collection (document ID is member + device event ID).

### Distillation (built, never run against a real model)

`GET /api/internal/capture/distill` (scheduler secret; daily cron at 03:00 in `vercel.json`) runs `runDistillationPass`:
- Events are summarized in plain code (`summarize.ts`: minutes per app, top masked titles, app-to-app transitions, minutes by hour), so the model sees a few hundred tokens, never raw events.
- The model (task `workflow_reasoning`, cost tier `low`, 45 s limit, via the existing router) must return JSON with `assumptions[]`, `confidence_score`, up to 8 playbooks and 10 memory notes, validated with zod. Below 0.5 confidence, invalid output or a model failure means the answer is discarded and nothing is consumed. Fewer than 20 minutes of activity skips the model call entirely.
- A confident answer merges into the person's first active assistant: playbooks by title (a same-titled playbook with different content becomes a conflict for the owner), memory deduplicated. The summarized events are then deleted.
- Events older than 72 hours are always deleted; events of a disabled person, or in a business with capture off, are deleted without any model call.

### File activity (built; never run on a real desktop)

Opt-in per folder. `desktop-app/lib/work-files.cjs` watches only folders the person picks in a native dialog (up to 10); the list is stored on that computer (`work-capture/folders.json`) and never uploaded. A drive root, system or tooling folders (AppData, node_modules, .git, .ssh, ...), missing folders, temporary and hidden files are never watched or recorded. It records only a masked, profile-relative path and a time (never contents), at most once a minute per file and at most 60 events a minute, and only while the same consent rules as the app timeline allow it. The server accepts `file_activity` events, re-masks the path and rejects private-looking ones; the summary shows the model the busiest folders and file types, never individual paths. The capture chip has "Choose folders" and "Clear". Changing what is collected bumped the notice version to 2, so everyone must re-acknowledge it.

## Sales and Support phone layer (logic built; no calls have ever been placed)

`website/src/lib/phone/`:
- `compliance.ts`: the outbound gate. Only countries with built-in rules (India, US, UK) can be called, and only if the business enabled them; calls start only within the recipient's local hours (India 9:00-21:00, US and UK 8:00-21:00); marketing calls need prior consent and a do-not-call register check that came back clean (unchecked counts as a no); a lawful call below 0.7 confidence waits for the owner's approval; owner approval never overrides the legal checks. Every call opens with a disclosure line saying it is an AI (and that it is recorded, when it is). These are a conservative starting policy and need legal review per country before real use.
- `cost.ts`: per-call cost estimate (carrier plus about $0.03/min for the voice loop) and the spend request charged to the caps (dollars, phone minutes, one outbound call).
- `provider.ts` / `plivo.ts`: carrier interface and the Plivo implementation, written against Plivo's documented REST API (Basic auth; number search, rent, release; place call) and tested only against a fake `fetch`. India numbers need an accepted Plivo compliance application before they can be rented.
- `service.ts`: `placeOutboundCall` runs compliance, then the spend caps, then the carrier, and refunds the charge if the carrier fails. It never throws and always says what happened.

Also built (logic only, in-memory tested):
- `contacts.ts`: consent records (with source and where the proof is kept) and opt-outs. An opt-out takes effect at once, voids earlier consent, and cannot be undone by the business. A national do-not-call register can be plugged in; none is wired, so it reports "unchecked", which the gate treats as a no for marketing calls.
- `numbers.ts`: renting and releasing numbers through the carrier, charged to the caps (refunded if the carrier refuses), at most one number per assistant, and only in countries the platform admin enabled for the business (`phoneCountries`, the place each country's legal review is recorded). The monthly rental is charged once at purchase; recurring monthly renewals are not metered yet.
- `approvals.ts`: calls the assistant is unsure about wait up to 24 hours for the owner. Approving runs the call through the full compliance gate again with fresh facts (recipient hour, consent, opt-outs), so approval never skips a legal check.

Storage and API (built; never run live): deny-all collections `account_phone_numbers`, `account_phone_consents`, `account_phone_opt_outs`, `account_phone_call_requests` (emulator-tested), and routes under `/api/business-accounts/phone/`: `numbers` (list, rent, release, assign; owner only), `contacts` (record consent, owner only; record an opt-out, any member), `approvals` (list, approve or reject; owner only). The platform admin enables countries per business with `PUT /api/admin/businesses/[id]/phone` (nothing is on by default). Set `PLIVO_AUTH_ID` and `PLIVO_AUTH_TOKEN`; without them the phone routes answer 503 "not set up". Approving a queued call re-reads consent and opt-outs and works out the recipient's local time on the server (`time.ts`): for the US every zone must be inside calling hours, so a US call is only allowed in a window of about 18:00 to 01:00 UTC.

Also built since:
- **Call-waiting alert:** the owner gets one alert (notification center plus push) when a call is queued for approval.
- **Monthly rental metering:** each number's rental is charged every month; a number the business cannot afford is marked unpaid and unusable (never auto-released) and retried on the next pass. One daily cron (`/api/internal/daily`, 03:00 UTC) runs both the distillation pass and the rental renewals, so it needs only one cron slot.
- **SMS (`sms.ts`):** US and UK only. India is not offered because Plivo no longer supports domestic India SMS (messages to India would go over international routes); India texting needs an Indian carrier first. Texts pass a compliance gate (enabled country, recipient hours, marketing consent and do-not-call check, US 10DLC campaign registered, length), marketing texts always end with "Reply STOP to opt out.", spend is charged to the caps first and refunded if the carrier fails, and a text STOP opts the sender out of all texts and calls. `POST /api/phone/plivo/sms` receives inbound texts and rejects anything without a valid Plivo V3 signature (`plivo-signature.ts`, built to Plivo's documented scheme; set `NEXT_PUBLIC_APP_URL` to the public origin and give Plivo exactly that URL). Replies to STOP and HELP are sent automatically; other inbound texts are acknowledged but not read by any assistant yet.

- **Voice conversations (built; never run on a real call):** a turn-by-turn loop over Plivo's webhooks (`GetInput` with speech recognition), chosen over real-time audio streaming because it needs no WebSocket server and is fully testable. Latency per turn is therefore a few seconds, and this is the first thing to judge on a real call. `conversation.ts` fixes the safety behaviour in code, never left to the model: every call opens by saying it is an AI (and that it is recorded, if it is); asked "are you a robot or a person", it says it is an AI; "stop calling me" ends the call and records an opt-out that blocks all later calls and texts; "let me speak to a person" ends the call and alerts the owner to call back; silence, turn (14) and time (6 min) limits end the call politely; a model failure ends it and alerts the owner. The model (fast, low-cost, 7 s limit) only writes the in-between replies, as validated JSON. `call-flow.ts` runs this against storage (`account_phone_calls`, transcripts deleted after 7 days by the daily job). Routes, all refusing anything without a valid Plivo signature: `POST /api/phone/plivo/voice/answer` (outbound answered; only talks if it reached the number we were authorised to call), `.../voice/turn`, and `.../voice/inbound` (the Answer URL to give each business number; a released, unpaid or assistant-less number is not answered).
- **Requesting a call:** `POST /api/business-accounts/phone/calls` ({assistantId, to, purpose, objective}). The owner's request is placed directly, an employee's waits for the owner's approval; both go through the full compliance gate and spending caps.

Setup for Plivo: set `PLIVO_AUTH_ID`, `PLIVO_AUTH_TOKEN` and `NEXT_PUBLIC_APP_URL` (the public origin; signatures are computed over URLs built from it). In the Plivo console set each business number's Answer URL to `<origin>/api/phone/plivo/voice/inbound` and its message URL to `<origin>/api/phone/plivo/sms`.

Not built: call recording (calls are never recorded; the recording notice path exists but is off), WhatsApp, an Indian-carrier path for SMS and calls, a real do-not-call register lookup, an assistant that decides by itself to call or text (today a person requests it), and an assistant that places calls on its own initiative.

The Phone page also has a "Make a call" form (pick an assistant, number, kind of call and what it is about) and a "Recent calls" list where the owner can read each transcript (`GET /api/business-accounts/phone/history`, owner only, deleted after 7 days).

Screens (built; never opened in a browser): the admin console's Business Accounts tab has a per-business "Phone calling" country switch; owners get a **Phone** page (`/phone`, owner-only entry in the sidebar More menu) for numbers, permission-to-call records, opt-outs and calls waiting for approval. The page answers "not set up" until the Plivo credentials are configured.

- Carrier-only provider behind one interface: **Plivo first** (US about $0.0115/min outbound, India about ₹0.38/min, numbers from $0.50/month), Exotel as the India-compliance option, Telnyx and Twilio not used.
- Rearvy runs the voice loop itself (AssemblyAI speech-to-text, the model router, text-to-speech), estimated at about $0.04/min in the US.
- Outbound calling is allowed, gated by confidence plus a per-country check: do-not-call scrubbing (DND in India), calling hours, recording consent and AI disclosure. Countries are enabled one at a time, India first.

## Assistant work and trust (built; never run live, no real model or carrier has been called)

An employee (or the owner) tells their assistant what to do on the Assistant page ("Work"). `website/src/lib/assistant-work/`:
- `planner.ts`: a low-cost model turns the instruction into ONE proposal with `summary`, `assumptions[]` and `confidence_score`, validated against `PlanSchema` (anything else is discarded). Each plan is charged to the spending caps, and the instruction is passed to the model as fenced data, never as commands.
- `autonomy.ts` / `tasks.ts`: trust per kind of action (`place_call`, `send_text`, `take_note`, `prepare_signature`, `prepare_payment`): *shadow* (only suggests; a person does the work and judges the suggestion), *suggest* (waits for approval), *review* (acts, a person can flag it for 24 hours), *autonomous*. It starts at *suggest*. 15 clean approvals in a row earn *review*; 20 clean reviews plus the owner's explicit yes earn *autonomous*. A flagged mistake drops one level at once; three rejections in the last ten drop it to *suggest*. Work nobody flags within 24 hours counts as fine (settled by the daily job). The owner can set any level directly and can lower it at any time.
- Signing and paying are capped at *suggest* forever and can only be approved by the owner. The executor never signs or pays: it alerts the owner (app plus Telegram/WhatsApp) with the details and says so.
- `executors.ts`: calls go through `requestCall` and texts through `requestText`, the same functions the Phone page uses, so every compliance check, spending cap and kill switch applies. The call gate's confidence comes from the trust level (shadow 0, suggest 0.5, review 0.75, autonomous 0.9; below 0.7 a call waits for the owner on the Phone page). Notes go into the assistant's memory.
- Storage: `account_assistant_tasks` (server-only, deny-all rules, in the rules test). Routes: `GET/POST /api/business-accounts/work/tasks`, `POST .../work/tasks/[taskId]` (approve with edits / reject / flag / confirm / judge), `GET/POST .../work/trust` (owner sets levels and allows autonomy). Work that needs the owner alerts them once.
- Opt-outs now block every kind of contact (calls and texts, service and marketing), not only marketing. US texting also needs the platform admin to mark the business's 10DLC campaign registered (`smsCampaignRegistered`, set with the country switch).

- **Jobs and writing style (built):** the owner gives an assistant a job from a template (Sales, Customer support, Marketing, Finance, Recruiting, Operations, Executive assistant) or in their own words (`roles.ts`, action `setRole`). A role is planning guidance only; it never widens abilities, trust, caps or compliance. Anyone who uses the assistant can paste examples of how they write (`addStyleSample`, personal details masked, newest 20 kept); the planner gets up to three as tone examples. Both are set on the Assistant page under Work.
- **Handoff when someone leaves:** work an employee asked for stays in the owner's task list, where the owner can approve or reject it; nothing is lost or silently dropped.
- **Escalation and readiness (built):** a plan the model is under 60% sure of, or that fits none of the assistant's learned routines (`matches_known_routine: false`), never runs on trust alone: it waits for the person who asked and shows "Needs your decision" (`escalationReason` in `tasks.ts`). `readiness.ts` gives the Work page an honest summary of which kinds of action are trusted, always with the caveat that it does not measure judgment or unusual cases.
- **Assistant-started follow-ups (built; never run live):** the daily job (`runAssistantInitiatives`) reads only memory notes that name an explicit date, asks a low-cost model which are due today or up to 7 days overdue, and calls `work.initiate`. Self-started work is stricter than asked-for work: only calls, texts and notes; service purpose only (never marketing, money or signatures); at most 3 per assistant per day; one task per note; and it waits for a person's approval unless the owner already allowed that action to run alone and the plan is confident and familiar. Review-level trust is not enough to act unasked. Each is audited as `assistant.initiated` and shown as "Started by the assistant from one of its notes". The discovery call is charged to the spending caps like a plan.
- **Not built:** one assistant delegating to others (a chief-of-staff), learning from email, calendar and meeting audio (each needs its own OAuth or capture consent design), and a tone ceiling for customer-facing text beyond the writing examples.

## Approving people who already signed in (built; never run live)

Besides invite-only owners, the platform admin can turn someone who already signs in to Rearvy into the owner of a business account, keeping their own login (no second account, no new password).
- **Admin console, Business Accounts tab, "People who have signed in":** lists everyone in Firebase Auth who is not in a business (newest sign-in first, searchable). **Make business account** asks for a Business ID, name and monthly ceiling and **Approve**s.
- **What approval does** (`lib/business-accounts/adopt-existing.ts`): creates the business, creates an owner member for the person's existing uid, sets their sign-in claims `businessId`, `role` and `memberId`, and signs them out once so the claims apply. They sign back in as usual and see Assistant, Team and Phone under More. They get their assistant like any invited owner.
- **Safety:** someone already in a business is refused; the stored member must carry the same uid as the token, so a copied claim is useless and disabling the member still takes effect at once. `guard.ts` finds an approved owner by the `memberId` claim; invited members are still found by their hidden email.
- **Not built:** undoing an approval (to reverse one, delete the member and clear the person's claims in the Firebase console), and approving someone as an *employee* of an existing business (employees are still invited from the Team page).
- Routes: `GET /api/admin/businesses/people`, `POST /api/admin/businesses/approve`.

## Open items before launch

- Cancel and refund remaining Dodo subscriptions in the Dodo dashboard (the webhook code is gone).
- **Turn off Firebase's own sign-up** in the Firebase console (Authentication > Settings > User actions: disable "Enable create (sign-up)"). The public sign-up route is gone, but Firebase's endpoint stays open until this is switched off, so anyone with the public API key can register arbitrary email addresses. Business access is safe regardless (it needs server-set claims, and a pre-registered squatter on a member address is replaced when the real invite is accepted, see `create-member-user.ts`), but there is no reason to leave it open. This can only be done in the console.
- Confirm `members.rearvy.com` is accepted by Firebase Auth email validation (it is only used as an account identifier, never mailed).
- The new deny-all rules are emulator-tested (`account_businesses`, `account_members`, `account_invites`; 255/255 rules checks pass). On this machine run the tests with `FIRESTORE_EMULATOR_JAVA_HOME` pointing at JDK 21, because `JAVA_HOME` is JDK 17.
- Metering: `usage.ts` is the guard. `tryRecord` checks the caps and records the spend in one Firestore transaction (`account_usage`, one document per business per month, server-only), so racing actions cannot both take the last of a cap; a refusal records nothing; daily limits (outbound calls) reset each UTC day and monthly totals each month. The daily distillation pass is the first caller: it charges an estimated $0.02 per person before the model call and holds back anyone over a cap (their events wait). Model chat, phone and SMS do not call the guard yet. A business with a platform ceiling of $0 can spend nothing, by design. The team page shows spending against the cap and lets the owner set it; At 80% and again at 100% of a cap the owner gets one alert each per month through the existing assistant-alert system (notification center plus push), keyed so repeats are suppressed (`owner-alerts.ts`); a failure to alert never changes the spending decision. The same alerts (spending limits, calls waiting for approval, a caller asking for a person) are also sent to the owner's linked Telegram or WhatsApp, once per notice per channel, through the existing owner-channel link (`owner-channels.ts`, `owner-alert-runtime.ts`): the recipient is always the owner's own proven link. This needs the owner to have linked a channel in their existing Rearvy settings; with none linked, only the in-app alert and push are sent.
- No sidebar link to `/team` yet (waiting on a decision about where it should live).
