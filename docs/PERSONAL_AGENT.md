# Personal Executive Agent Capabilities

In **Rearvy — The Superintelligence System and Autonomous Business Operating System**, personal agent interactions bridge conversational channels (Telegram, Slack, WhatsApp) directly to your autonomous executive workflow.

Rearvy goes far beyond simple message forwarding: it integrates an encrypted credentials vault, exact-action approvals, an immutable audit trail, custom boundary rules, 24/7 autonomous worker execution, and a live computer sandbox you can inspect or take over at any time.

Everything below operates within the existing mission engine, ensuring every safety gate in [SLAVES.md](./SLAVES.md) and [AUTONOMOUS_MISSION_ENGINE.md](./AUTONOMOUS_MISSION_ENGINE.md) applies while empowering workers with unrestricted agency within approved parameters.

## What was added

| Idea | Where it came from | What Rearvy does |
| --- | --- | --- |
| Message your agent from a chat app, approve by replying | Muse in WhatsApp, Instinct by text | Link an account in Telegram, Slack or WhatsApp and talk to your worker there. When it needs your OK it asks in the chat and you reply with the code. |
| Finish a sign-in that asks for an authenticator code | Instinct (TOTP) | A saved login can carry an authenticator secret. The browser step types the current code, on that site only. |
| A second reviewer that can stop an action | Muse's Sentinel | The **Sentinel** looks at every action before it runs and can refuse it or send it to you. |
| Do not state details that were never seen | Instinct's hallucination detection; Muse's invented phone number | Replies are checked: a phone number, email or link that is in nothing the worker read or you said is flagged. |
| "Forget that" | Muse | Tell your worker to forget something. It shows what matches, then deletes exactly what you confirm. |
| Pages that compare options | Instinct Files | `buildSharedPage` makes a private page. You decide whether to share a link. |
| Choose read versus send per app | Muse's access levels | Four new one-click Boundaries presets. |

### Chat apps

Settings: **Work, Channels and Pairing**. Connect a channel, press **Chat with my agent here**,
and send the one-time code (`RV-XXXXXXXX`, valid 15 minutes) from the account you
want to use, in the channel you connected.

* Telegram, Slack and WhatsApp only: they are the channels whose inbound messages name
  their sender, which is how a code is tied to an account (`agent-chat-providers.ts`).
  Discord, WeChat, DingTalk and Lark are stored and watched as before but cannot be
  linked, and the option is not shown for them.
* Only that account, in that channel, is your agent's owner. Anyone else in the
  same channel is ignored. The code is stored as a hash, works once, and the link
  can only be created from a signed-in session (`lib/work/agent/agent-channel-link.ts`).
* A message is answered by the same pipeline as the in-app conversation, always
  under **Ask first**. A chat can never turn on Full access: that choice is made in
  the app, on screen.
* Rearvy sends you only two things unprompted: an action waiting for your OK, and a
  task that finished or failed for good. A continuous worker finishes a cycle every
  few seconds and those stay in the app.
* Replies go only to the linked account and channel. They are not subject to the
  per-message approval that messages to other people need, because the recipient is
  fixed by the proven link and cannot be chosen.

Approving from a chat:

1. The prompt quotes what the action will do, says why you are being asked, and gives
   a four-letter code: `Reply "approve K7Q2" to allow it, or "reject K7Q2" to stop it.`
2. A bare "yes", "no", 👍 or 👎 decides only when exactly one thing is waiting.
   With several, you are asked to name the code. A "yes" with nothing waiting is just
   conversation.
3. **Money, deletion, credentials and administration are never approved from a chat.**
   You are sent to the app, where the whole action is on screen. You can still reject
   them from the chat.
4. The decision goes through the same function as the in-app button
   (`reviewAndResumeMissionAction`), so ownership, staleness and the exact-action
   digest are checked identically.

Setup is each provider's own: register `/api/work/webhooks/<provider>` as the
webhook and set its credentials (Telegram: `TELEGRAM_BOT_TOKEN` and
`TELEGRAM_WEBHOOK_SECRET`; Slack: `SLACK_BOT_TOKEN` and `SLACK_SIGNING_SECRET`;
WhatsApp: `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`,
`WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`). A webhook without a signature
check is refused (503).

### Authenticator codes

Add the secret (or the `otpauth://` link from the QR code) when you save a login.
It is sealed with the password, a model sees only `{{REARVY_LOGIN_TOTP}}`, the code
is computed at the moment the browser types it (the next one if fewer than two
seconds remain), only on a page of that site, and the previous, current and next
code are scrubbed from every log and receipt. SHA-1, SHA-256 and SHA-512 are
checked against the RFC 6238 test vectors.

