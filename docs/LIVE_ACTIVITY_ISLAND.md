# Live activity island

The empty centre of Maria's notch now shows what is going on: Maria's voice session, dictation, meeting notes, AI work, approvals, reminders, desktop activity and evidence-backed suggestions. It is the existing black notch, globe, type and motion; nothing was redesigned.

- **Compact** (390 × 56): globe on the left, a title with a second line (real progress, elapsed time, countdown or next step) in the centre, and the existing microphone, Memory and chat controls on the right. With several activities the main one shows a `+2` badge.
- **Expanded** (the existing 464-wide card, 480 px maximum height, growing downward): click the centre. The detail is that activity's own context, evidence and actions. `Escape` or a click elsewhere folds it. Folding never stops work or discards an approval.
- **Resting**: when nothing useful is available the thin handle stays; hovering it shows "Ready when you are."

Background updates never open the panel or take focus. A reply or draft that you asked Maria for opens it once, without taking focus.

## What shows up, and what you can do

| Situation | Compact | Expanded |
| --- | --- | --- |
| Talking to Maria | Listening… / Maria is replying | Transcript, reply, result cards, **Stop** |
| Dictation | Recording · 00:18 | Live state, **Stop**; "Transcribing" afterwards |
| AI work | Preparing your report · 3 of 5 steps | Current step, steps done, Pause/Resume/Stop where the task supports them |
| Approval needed | Your approval is needed | The existing review cards with their existing buttons |
| Meeting notes | Meeting notes · 12:34 | **Stop and save**, **Open notes**; the "start the notetaker?" prompt |
| Reminder / meeting | Supplier call in 10 min | Details; **Snooze 10 min** / **Done** for reminders |
| Suggestion | The finding's title | What Maria noticed, Observed, Possible explanations (not confirmed), Records checked, Sources, Next step; **Review / Start / Later / Dismiss** |
| Music / video | Track · artist (Paused) | Track details with the cover art on the right, previous / play-pause / next |
| Rearvy update | Downloading update · 68% | Real percentage, **Restart to update** when ready |
| Low battery | Battery low · 14% | Power status and guidance |

