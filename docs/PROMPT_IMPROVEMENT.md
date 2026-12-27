# Improve prompt in the chat composer

Click **Improve prompt** in the existing message box to polish its text. The
composer displays the generated words as they arrive, with a blur that clears
on the newest words. Users who prefer reduced motion receive a static preview.
The result stays editable and is sent only when the user sends the message.
The button uses a text label without a star icon. Successful improvement adds
no confirmation note below the composer; **Undo** remains available there.

**Stop** cancels generation and restores the untouched original draft. **Undo**
restores the draft after a successful improvement. Undo is available only while
the improved text is unchanged, so it cannot overwrite later edits. Voice input
and message submission are disabled during improvement. A new composer draft
or component unmount cancels any earlier request.

## API and compatibility

The existing authenticated, rate-limited `POST /api/ai/enhance-prompt` accepts
`{ text, stream: true }` for the composer. Its NDJSON response contains:

- `delta`: newly generated prompt text for display.
- `complete`: the final text, validated against the prompt schema.
- `error`: a safe failure message; previews are not committed.

Calls without `stream: true` retain the existing JSON response and dictation
behavior. Both paths use the existing model router and `PROMPT_ENHANCER_MODEL`
override. The input limit is 6,000 characters, output limit is 12,000 characters
and 2,000 model tokens, and streaming generation has a 30-second server limit.
Stopping the client request aborts provider generation. Model reasoning and
provider errors are excluded from the preview.

The system prompt preserves intent, language, names, facts, URLs, identifiers,
and constraints; it must not answer or execute the draft or invent details.
Neither the original nor improved prompt is added to conversation history by
this feature.

## Verification

Run the prompt enhancement, streaming, client, and dictation tests under
`website/src/lib`, followed by the website typecheck and lint checks. Stream
regressions cover early previews, malformed output, Unicode chunk boundaries,
timeouts, authentication, rate limiting, and cancellation.
