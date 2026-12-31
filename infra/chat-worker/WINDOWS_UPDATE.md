# Windows migration notice

The hosted chat worker sends a separate Markdown text part before a successful plain text reply on eligible Windows desktop builds. The installer link points to the stable website route. The installer must be run manually once to switch to the current feed.

Eligibility requires the loopback app origin, desktop marker, win32 platform, Windows Electron user agent and an unambiguous rearvy-desktop release through 0.1.58. Missing identifiers suppress the notice. These client signals are for presentation only. Authentication and chat ownership checks still apply.

The worker saves the original reply before adding the notice. It removes echoed notice parts from subsequent model input. An HTTP-only cookie on the local chat path suppresses repeats for seven days per profile where cookies are retained. The cookie contains no account or device identifier. Voice and non-chat surfaces do not receive the notice. Local provider calls that never reach this worker cannot display it.

Run the regression suite from the repository root with Node 24.

    node --test infra/chat-worker/windows-notice.test.mjs
