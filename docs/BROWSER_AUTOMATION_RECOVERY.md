# Browser page opens and recovery

`runBrowserTask` uses a live Firecrawl browser session for both `open-only` and
`goal-seeking` tasks. Opening a page does not call the scrape API. This matters
for sites such as Instagram that can load in a browser while the scrape API
rejects them.

The session manager waits for navigation and verifies the returned page URL and
title. An `open-only` task is then completed, with the browser kept open for the
user. A `goal-seeking` task continues through the existing drive engine. Failed
navigation closes the newly created remote session and returns a failed result.
Explicitly selected browser connection methods take precedence over the default
provider.

After a failed browser start, an explicit request such as "continue", "retry",
or "continue with the work" recovers the task from its saved tool input. Status
questions and greetings between the failure and retry do not erase the task.
A later substantive task, cancellation, or successful browser session prevents
an older task from being restarted.

Execution Log marks returned `ok: false`, `success: false`, and error results as
failed even when the tool transport itself completed successfully.

Regression checks:

```powershell
cd website
node --require ./scripts/test-register.cjs --import tsx --test src/lib/chat/assistant-timeline.test.ts src/app/api/chat/_helpers/browser-continuation.test.ts src/lib/firecrawl/firecrawl.test.ts
node --conditions=react-server --import tsx --test src/lib/browser-use/unifiedSessionManager.server-test.ts
```
