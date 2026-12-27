# Orgo cloud computers (one per user)

Each user's agent desktop can be an [Orgo](https://docs.orgo.ai) cloud computer: a Linux desktop the agent drives with screenshots, mouse and keyboard. Code: `website/src/lib/work/agent/computer/providers/orgo-client.ts` (REST client) and `desktop/orgo-desktop-driver.ts` (the desktop driver); registered in `providers/provider-registry.ts` as `orgo-desktop`, ahead of E2B Desktop, so it is used whenever it is set up.

## How it works

- All users' computers live in one Orgo workspace (`ORGO_WORKSPACE_NAME`, default `rearvy-users`, created on first use).
- A user's computer is named from a hash of their id (the same name scheme the E2B desktop uses), found again on every step, so each user always gets their own and never someone else's.
- A step starts the computer if it is frozen, runs the agent's clicks, typing and screenshots (1024 by 768, the size the agent's coordinates assume), and **stops it afterwards**. A stopped computer is frozen: its disk is kept and no compute is billed.
- The first use creates the computer. A retry of that create carries an `Idempotency-Key`, so it cannot buy two.
- Errors are turned into short plain messages ("out of credit", "not found"); the API key and Orgo's raw error text are never logged or shown.

## One computer per user, enforced

The computer's name comes from the user id alone, so every worker an account has shares the same single machine. Three things keep it to one: requests for the same user queue behind each other inside a server, Orgo itself refuses a second computer with the same name in a workspace, and if that refusal happens (another server created it a moment earlier) the existing computer is used instead of failing.

## Closing a computer that is not working

A computer is stopped (frozen: disk kept, no compute billed) by four layers, so nothing is left running by accident:

1. **After every step.** The shared step runner stops it as soon as the step ends.
2. **A session left alone** stops its own computer after `ORGO_IDLE_MINUTES` (default 3, at least 1, at most 60) with no action or screenshot; every use pushes that back.
3. **Every time any user's computer is opened**, other Orgo computers in the workspace that have been running idle longer than that are stopped too. Unknown use counts as idle, so a computer nobody can account for cannot bill forever.
4. **A scheduled sweep:** `GET /api/internal/orgo/idle` (needs the scheduler secret, like the other internal jobs) stops every idle computer; the once-a-day job calls the same sweep. Point an external scheduler at the route every few minutes for tighter cover; the daily cron on small Vercel plans cannot run that often.

## Configuration (`website/.env.local`, gitignored)

| Variable | Meaning |
|---|---|
| `ORGO_API_KEY` | Orgo key (`sk_live_...`). Required. Sent only to `https://www.orgo.ai/api`. |
| `ORGO_FREE_MONTHLY_SECONDS` | Seconds of Orgo desktop time Rearvy may spend per UTC month across all users. **Unset or 0 means Orgo never runs**, so spending is always opt-in. Set to 7200 (2 hours) for now. |
| `ORGO_MAX_CONCURRENT` | Desktops running at once across all users (default 3, set to 2). |
| `ORGO_BILLING_MODE` | `hourly` (default, runs on Orgo credit by the hour) or `plan` (counts against the Orgo plan). |
| `ORGO_IDLE_MINUTES` | Minutes without use before a computer is stopped (default 3, range 1 to 60). |
| `ORGO_WORKSPACE_NAME` | Workspace that holds the computers (default `rearvy-users`). |

The per-user AI allowance and the monthly seconds budget both still apply, as for every other provider.

## Not verified

Built against Orgo's published API and unit-tested against a fake Orgo (workspace and computer creation, waking a frozen computer, every action, stopping, deleting, error handling). **No real Orgo computer has been created yet**, because that spends credit. The first real use will create a computer for that user.

## Security note

The API key was pasted into a chat to set this up, so treat it as exposed: rotate it at orgo.ai when convenient and update `ORGO_API_KEY`.
