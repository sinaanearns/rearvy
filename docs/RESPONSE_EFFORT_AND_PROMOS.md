# Response effort and product promos

The website and chat worker share the text classifier in `website/src/lib/ai/answer-effort.ts`. It recognizes requests for careful work, research and multi-step deliverables. A short-answer preference suppresses this heuristic. Manual Thinking and the website model router can still select quality mode. There is no artificial delay.

## Background answers

Eligible text turns receive a deadline from `answerBudgetMs`. Simple questions use the existing foreground path. Focused careful work gets up to two minutes, research and planning get up to five, and comprehensive, multi-part or explicitly deep work gets up to ten. “Take your time” selects the longest budget. Every turn can finish early. Provider limits, quota and outages can shorten a run.

The Next.js route uses the existing model stream and history writer. The route limit is 600 seconds including setup. Quality requests allow up to 90 seconds for provider headers or gaps between chunks. The server drains the response even when the subscriber leaves. Next's `after` keeps cleanup attached to that run. Explicit Stop uses a random run ID and an authenticated per-user Firestore marker. The marker contains no prompt, credential or answer. Closing the app after tools start aborts the run, and a detached model cannot initiate a tool. A process restart can interrupt a Next.js answer. Configure hosting to allow the full duration.

On the hosted chat worker, the existing account-scoped SQLite Durable Object schedules a draft and a review with [Cloudflare alarms](https://developers.cloudflare.com/durable-objects/api/alarms/). Only one background answer runs per account. The draft and review each have one bounded retry. The worker keeps the draft if review fails. The live subscriber receives SSE heartbeats. After a disconnect, history list or detail requests commit completed answers with the current signed-in user's permissions. Stable turn IDs prevent duplicate writes. The queue stores no credentials and expires undelivered results after 24 hours. Reopen chat history after completion to retrieve a disconnected answer. Explicit Stop discards pending results. Provider work already submitted may still incur usage.

Live voice, image input, linked-provider bridges, dedicated media exports and direct action handlers retain their own execution limits. The two-pass worker can use more model capacity per reply than a single request.

## Background MP4 exports

In a signed-in Video studio that shows **Background export**, select **Render MP4**. Wait for the new job to appear in **Video exports** while Rearvy prepares audio and transfers the media. You can then change chats, close the tab or quit the desktop app. Keep the rendering machine awake. Return to chat with the same account on the same installation and expand **Video exports** to cancel, open, download or remove a job. Closing the app before submission finishes can interrupt preparation. Reboots interrupt active renders.

The Node route at `/api/motion/exports` verifies Firebase identity and scopes job IDs to that account. It starts a detached worker with a private loopback endpoint and a disposable browser profile. The worker uses the same canvas and WebCodecs renderer as the editor, checks the result and publishes the finished MP4 atomically. It needs neither a running Next server nor a chat connection after submission. The ten-minute render deadline is independent of chat processing. Each account can have one active render, ten total entries and 160 MiB of inputs per job. Input copies are removed on completion. Entries expire after seven days and are cleaned up on the next access. Files are stored under `~/.rearvy/motion-exports` by default. Protect this directory with OS account permissions.

Development and the trusted local desktop runtime detect installed Chrome or Edge. A persistent self-hosted Node server can opt in with `REARVY_MOTION_STORAGE` pointing to a private writable directory outside the public web root. Set `REARVY_MOTION_BROWSER` to an absolute browser executable path if needed. Use a single persistent host with sandboxed browser support. Ephemeral serverless hosts, unsigned sessions and installations without a usable renderer retain the **In-chat export** path, which requires the chat to stay open. There is no cross-device upload to a shared export library.

The website dev and build scripts bundle the engine. After editing renderer code, run `node scripts/build-motion-renderer.cjs` from `website` to refresh an already-running instance. To exercise real headless rendering, set `REARVY_TEST_RENDER=1` and run `node --require ./scripts/test-register.cjs --import tsx --test src/lib/motion/*.test.ts`. This uses a temporary store.

Deploy `scripts/motion-publish.cjs` alongside `scripts/motion-renderer.cjs`. The detached worker publishes progress and the finished MP4 by atomic rename. It retries temporary file access and sharing errors up to six times over 630 ms. A missing source or full disk fails immediately. A failed job never exposes a partial download.

Run `node --test infra/chat-worker/*.test.mjs` from the repository root. The runtime test runs actual alarm dispatch with Miniflare and simulated inference. The deadline tests advance a virtual clock. From website run `node --require ./scripts/test-register.cjs --import tsx --test src/lib/chat/background-stream.test.ts` to check time budgets, disconnect, cancellation and tool guards.

## Motion Studio

Try “make a video for rearvy promo” with Custom mode and the default 30 seconds. The first design is an authored six-shot client call example. Expand a shot to edit its title and three lines. Redesign requests a new storyboard from the provider. Specific supported software promo briefs of at least 12 seconds use 4–10 scenes, validated before rendering. An invalid storyboard gets one repair attempt within the same 55-second deadline. Uploaded references use the original image and layer workflow.

The graphics are illustrations of a workflow. No meeting, email or account action is performed. Studio audio follows the existing narration and soundtrack settings. A separate sample voiceover is not bundled with the application.

For verification run `node --test infra/chat-worker/index.test.mjs` from the repository root. From website run `node --require ./scripts/test-register.cjs --import tsx --test src/lib/motion/*.test.ts src/lib/ai/answer-effort.test.ts src/lib/ai/model-router.test.ts`. The canvas test checks six distinct views and identical loop endpoints in all three aspect ratios.
