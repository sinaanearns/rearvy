# Brain mode

Rearvy's chat used to route by regular expressions: phrases like "open X",
"sign up", "find competitors" or "take a screenshot" forced a fixed first step,
asked a canned question, or hid every tool but one. Those rules guessed wrong
(Spotify opened Shopify, "sign in" asked which site again, "find me investors"
asked what to search for) and made a capable model behave like a script.

**Brain mode is on by default.** The model decides what to do with the tools it
has. In `app/api/chat/route.ts` the forced paths no longer run: the signup and
bare-link question cards, forced browser, desktop-launch, desktop-operator,
screenshot, document, map, media and trading workflows. The "free-tier web
research" mode that told the model to call no tools and ask one question is off
too (`lib/ai/free-tier-web-research.ts`).

What replaces them:

- `lib/ai/brain-mode.ts`: general working principles added to the chat prompt
  and the worker prompt (plan, act, adapt, retry a different way, use context
  before asking, never guess a name, deliver verified named results with
  sources). No site, app or task is named.
- `lib/ai/deferred-tools.ts`: the tools a request matches, plus search, fetch,
  ask and memory, are loaded before step one, so there is no "find tools" detour.
- Worker replies get 14 steps (was 6) and a bigger answer budget.

What did **not** change: approvals, tool risk classes, domain scopes and the
owner's permission mode are enforced by the tools themselves, not by routing.

Rollback: set `REARVY_LEGACY_ROUTING=1` to restore the old shortcuts. Once brain
mode is proven, the shortcut modules (`desktop-launch-intent`, the forced paths
in the chat route, `web-research-intent`) can be deleted.

Limits: a weak model still fails multi-step work however it is routed. Free
cloud mode (`FREE_CLOUD_AI_ENABLED=1`) caps Groq output at 512 tokens.
