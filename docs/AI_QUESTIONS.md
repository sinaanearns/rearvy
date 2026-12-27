# AI Questions

When Rearvy needs an answer before it can continue, it asks through a question
card instead of writing the question into its reply. The card shows the
question, numbered options, and a field for a custom answer.

## How the AI asks

The chat model has one tool for this: `askUser`
(`website/src/lib/ai/tools/ask-user.ts`). The system prompt
(`ASK_USER_QUESTION_RULES` in `website/src/lib/ai/system-prompt.ts`) tells the
model to:

- call `askUser` for every question it needs answered, including missing
  details, a choice between approaches, approvals, and verification codes;
- ask only when the answer changes what it will do;
- put one question in `prompt`, with two to four `choices` and the recommended
  one first, and leave choices out only for free-form answers such as a URL;
- never repeat the question in the reply text or end a reply with a question;
- leave approvals to tools that already show their own approval card.

## How the user answers

The card is `HumanResponseCard` in
`website/src/components/chat/human-response-card.tsx`. It renders after the
reply text, so it sits right above the chat box.

| Action | Reply sent to the model |
| --- | --- |
| Click an option, or press its number key | `{ status: "answered", choice: <id>, answer: <label or typed note> }` |
| Type in "Or write your own response" and press Enter or Send | `{ status: "answered", answer: <text> }` |
| Skip, or the close button | `{ status: "skipped" }` |
| Reject (approval and sensitive questions) | `{ status: "rejected", answer?: <note> }` |
| Type in the main chat box while a question is waiting | Same as answering in the card. Typing `1`, `2`, or an option's label picks that option. |

Arrow keys move between options. Messages sent from the chat box with files
attached go out as a new message instead of an answer.

The reply is added with the AI SDK's `addToolOutput`, and the chat resumes
automatically (`lastAssistantMessageIsCompleteWithClientToolCalls` in
`website/src/lib/chat/auto-send.ts`). Client helpers live in
`website/src/lib/chat/ask-user-question.ts`.

## Server behaviour

`website/src/app/api/chat/route.ts` and the helpers in
`website/src/app/api/chat/_helpers/` make the replies reliable:

- **Answers reach the model.** When the turn resumes, the conversation ends in
  the tool result that holds the answer. `sanitizeOutboundModelMessages` keeps
  that trailing result instead of dropping it.
- **Answers are saved.** `collectAskUserAnswerUpdates` writes each reply onto
  the stored assistant message that asked the question, so a reloaded chat
  shows the answer and later turns replay it.
- **Moving on never breaks the chat.** If the user sends a new message instead
  of answering, `settleSupersededAskUserParts` replays the question to the
  model as skipped. Without a result, the AI SDK would reject the history with
  `MissingToolResultsError`. The card shows "No reply recorded".
- **No duplicate tool calls.** Each streamed step is stored as its own
  assistant message, while the client keeps a whole question-and-answer loop
  in one message. `mergeReplayMessages` drops stored copies whose tool calls
  the client's message already contains.

## Tests

- `website/src/lib/chat/ask-user-question.test.ts`: finding the open question,
  matching typed replies to options, and reply shapes against the server schema.
- `website/src/app/api/chat/_helpers/message-normalization.test.ts`: the
  sanitizer, settling unanswered questions, and saving answers.
- `website/src/app/api/chat/_helpers/history-replay.test.ts`: end-to-end
  replay through `convertToModelMessages`, checking that every tool call has a
  result and that answers reach the model.
- `website/src/lib/ai/system-prompt.test.ts`: the question rules are present in
  both prompt modes.