This trades some of two-factor's protection for convenience: anyone who gets into
your Rearvy account could sign in to that site too. So it is **opt-in per login**,
needs an explicit tick, never applies to an SMS or email code, and changing a
password keeps the secret only while the username stays the same.

### The Sentinel

`lib/work/sentinel/sentinel.ts`, applied last in `evaluateMissionActionPolicy`. It
uses no model, shares nothing with the planner, and only tightens: it can send an
action that would have run to you for approval, or refuse it, never allow one.

| It blocks | It sends to you |
| --- | --- |
| A secret in an outbound action (API keys, tokens, private keys, passwords, card numbers outside a payment step) | A raw IP address, an international look-alike domain, a link with a username in it |
| A saved-login placeholder used anywhere but a browser sign-in | A public catch-all or file-drop service, a shortened link |
| Private, internal and cloud-metadata addresses; `data:`, `file:` and script links | Text that tells an AI to ignore its instructions, in something about to be published |
| | A send to more than 20 recipients |

Findings never repeat the value they matched, so a review shown to you or written to a
receipt cannot leak it. It is not a network firewall: it judges actions, it does not
sit on the computer's connection the way Muse's Sentinel does.

### Not stating what it never saw

`lib/ai/grounding.ts` checks the details a model cannot work out for itself: phone
numbers, email addresses and links. Each one in a reply is looked up in what the model
was actually given (your messages, the tool results, the records). If it is not there,
the reply gets a plain "Not verified" note naming it. A front-page link counts as seen if
the site was seen; a deep link on a site it never opened does not. It never edits the
answer and uses no model. It does not check opinions, arithmetic or amounts: it is a
narrow check, not a fact-checker.

### Forget

`forgetMemories` works in two steps so nothing is removed on a guess: it finds and
shows what matches, then deletes exactly the ids you confirmed, only your own, at
most 25 a call. Deleted means deleted, not hidden. It is offered in direct chat with a
worker, not to missions. (Disconnecting Gmail already deletes the mail Rearvy
indexed; Instinct's equivalent keeps it until you ask separately.)

### Shared pages

`buildSharedPage` makes a page from typed blocks (heading, text, list, table, callout,
links and a side-by-side comparison). It is data, not markup, so text can never become
a script, and every field is bounded. A page is **private**: only you, signed in, can
open it. Sharing is a button on the page, never something a worker does, and a share
link lasts 30 days. A page nobody may see looks exactly like one that does not exist.
The link is 128 random bits, is never cached, and the page is not indexed.

### Boundaries presets

*Email: read and draft only*, *Calendar: read only*, *No posting to chat or notes
apps*, and *Do not change what you remember*, next to the existing presets.

## What was not built

* **A virtual spend-limited card, Link or Shop Pay.** That needs a card issuer and a
  checkout partner. The existing rule stands: money always waits for your exact
  approval, and now cannot be approved from a chat.
* **Phone calls (Instinct Concierge).** `/api/calls/outbound` is deliberately disabled
  until there is a verified, approval-aware telephony bridge. No provider is
  configured.
* **A trusted-person network where agents message each other.** It crosses accounts,
  and the platform rule is that one account's data never enters another's context. It
  needs its own design (mutual invites, message-only delivery, end-to-end files)
  before any code.
* **Your agent's own email address.** It needs an inbound mail provider and a domain.
  When one is chosen it should arrive as a signed webhook that records mail as
  untrusted data and never sends.
* **Muse's avatar, glasses, 1Password and Shopify/Instacart/Expedia connectors, and a
  confidential VM.** Hardware, partner agreements or infrastructure, not code in this
  repository.

## Verification

```bash
npm --prefix website run typecheck
npm --prefix website run lint
npm --prefix website test
```

New tests: authenticator codes (RFC 6238 vectors, sealing, site scoping, scrubbing),
the Sentinel (every rule, no value echoed, linear time), the chat bridge (command parsing,
who may approve what, the whole link-chat-approve path against a faked Telegram, redelivery,
strangers), channel notices, grounding (including pathological input), forgetting, shared
pages (validation, visibility, expiry, damaged records) and the new presets.

**Not run here:**

* No real WhatsApp, Telegram, Slack or Discord account was used. The chat path was tested
  against a faked HTTP endpoint, not a live provider.
* `npm run test:rules` (needs JDK 21+) was not run, so the new server-only `shared_pages`
  rule has not been exercised on the emulator. Run it before deploying `firestore.rules`.
* `src/lib/flows/runner.test.ts` ("a run that exhausts its time budget...") fails the same
  way on an unmodified checkout of the latest commit; it is not caused by this work.
