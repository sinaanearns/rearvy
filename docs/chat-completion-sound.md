# Chat completion sound

Web and desktop chat play a quiet, roughly 320 ms two-note chime when a
successful assistant answer finishes streaming. The sound is generated locally
with Web Audio; it requires no media download or external service.

The persistent chat session owns the AI SDK `onFinish` callback, so assigning
a new chat URL or remounting the chat does not duplicate the cue. History
hydration does not play it. Aborted, failed, disconnected, missing-finish,
tool-only, and automatically continuing responses do not play it. Regenerating
an answer can produce a new cue when the new answer finishes.

Chat prepares audio synchronously on a click/tap or keypress to respect browser
autoplay rules, following [Web Audio best practices](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API/Best_practices).
If audio is unsupported, suspended, blocked, or muted, the answer
still completes normally. No delayed chime is queued for a future interaction.
Normal browser/site and system volume controls apply. The shared audio context
survives client-side chat navigation and is closed on page hide.

## Verification on October 1, 2026

- 22 focused sound, completion-policy, automatic-continuation, session, and
  activity-status tests passed. Session tests drive the installed AI SDK with
  controlled SSE streams, including cancellation, errors, regeneration, and
  session promotion.
- Website typecheck and ESLint for all changed TypeScript files passed.
- In authenticated chat at `http://localhost:3000`, a user gesture changed the
  real Web Audio context from suspended to running. A controlled chat stream
  completed through the normal composer and SDK, creating exactly two oscillator
  nodes and two gain nodes connected to the output. Test interception was removed
  and the page reloaded afterward.
- The real provider test returned Rearvy's existing provider-unavailable fallback.
  It did not establish successful model inference. Physical speaker audibility
  and packaged-desktop playback have not been independently verified.
