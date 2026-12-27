# First real run: business accounts, assistants and work learning

Everything below was built and unit-tested but has never run against real Firebase, a real model, a real desktop, or Plivo. Use a throwaway business ID (for example `testco`) and delete it afterwards. Stop at the first step that fails and note what you saw.

## Before you start (only you can do these)

1. **Firebase console > Authentication > Settings > User actions:** disable "Enable create (sign-up)".
2. Confirm `ADMIN_SECRET` is set (32+ characters in production) so the admin console works.
3. Deploy or run the website locally with `.env.local` (`npm run dev:web`).

## Accounts

1. Open `/admin`, sign in, open **Business Accounts**. Create a business: ID `testco`, any name, monthly ceiling `5`.
2. Click **Create owner invite**. Copy the link (it is shown once).
3. Open the link in a private window. Choose the name `dana` and a password of 10+ characters. Expect: "Your account is ready" showing `testco-dana`.
   - **If this fails with an email or "invalid email" error**, Firebase rejected the hidden domain `members.rearvy.com`. Tell me; the domain is one constant in `lib/business-accounts/ids.ts`.
4. Go to `/login`, type `testco-dana` and the password. Expect to land in the app.
5. Open the sidebar **More** menu: expect **Assistant** and **Team**.
6. On `/team`, click **Invite employee**, copy the link, accept it in another private window as `sam`, then sign in as `testco-sam`. Sam's More menu should show **Assistant** but not **Team**.
7. On `/assistant` as Sam: expect "Hi, I'm your assistant. Name me to begin." Name it.
8. As Dana on `/team`: **Disable** Sam, confirm Sam is signed out and cannot sign back in, then **Enable** again.

## Spending

1. On `/team`, the **Spending** section should show `$0.00 of $5.00`. Set the monthly limit to `1` and save; try `9` and expect a refusal (above the ceiling).

## Work learning (desktop app only)

1. In the desktop app, sign in as Dana. On `/team` turn **Work learning** on.
2. Sign in as Sam on the desktop. Expect the notice dialog. Click **I understand**. Expect the **Learning is on** chip.
3. Use a few apps for a few minutes. Check that `%APPDATA%\<app>\work-capture\events.jsonl` has masked events (no passwords, no account name in paths).
4. Click **Pause 1 hour**: the chip should say paused and no new lines should appear.
5. Click **Choose folders**, pick one test folder, save a file in it: expect a `file_activity` line with a relative path and no contents. Click **Clear** and confirm nothing more is recorded.
6. Within a minute of acknowledging, the page uploads events; `events.jsonl` should empty out and `account_capture_events` should hold them in Firestore.

## Distillation (calls a real model, costs a little)

1. Call `GET /api/internal/capture/distill` with your scheduler secret (`x-work-scheduler-secret` header) after Sam has 20+ minutes of activity.
2. Expect JSON like `{"ok":true,"applied":1,...}`, Sam's events deleted from `account_capture_events`, and playbooks on Sam's assistant. A confidence below 0.5 is discarded on purpose.
3. Check `account_usage` shows about $0.02 and that lowering Dana's cap below that holds the next pass back and sends Dana one alert.

## Not built yet (do not test)

The live voice loop, inbound calls, SMS and WhatsApp, chat metering. The Plivo adapter and call rules are unit-tested only; do not place real calls until the compliance rules are reviewed for each country.

## Clean up

Delete the `testco` business, its members and invites, `account_assistants`, `account_capture_events` and `account_usage` documents, and the two Firebase Auth users, from the Firebase console.
