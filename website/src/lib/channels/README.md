# Channels

One typed way for the AI to **read and search specific public sources** — YouTube, GitHub,
Reddit, Hacker News, RSS/Atom and the generic web — instead of getting a wall of HTML from
`fetchWebPage`. Exposed to the model as two tools (`website/src/lib/ai/tools/channels.ts`):

| Tool | Purpose |
|---|---|
| `readChannel` | `read` one thing (a video, repo, issue, thread, feed) or `search` a channel. A link is routed automatically. |
| `getChannelStatus` | Probes every backend and reports what answers now and what to fix. |

## Design

Each channel is an **ordered list of backends**. The first that works answers; one that fails
(blocked network, missing credentials, missing binary) hands over to the next. Every result
records each attempt, so a failure says what was tried and how to fix it. Retiring a broken
route is a change to a list in `registry.ts`, not a rewrite.

| Channel | Backends (in order) | Needs |
|---|---|---|
| `youtube` | `yt-dlp` → `caption-tracks` (read) · `yt-dlp` → `web-search` (search) | yt-dlp for reliable results |
| `github` | `github-api` | nothing; `GITHUB_READ_TOKEN` raises the rate limit |
| `reddit` | `reddit-api` → `public-web` | `REDDIT_CLIENT_ID` + `REDDIT_CLIENT_SECRET` |
| `hackernews` | `hn-algolia` | nothing |
| `rss` | `feed-parser` | nothing |
| `web` | `web-reader` (Firecrawl → Jina → direct, via the existing web tools) | nothing |

`backend.run` throws `ChannelBackendError(message, code, { fatal, fix })`. A `fatal` error (bad
target, 404) stops the chain; any other error moves on to the next backend.

## Safety

- **Everything returned is untrusted third-party text.** Results carry `untrustedContent: true`,
  the tool description and system prompt say to treat it as data, and `message-bubble` shows
  linked entries as sources.
- **No SSRF.** User-supplied URLs (RSS feeds) go through `fetchPublicText` in `http.ts`: static
  URL checks, then a DNS guard that rejects private/loopback/link-local/reserved addresses
  **at connection time** for every request and every redirect hop (so DNS rebinding cannot
  slip through), standard ports only, a response size cap and a timeout. Backends that talk to
  fixed hosts (GitHub, Reddit, Algolia, YouTube) use `fetchApi`.
- **No credentials from users.** Only operator-level env vars are used, and only for public
  data. Nothing is posted, sent or modified: every channel is read-only.
- **Not exposed to missions or the public API.** Mission scoping and the public API's read list
  only understand a `url` argument on a fixed set of tools, so `readChannel` stays out of both
  until each channel's hosts are mapped into those policies.

## Known limits

- **YouTube from serverless.** Reliable transcripts need yt-dlp (desktop app or a self-hosted
  runtime). The `caption-tracks` fallback works without binaries but YouTube now refuses most
  anonymous caption requests from datacenter networks; the result then says so and points at
  `analyzeMedia` (AssemblyAI) as the fallback.
- **Reddit** blocks most anonymous server traffic. Without app credentials only a best-effort
  web path remains.
- **GitHub** is public repositories only (no private repos, no per-user tokens).
- GitHub results are cached for 5 minutes in memory so repeated reads do not spend the shared
  anonymous rate limit.

## Adding a backend or channel

1. Implement `ChannelBackend` (`id`, `label`, `actions`, `probe`, `run`) in a new file.
2. Add it to the channel's list in `registry.ts` (position = priority).
3. For a new channel, add its id to `CHANNEL_IDS` in `types.ts`, a route in `detectChannel`, and
   a rule in `inferAction`.
4. Add tests next to the code (`*.test.ts`) and run
   `node --require ./scripts/test-register.cjs --import tsx --test "src/lib/channels/*.test.ts"`.

Inspired by [Agent Reach](https://github.com/Panniantong/Agent-Reach)'s "ordered backends per
platform plus a doctor" idea; implemented natively rather than wrapping its CLI.
