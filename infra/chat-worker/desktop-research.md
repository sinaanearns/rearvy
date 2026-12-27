# Desktop research

Requires the matching Android app and Worker changes, Node 24 and Codex CLI signed in with ChatGPT. Usage counts against the signed-in account's plan. This is Codex web search, not the ChatGPT Deep Research interface.

1. On your own computer, run `node --experimental-transform-types infra/chat-worker/desktop-research.mjs` from the repository root.
2. In Rearvy's desktop pairing section choose **Pair for research**. Paste the private code into the terminal prompt within five minutes. Only use a code from your own account. The code replaces the previous desktop link.
3. Keep the helper open and ask Rearvy to “Use my ChatGPT subscription to research Plus and Pro prices and cite official sources.” Check the new run in Workers. A completed search event, completed turn and HTTPS source are required. Check quoted facts independently.
4. For a flight comparison the Worker tries public sources first. If a price is missing the paired desktop retries the operator sites without invoking Codex. Cached results remain labelled and do not count as fresh.

Pairing lasts an hour. Ctrl+C stops polling after the current local operation. Creating a replacement link revokes access. A pause invalidates outstanding results but cannot recall an already transmitted request. A research job times out after three minutes. Ordinary browser links only report presence. Never log or share codes, prompts or credentials.
