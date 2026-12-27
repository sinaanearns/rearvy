# Meeting notetaker

Rearvy's desktop app notices when a meeting starts, offers to take notes, and
saves a live transcript (and AI-written notes) **on the user's device only**.
Only text is stored, and it is never uploaded to the cloud. Audio is never
written to disk or uploaded for storage.

## How it works

1. **Detection** (`desktop-app/lib/meeting-detector.cjs`, Windows). A meeting is
   *live* when a meeting app, or a browser showing a meeting site, is using the
   microphone right now. Windows records that per application in
   `HKCU\...\CapabilityAccessManager\ConsentStore\microphone` (`LastUsedTimeStop`
   is 0 while an app is capturing). One `reg query` runs every 8 seconds; window
   titles are read only when a browser is capturing, to tell a call on Meet,
   Zoom, Teams, Webex, Whereby, Jitsi… from, say, voice typing. Native apps:
   Zoom, Teams, Webex, Skype, Slack huddles, Discord calls, GoToMeeting,
   BlueJeans, WhatsApp, Telegram. Rearvy's own microphone use (dictation, the
   recorder) never counts.
2. **Prompt**. Maria’s notch drops down with "Zoom meeting detected — Should I
   start the notetaker?" and *Start notetaker* / *Not now* (snooze 2 min). If the
   notch is not loaded, the older small window (`/meeting-prompt`) is used, with
   *Snooze for 2 min*, *Notification settings* and *Not now*. An ignored card disappears after 45 seconds and that
   meeting is not offered again.
3. **Recorder** (`/meeting-recorder`, a hidden capture page). Its status shows as a pill
   hanging from Maria’s notch (level bars, elapsed time, a stop button, then
   *Notes saved* with *Open notes*); the small green window is shown only if the
   notch is not loaded. It
   captures the other people through system audio (Electron loopback, granted to
   this window only) and the user's voice through the microphone, mixes them to
   16 kHz PCM and streams it to AssemblyAI's streaming API with speaker labels.
   The page opens each session with a two-minute token minted by
   `POST /api/meetings/stream-token`; the permanent key never leaves the server.
   Sessions are renewed on disconnect and after AssemblyAI's three-hour limit.