**Progress is never invented.** A percentage or "n of m steps" appears only when the source reports it (an update download does; the computer-task agent's own step total is a placeholder, so it is not shown). Otherwise you see the current step and elapsed time. `normalizeProgress` rejects out-of-range, non-integer and non-finite values.

**Priority**: actionable failures, approvals, due reminders, the current voice interaction, recording, AI work, desktop activities, then an upcoming commitment within the hour, then suggestions. Selecting an item from the `+N` list pins it; a pin yields only to something that needs you right now (a failure, a waiting approval, a due reminder).

## How it is built

```
voice / dictation / notetaker / reminders / computer task / approval cards ─┐
cloud: GET /api/assistant/island (alerts, insights, runs, calendar)         ├─▶ IslandActivity[] ─▶ select ─▶ IslandPanel
desktop: island hub (media, battery, Rearvy update) via Electron IPC        ─┘
```

Web (`website/src`):

- `lib/voice/notch/island/island-activity.ts` – the typed model (id, source, owner, status, title, detail, optional real progress, actions, freshness, evidence), priority, pinning, staleness, account scoping.
- `island-sources.ts` – one adapter per existing system. They only read state the dock already has.
- `island-registry.ts` / `app/dictation-overlay/notch/island-panel.tsx` – a compact and an expanded renderer per kind. A new connected use case adds one entry to each.
- `island-state.ts` – expanded / list / pin state. `island-actions.ts` – routes a pressed action to its owning system and refuses actions the activity does not list.
- `island-wire.ts` – every activity from the cloud or from Electron is rebuilt from whitelists (kinds, sources, actions per kind, https/in-app links only, clipped text, no future timestamps).
- `app/dictation-overlay/use-island-sources.ts` – account tracking, bounded cloud polling (60 s, 30 s while work is running, backing off to 5 min on failure), native events.
- `lib/assistant-island/` – server: snapshot builder, dismissal store, actions.

Desktop (`desktop-app`):

- `lib/island-hub.cjs` validates, throttles (4 updates/s) and routes native activities; `lib/media-bridge.cjs`, `lib/power-bridge.cjs`, `lib/update-activity.cjs` are the sources.
- `main.cjs` wires the hub, `desktop:island:*` IPC (dock window only), the window-blur fold, and forwards computer-task state to the notch.
- The dock window is still transparent and click-through outside the measured `[data-notch-region]` surfaces; the island is one such surface.

## Cloud endpoint

`GET /api/assistant/island` (Firebase-authenticated, `Cache-Control: private, no-store`, 20 s shared read cache) returns `{ userId, generatedAt, activities[] }` for the signed-in account:

- running, approval-waiting and recently failed automation runs (`work_automation_runs`)
- unread assistant alerts that carry suggestion metadata, plus recent unread **warning** alerts (older alerts without metadata stay compatible and say "open the conversation")
- `important`/`critical` business insights from the existing checks, with the figures from their stored snapshot as the observed facts
- calendar events in the next hour, only from an explicitly connected Google Calendar (the Gmail grant is not reused)

`POST /api/assistant/island` runs `dismiss`, `later`, `start` or `open-evidence`. Every call re-reads the source record and checks it belongs to the signed-in user; opening a conversation link additionally rechecks chat access, so a revoked share is refused (403) instead of opened. The client discards a snapshot built for a different account.

### Alert records

`assistant_alerts` documents may now carry optional `suggestion` (`key`, `fingerprint`, `why`, `observed[]`, `hypotheses[]`, `checked[]`, `nextStep`) and `evidence[]` (`id`, `kind`, `label`, `href`, `source`). `POST /api/assistant/alerts` and `createAssistantAlertRecord` accept and sanitise them. Producers should put only what was actually observed in `observed`, guesses in `hypotheses`, and what was searched in `checked`: a missing record is not evidence of anything about the supplier.

### Dismissals and Start

Dismissals live in the server-only `assistant_island_dismissals` collection (document id derived from the user id and the suggestion key). A dismissal applies to the evidence `fingerprint` it was made against and returns only when the fingerprint changes; **Later** returns after 4 hours. **Start** creates a pending task in the existing work task list (`maria-suggestion` tag, facts and guesses labelled apart), so approvals still apply to anything sensitive, and the suggestion does not reappear.

## Desktop sources and consent

Two switches in the existing Rearvy voice setup list cover the read-only, on-device sources. They are **on by default** (nothing is recorded, stored or sent) and can be turned off there at any time. A choice the user makes is remembered (`chosen` in the saved voice state) and is never overridden; a saved `false` that was only the old unset default is treated as on, so installs that predate the default get the notch status too. Every other permission (microphone, screen, text insertion, notifications) still starts off.

- *Now playing on the notch* (`mediaPlayback`): one PowerShell process reads the current Windows media session (title, artist, supported controls) every 2 s and reports changes. Play/pause/skip run a short PowerShell. The track's cover art is read once per track (re-read for the first few polls, since players often update it late), re-encoded to a JPEG of at most 160 px and sent as a base64 data URL; apps with no art, or art that cannot be decoded, just show without it. When a track has no cover the desktop console logs one line saying why (`[Rearvy] Now playing cover art for "…": the app offers no cover | error: …`), so a missing image can be diagnosed. The notch UI comes from the web app and the reader runs in Electron, so both must be on the same version. Both the hub and the web wire accept only a bounded (80 k chars) `data:image/jpeg;base64,/9j/…` value, on the media kind only. A track paused for more than 2 minutes is dropped. Nothing is stored or sent.
- *Battery status on the notch* (`powerStatus`): reads charge level and plugged-in state about once a minute and on plug/unplug. The notice shows at 20 % or lower while on battery and clears once recovered past 25 % or plugged in. A PC without a battery stays hidden.

Rearvy's own update download is reported without a new permission. Downloads from other apps are not visible to Rearvy and are not shown; they need a later supported adapter. Unsupported sources (non-Windows, revoked consent, no battery, no media session) simply produce no activity.

WhatsApp: existing WhatsApp channel messages can supply context. Pairing a device does not give Rearvy that device's WhatsApp history, and no historical or cross-device analysis exists without a supported, explicitly connected message source.

## Keyboard, focus and click-through

The dock window normally cannot take focus. Only when **you** open the island (click the centre or the badge, or choose an item) does main make it focusable so `Escape` and the arrow keys work. Collapsing, a click in another app (window blur) or leaving the island gives focus back. An automatic open never focuses. Tab reaches the centre button, the badge, the controls and the expanded actions; in the active list `↑`/`↓` move and wrap. Pulsing indicators use `motion-reduce:animate-none` and the shell's reduced-motion rule.

## Tests

```
cd website && npm test                      # includes the island suites below
cd desktop-app && node --test lib/island-hub.test.cjs lib/media-bridge.test.cjs lib/power-bridge.test.cjs lib/update-activity.test.cjs dictation-preload.test.cjs
```

Covered: simultaneous activities, priority and pinning, truthful progress, start/stop and every action route, pending approvals surviving collapse (and not approving on expand/collapse), dismissal persistence and resurfacing, Later, stale data, revoked access, account switching (adapters, snapshot parsing, server isolation), unsupported desktop capabilities, consent gating, long text, keyboard navigation and reduced motion.

## Verification status

Checked: the unit, server (in-memory Firestore) and DOM suites above; the production components rendered in Chromium (compact 390 × 56 shell, expanded card, `+N` list, suggestion, long text); lint on the changed files.

**Not verified:** an installed Windows build. The PowerShell media and battery scripts, the focus hand-off (`setFocusable`/`blur`), native click-through over the expanded card, multiple monitors and display scales, and a real update download have not been run on a Windows machine. Their logic is unit-tested with injected processes and clocks. Run the installed-app check before release.
