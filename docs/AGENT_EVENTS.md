# AI tool notices in Maria's notch

"Claude finished the work", "ChatGPT is waiting for you": when another AI tool reports that it is working, finished, waiting for you, or failed, Maria's notch shows a short notice with a Dismiss button. Finished notices disappear after 45 seconds, waiting notices after 30 minutes, working notices after 15 minutes.

## How it works

- The desktop app listens on `127.0.0.1` only, on a random port, and writes `~/.rearvy/agent-events.json` (`{ port, token }`) while it runs. The file is removed when the app quits.
- A tool sends `POST /agent-event` with the header `x-rearvy-token` and a small JSON body (4 KB at most): `{ "agent": "claude", "state": "finished", "detail": "optional one line" }`. `state` is `working`, `finished`, `waiting` or `failed`.
- The only thing a message can do is show a notice. Wrong token, wrong content type, oversized or malformed bodies are refused. Code: `desktop-app/lib/agent-events.cjs`.
- `desktop-app/scripts/rearvy-agent-ping.cjs <agent> <state> [detail]` sends one message and exits quietly if Rearvy is not running, so it is safe in a hook.

## Claude Code

Add hooks to `~/.claude/settings.json` (this changes your global Claude Code settings, so it is not done automatically):

```json
{
  "hooks": {
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "node C:/Users/developer/rearvy2.0/desktop-app/scripts/rearvy-agent-ping.cjs claude working" }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "node C:/Users/developer/rearvy2.0/desktop-app/scripts/rearvy-agent-ping.cjs claude finished" }] }],
    "Notification": [{ "hooks": [{ "type": "command", "command": "node C:/Users/developer/rearvy2.0/desktop-app/scripts/rearvy-agent-ping.cjs claude waiting" }] }]
  }
}
```

## Other tools

ChatGPT, Gemini and similar web or desktop apps do not offer hooks, so they cannot report on their own. Anything that can run a command (a script around a CLI agent, a browser extension, a scheduled check) can call the ping script or post to the listener directly.

## Not verified

Built and unit-tested (the listener with a real local socket, the notice shape, the island policy). Never run against a real Claude Code hook or the packaged app.