4. **Saving (on this device).** The transcript is saved every 15 seconds and
   when the notetaker stops to `<userData>/meetings/{id}.json`
   (`desktop-app/lib/meeting-store.cjs`, reached over the
   `desktop:meeting:store` IPC; atomic writes, each note tagged with the signed-in
   user's id so a shared computer shows people only their own). The notes
   (overview, key points, decisions, action items) are written once the meeting
   finishes: the desktop app sends the transcript to `POST /api/meetings/summary`,
   which summarises it and returns the result without storing anything, and the
   app saves the notes next to the transcript. Both are in the app under
   **Meetings**; in a plain browser the page explains that notes live in the
   desktop app. Notes are not synced between devices; deleting the app's data
   deletes them.
5. **Ending.** When the call's microphone use stops for about 25 seconds the
   meeting counts as ended. With *Stop when the meeting ends* on (default) the
   recorder stops 90 seconds later, so a recording is never left running.

## Consent

Recording other people needs their consent in many places. The prompt says so,
and **automatic start is off by default**. Turning on *Start without asking*
(Meetings → settings) is the owner's statement that they will tell everyone on
the call. The pill is always visible while recording.

## Settings

Stored per device in `meeting-notetaker.json` in the app's user-data folder:
`enabled` (default on), `autoStart` (default off), `autoStop` (default on).

## Security notes

- Only Rearvy's own pages may drive the notetaker; each IPC call checks the
  sender's origin and route (`assertTrusted`), and the prompt/recorder windows
  can only navigate to their own route.
- System-audio capture is granted only to the recorder window; any other window
  asking to share a screen is refused.
- The cloud meeting routes (`/api/meetings`, `/start`, `/stop`, `/{id}`) were
  removed. Only `/stream-token` (a short-lived transcription token) and
  `/summary` (stateless) remain; neither stores a transcript or notes.
- The IPC store rejects the prompt window, ids that are not 32 hex characters,
  and any note that belongs to a different user id.
- Plain-text files in the user-data folder are readable by anyone with access to
  the user's Windows account; they are not separately encrypted.
- Notes created before this change were saved to the `meetings` Firestore
  collection. They are not migrated and are no longer shown.
- Transcript text is treated as untrusted data in the summary prompt.

## Limits and what is not verified

- Detection is Windows-only. macOS and Linux users can start the notetaker
  manually from Meetings (system-audio capture there needs extra OS support).
- Transcripts are capped at about 800 KB (several hours of speech).
- Speaker labels are generic ("Speaker A"); mixed audio cannot reliably say
  which one is the user.
- The detector, turn assembly, models and PCM conversion are unit tested. The
  Electron windows, loopback capture and the live AssemblyAI session have not
  been exercised on a real call and need one qualification run (Zoom and Meet)
  before release.

## Silent copilot (live suggestions)

While a call is transcribed, the copilot reads the latest conversation and
whispers short private cards: **pricing** (does the arithmetic, suggests the
best number using the owner's saved business notes), **fact check** (a
confident correction when someone states something false), **answer** (a
question answered from business notes or common knowledge) and **suggestion**.
It says nothing when nothing is worth saying.

- **Start:** Meetings -> "Start silent copilot", or turn on the "Silent copilot"
  setting so it starts by itself when a meeting is detected (off by default;
  it implies starting without a prompt).
- **Hidden from the call:** the overlay (`/meeting-copilot`) and the recorder
  window use `BrowserWindow.setContentProtection(true)`, the OS-level flag that
  excludes a window from screen sharing and recording
  (`WDA_EXCLUDEFROMCAPTURE` on Windows 10 2004+, `sharingType` on macOS). It is
  visible on the owner's own display only. It is never focusable, so it does
  not take focus from the call. `Ctrl+Alt+H` hides and shows it.
- **Quiet:** no sound, no notch badge, no recording pill, no system
  notifications (those would be captured in a share). Cards expire after 45 s.
- **How it runs:** the recorder page owns the transcript and sign-in, so
  `MeetingCopilotEngine` (`lib/meetings/meeting-copilot-engine.ts`) decides
  when to check (after the speaker pauses, new words only, at most every 7 s),
  `POST /api/meetings/copilot` returns up to two cards, and the recorder sends
  them over IPC to the overlay, which only draws them. The route uses the
  fast model route and at most 5 relevant saved memories (K=5), and stores nothing.
- **Limits:** facts are model knowledge, not live web lookups; a card can be wrong,
  so treat it as a prompt, not a ruling. Screen-capture exclusion does not
  hide anything from a physical camera pointed at the screen, and an
  old Windows build shows a black box instead of hiding the window.
- **Consent:** recording or transcribing other people without telling them is
  illegal in many places (all-party-consent jurisdictions). Rearvy keeps only
  text on this device and never stores audio, but the owner decides whether
  and how to tell participants.
- **Not verified live:** the content-protection flag on a real Zoom/Meet share,
  loopback capture, and the model's judgement on real calls. Unit tests cover
  card parsing, the check-timing engine, card sanitising and the settings.

## Maria (Rearvy) — Live Call Presence (On-Call + Anonymous Background + Hybrid)

In addition to the local desktop notetaker, Rearvy supports **Maria (Rearvy) on Calls** across Web, Desktop, and Android (`/api/meetings/upcoming`, `/api/meetings/call/**`):

### Three Call Presence Modes (live-switchable mid-call)
1. **Both (`both`, default):** `Maria (Rearvy)` joins the Google Meet, Zoom, or Microsoft Teams call visibly **and** runs an owner-private silent background lane simultaneously from a single deduplicated transcript stream.
2. **On Call (`on_call`):** `Maria (Rearvy)` joins visibly, transcribes with speaker labels, posts to meeting chat, and speaks aloud when manually prompted or addressed via wake word (`"Hey Maria"` / `"Rearvy"`) when voice mode is set to `wake_word_active`.
3. **Silent Background (`background_anonymous`):** No visible bot joins the call. Maria works anonymously in the owner-private lane (and mirrors private copilot cards to Desktop's screen-share-excluded `/meeting-copilot` window).

### Public-Call vs. Private-Owner Firewall
- `generatePublicCallReply` only receives the public call transcript and explicitly promoted owner context—it never injects private copilot whispers or unapproved workspace memories.
- `runOwnerPrivateBackgroundAction` and `generatePrivateCopilotCardsForCall` run with bounded `K=5` tenant-isolated memories and are strictly `owner_private` until the user taps **Have Maria say this** or **Post to chat**.

### Provider Configuration
- Configure either self-hosted **Attendee** (`ATTENDEE_API_URL`, `ATTENDEE_API_KEY`) or managed **Recall.ai** (`RECALL_API_KEY`, optional `RECALL_REGION`), plus `MEETING_BOT_WEBHOOK_SECRET` for constant-time HMAC-SHA256 webhook verification at `POST /api/meetings/call/webhook`.
- Optional TTS (`OPENAI_API_KEY` or `ELEVENLABS_API_KEY`) lets Maria speak aloud in the call; if unset, Maria automatically posts her reply to the call chat.
- If no external bot provider is configured yet, `Silent Background` and `Both` modes still run cleanly in owner-private background mode without failing.
