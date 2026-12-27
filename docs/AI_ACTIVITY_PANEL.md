# Maria history (formerly the AI activity panel)

A history of what you and Maria said to each other, searchable and grouped by the
hour ("Today, 2:08 AM"). It used to be a panel that slid in from the left edge of
the screen. It now lives inside Maria's notch as a **History tab**.

## Opening it

**Double-click the notch** (anywhere outside its buttons and fields) to open the tab;
double-click again, press `Esc`, press the X, or click elsewhere to close it. It also opens when you:

- say "show me what you did", "show my activity" or "what did you do today";
- press `Ctrl + Alt + Shift + H` (global; it toggles), or choose **Maria history** in the tray menu.

The tab shows the conversation only: what was said, never the tools she used. Newest first, a search box
at the top, and a row opens to show when it was said. It reads the signed-in user's own history
(`/api/activity/maria`) only while it is open, and refreshes only while visible. While it is open the dock
takes keyboard focus so the search box works, and gives it back when you close it.

Where it lives: `website/src/app/dictation-overlay/notch/maria-history-tab.tsx` (the tab),
`use-maria-history.ts` (loading, search, refresh), and `dictation-dock.tsx` (double-click, focus, events).
The desktop app only forwards the tray item and the shortcut as a `desktop:maria:history` event; the
separate left-edge window, its page (`/activity-panel`) and its preload were removed.

Not in this tab: answers spoken through the circle shortcut and screen answers are not saved by the server,
so they show here only if they went through Maria's normal chat.

## What is recorded

Each finished tool call in a chat becomes one plain-language entry (for example
"Prepared an email: Invoice 42"). Maria's screen answers and notetaker starts are
recorded too. Only a title and a short detail (a recipient, a channel) are
kept, after the same redaction used for memories. Message bodies, tool output and
credentials are never stored. Calls that run on every turn (the date, memory
lookups, questions to you) are skipped. Entries expire after 90 days.

## Where it lives

- Data: `ai_activity` (server-written; rules let a user read only their own).
  `website/src/lib/activity/` builds entries (`ai-activity.ts`), stores and lists
  them (`ai-activity-store.ts`) and groups them for display (`activity-groups.ts`).
- API: `GET /api/activity?q=&limit=&before=`, `DELETE /api/activity?id=`.
- Writers: the chat route, `/api/voice/screen-answer`, `/api/meetings/start`.
- Panel: `/activity-panel` (`website/src/app/activity-panel`). Window
  (a transparent canvas that is click-through except for the tab or panel):
  `desktop-app/lib/activity-panel.cjs`, preload `activity-preload.cjs`.

## Before it works in production

- Deploy `firestore.rules` (the `ai_activity` block) and, optionally,
  `firestore.indexes.json`. Without the index, the list reads the user's entries
  and sorts them in the server instead.
- The rules block and the index have not been run against the emulator.
