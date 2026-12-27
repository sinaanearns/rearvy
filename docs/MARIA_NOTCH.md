# Maria — Autonomous Voice & Companion Assistant (The Notch & Island)

Maria is Rearvy's **living, voice-first companion and executive assistant**. Unlike robotic text-to-speech tools, Maria talks naturally, laughs, cracks jokes, sings, and connects authentically as a genuine companion and indispensable team member.

### Core Maria Directives
- **Living Personality & Companion**: Expressive, natural conversationalist designed to connect authentically, provide humor, companionship, and high-IQ executive counsel.
- **Proactive Outreach**: Initiates contact and sends messages ahead on its own when context demands attention—alerting on market shifts, incoming client opportunities, or pending deadlines.
- **Autonomous Presence Management**: Decides on its own when to open, close, or start listening based on real-time activity and user workflow.
- **Unrestricted Productivity**: Operates with full execution autonomy to solve problems without synthetic roadblocks.

The centre of the notch is a live activity island that shows what Maria and Rearvy are doing and what needs you; see [LIVE_ACTIVITY_ISLAND.md](LIVE_ACTIVITY_ISLAND.md). The panel, reminder pill, and notetaker pill are presented through the island.

Maria lives in a black notch that hangs from the top edge of the screen. At rest it is a quiet 216×10 tab. Hover to open the 390×56 toolbar (dictate, Ask Maria, Memory, Open Rearvy). Listening shows a small globe at the left; working shows four rising dots. When she has something to show, it grows into an interactive card panel: her natural answer alongside an actionable card for the result. Say "Bye Maria", or press the close button, to put it away.

Voice-to-action means the result of a request is a card you can act on, not a paragraph:

| You say | Maria shows | What happens next |
| --- | --- | --- |
| "Email David that the designs look great" | **New Message** card: To, subject, body | Nothing is sent. Say "send it" or press **Send**. "Save as draft" saves it in Gmail instead. |
| "Schedule a design review with David Thursday at 2, with a Meet link" | **New Event** card: title, time, guests, Google Meet | Nothing is created. Say "create it" or press **Create**. Guests get the invitation only then. |
| "List last year's tax returns" / "Find that PDF" | A file table: name, size, date modified | Click a row to show the file in Explorer. |
| "Find that email from Maya" | A list of matching emails | Click a row to open the thread in Gmail. |
| "Remind me to send Maya the deck at 5" | "I'll remind you today 5:00 PM" | At that time a pill appears under the notch. Hover it for **Snooze 10 min** or the dismiss ×. |
| "Who is this person?" (cursor on a name or page) | A blue ring circles the cursor while Maria reads the screen | The answer appears as text. |
| Send a Slack message, create a Notion page or Drive file | An approval card | Press **Approve**, or say "yes" when it is the only thing waiting. |

A blue confirmation pill ("Email sent ✓", "Event created") shows under the notch for a moment. Finishing the last card clears its old draft text and returns to the globe, with the pill 96 pixels below it. Other pending cards and the active voice session stay available. Email confirmations use the white Gmail tile shown in the reference. The screen between the notch and the pill remains clickable. Motion follows the device's reduced-motion preference.

## History tab

Double-click the notch to open Maria's history inside it: the conversation only, searchable, newest first. Double-click again, `Esc`, the X or a click elsewhere closes it. The tray item (**Maria history**) and `Ctrl + Alt + Shift + H` open or toggle the same tab; "show me what you did" opens it by voice. Details and files: [AI_ACTIVITY_PANEL.md](AI_ACTIVITY_PANEL.md).

## Maria's orb and offline

Maria's orb (`notch/globe-orb.tsx`) is a bubble of the homepage's sky: the same periwinkle-to-navy gradient, glow and cloud wisps as `.rearvy-sky`. It is the default look everywhere the orb appears (toolbar, panels, history tab, the homepage and download mockups); the clouds drift faster the busier she is. (Before this it was an earth-blue globe.)

When the device reports no network the notch minimises on its own to that orb, drifting at the top of the screen, and Maria **falls asleep**: over about four seconds the sky turns from the day blue to pink dusk and then to a dark blue night, the clouds fade and the orb settles into slow breathing (`notch/offline-bubble.tsx`; the layers and keyframes are in `notch.module.css`). Voice, dictation, any request in flight and any open panel are stopped first, so nothing that needs the network keeps running behind it. There is no text: the orb is the whole message, and it wiggles slightly if you try something that needs the network. When the connection returns she wakes: the night lifts back to the day sky for about 1.6 seconds, then the notch returns (`use-online-status.ts`, `notch/offline-stage.ts`). With reduced motion the animations are replaced by the final state.

If the dock window itself is loaded or reloaded with no network, the service worker (`public/rearvy-sw.js`) serves `public/dock-offline.html`, a transparent page with the same orb, falling asleep the same way, that reloads when the network returns and exposes only the bubble to the mouse. Every other page still gets `offline.html`. Before this the dock window showed that full-page "You are offline" message as a black box over the desktop. Limit: `navigator.onLine` only knows whether a network is connected, not whether the internet works, so a Wi-Fi link with no internet behind it does not trigger this.

## Daily AI usage ring

A small green ring sits beside Maria's existing controls in the expanded toolbar
and live island. Hover, focus, or click it to see the percentage left, the number
of AI requests available today, and the next reset in the device's local timezone.
It shows the actual remaining allowance, including any constraint from the shared
free allowance. Loading, offline, signed-out, and disabled-allowance states show an
unknown indicator instead of a full ring.

Ask **"How much AI usage do I have left?"** or **"When is my daily reset?"**.
Maria reads `GET /api/ai/usage` directly. The main chat answers usage-only questions
from the same counters without calling a model, and stores the exchange in its
normal history. These checks do not spend a daily AI request and remain available
after daily exhaustion. Ordinary work still goes through the existing allowance,
authentication, tools, and approval checks. Each model-backed chat also receives
the authoritative allowance after its current turn has been counted.

The current daily policy counts **started chat requests**, not tokens. Maria
reports that distinction explicitly: daily token balance is not tracked. The
model's per-turn context-window meter and a provider's account-wide token limits
cannot supply a user's remaining daily allowance. AssemblyAI voice sessions and
other AI services retain their own limits.

The reset is midnight UTC (**5:30 AM in India**). The dock refreshes on hover,
focus, completed chat/approval work, once per minute, and at the server's reset
boundary. Server time determines when the old balance expires. Reads are aborted
on account changes and cleanup; old account data is immediately masked. Tooltip
content is portalled outside the scrolling panel, inside the dock's native hit
region host. The existing silhouette and controls are retained.

Tests cover the real read-only API and chat handler with isolated account/store
fixtures, atomic counter reads, exhaustion, UTC rollover, device timezone,
account-switch races, delayed reset responses, offline states, percentage
precision, and actual React hover/focus/click behavior. Real signed-in voice and
native Windows hover are separate release checks. The packaged UI proxies the
usage endpoint to the fixed hosted backend, so that endpoint must be deployed
alongside any desktop release containing the ring.

## Guiding pointer ("show me where")

Inspired by Clicky, OpenClicky and Flippy. Ask Maria "Where is the export button?",
"Show me where the settings are" or "Walk me through this form" and a small blue
pointer leaves your cursor, glides to each control she names and shows a caption
("Step 2 of 3"), then removes itself. It is click-through and never takes focus.

- **Protocol.** The screen-answer route (`/api/voice/screen-answer`) tells the model the screenshot's pixel size and lets it add `[POINT:x,y:label]` after the sentence that mentions a control (up to six, in order). `lib/voice/notch/point-tags.ts` turns them into 0..1 fractions, drops anything outside the picture and strips every tag, so they are never spoken or shown. Without the image size the route offers no pointing.
- **Two-step screen answers.** `/api/voice/screen-answer` (`lib/voice/notch/screen-pipeline.ts`) first asks the vision model (task `screen_analysis`) only for a text report of the screen: visible text, layout, what the cursor is on, element positions. A separate text model (task `chat_assistant`, so whichever text provider is healthy, such as Groq or OpenRouter) then writes the spoken reply and the `[POINT]` tags from that report and never receives the picture. If either step fails, the vision model answers directly, as it did before. This costs one extra model call and some latency per screen question, and pointing accuracy depends on the positions the vision model reports. Each step's duration and outcome is logged by the server as `Screen answer step` (`report`, `reply`, `direct`, with `ms`, `ok` and the time left), followed by `Screen answer done` or `Screen answer produced nothing`; in development these lines also land in `website/.next/dev/logs/next-development.log`. Separately, the chat route sends only the most recent screenshot to the model (`keepOnlyLatestImages`): older ones become a short note, because some providers reject a prompt with more than one image.
- **Intent.** `isGuidanceRequest` (in `notch-intents.ts`) recognises "where is / where do I click / show me where / walk me through / which button". It is deliberately narrow so "how do I bake bread" never captures the screen.
- **Never sends you to the chat.** Maria no longer says "open Rearvy to review". When something needs an approval she cannot take in the notch, she says so and that she has not done it.
- **Desktop.** `desktop-app/lib/pointer-guide.cjs` draws it. The main process validates the targets again (six, fractions only, plain-text labels), aims at the display that was captured last, and hides the pointer when screen-context permission is revoked, when the dock closes or when a new request starts.
- **Steps that wait for your click.** A step the user must do themselves is tagged `[POINT:x,y:label:click]`. The pointer glides there, pulses and waits; the walkthrough moves on only after a real click within 80 pixels of that spot (read through the global mouse hook already used for dictation), and ends quietly after 30 seconds without one. **Esc** stops any walkthrough. The main process drives the steps (`pointer-guide.cjs`); the page only draws.
- **Hold Ctrl + Alt to circle.** Circle-only, like holding Ctrl + Win dictates but with no recording and no transcribing. After a 0.3 s hold the notch says "Circle what you want to ask about" and a blue trail follows the mouse. Let go and Maria answers "what is this?" about the circled spot (marked on the screenshot, with the usual pointing), shows it in the notch, and speaks it in her own voice: the live voice session opens with the answer as its first words (not the browser's built-in voice), then listens so you can talk back. What she said is kept in her conversation, and every screen answer and lesson is added the same way; the screen-answer route is stateless, so the last eight turns are sent with each screen question (`history`, bounded and treated as context, never instructions). That is how a follow-up like "the video I liked, the one I just circled" has context. Letting go without drawing shows a hint. (Fn cannot be used: Windows apps never see it on most laptops.) Ctrl + Alt is also AltGr on many keyboards, so a quick tap does nothing and any other key pressed during the hold cancels it (`desktop-app/lib/ask-shortcut.cjs`); adding Win turns it into the dictation chord. It does nothing while dictation runs or a live voice session is open (then the circle goes with your next spoken question, as before) and needs screen-context permission only.
- **Teach me this.** "Teach me this", "show me how to…", "walk me through…", "draw how this works" (`lib/voice/notch/teach.ts`) take a screenshot and ask for a lesson of up to eight steps (`TEACH_SYSTEM_PROMPT` in `screen-pipeline.ts`). Besides `[POINT]` the model may attach `[BOX:x,y,w,h:label]`, `[ARROW:x1,y1,x2,y2:label]`, `[CIRCLE:x,y,r:label]` and `[NOTE:x,y:text]` to each step. `desktop-app/lib/pointer-guide.cjs` draws them over the desktop with a draw-on animation on dark label cards; earlier steps dim instead of vanishing, so a diagram builds up; `:click` steps wait for your real click. Up to 8 shapes per step and 24 per lesson, all validated again in the main process (fractions only, plain text). The lesson first decides which of three kinds it is. (1) How to use the software on screen: steps on the interface. (2) The content on screen, such as a diagram, article, chart or a body part: it teaches the subject itself (if you circled something, that is the subject; "this" with no new circle means what the last exchange was about), boxing the parts, drawing arrows for how things flow or connect and adding short notes. (3) Software or a skill that is not on screen (no editor open, say): it says what to open and adds `[VIDEO:search words]`. A video is never offered for (1) or (2), and the desktop ignores a video tag if the lesson drew anything. The desktop then searches the web for one YouTube video (`/api/voice/tutorial-video`, only single `youtube.com/watch` links are accepted) and shows it as a card in the notch whose row opens the video; if none is found the row opens a YouTube search instead. A lesson has a total time budget of 85 seconds (the vision report 25 s, the lesson 30 s, each trimmed to what is left; the last-resort direct answer only if 15 s remain), well inside the 120 s Maria's voice session allows a request; when the time is gone it fails quickly with an error instead of hanging. A concept that is not software is taught with a small diagram of notes and arrows in an empty area.
- **Tour.** "Give me a tour", "show me around" or "what can you do" makes Maria explain herself and point at her own Dictate, Memory and Open Rearvy buttons (`lib/voice/notch/tour.ts`). It reads no screen content.
- **Help when I'm stuck** (opt-in, per app). Say "help me when I'm stuck in Blender", or just "help me when I'm stuck" while that app is in front. `desktop-app/lib/help-mode.cjs` then counts keys and clicks (only their timing, never which keys), reads only the foreground app's name (the window title is dropped), and never looks at the screen. If you were busy in a chosen app and then stop for 25 seconds (not longer than 3 minutes), a "Need a hand in Blender?" card appears in the notch with **Help**, **Not now** and **Don't ask in Blender**. Not now doubles the wait for that app (10 minutes, then 20, up to an hour). Only **Help** captures the screen, through the normal guided screen answer. "Stop helping me when I'm stuck" turns it off. The choice is kept in `help-mode.json` on this device. It needs the screen-context permission; nothing runs without it.
- **Not built:** tips while you work, and a local control bridge for other agents (a localhost port that any local program could use to drive the pointer or capture the screen, which is more attack surface than it is worth for now).

## Waking Maria: no greeting, a sound and a ripple

Maria starts silently: there is no spoken "Hi, I'm Maria..." when a voice session opens, and the main window no longer speaks a first-run welcome. Clicking the orb to wake her plays a short animation (the orb pops and two soft sky-coloured rings ripple out, kept inside the button's height so the notch shape does not clip them) and a short sound, `website/public/audio/maria-wake.mp3` (about 1.4 s). The sound was generated once with ElevenLabs Sound Effects and is a plain static file, so playing it needs no key and costs nothing; to change it, generate another and replace the file. A line a caller supplies (a reminder or a result being read back) is still spoken first.

## Maria's own cursor

When Maria operates the computer for you (click, click element, move mouse in the desktop automation), `desktop-app/lib/agent-cursor.cjs` shows a purple pointer labelled "Maria" that glides to each place before the real click and ripples on a click. It exists only while she is acting: its window is created on her first move and destroyed 2.5 seconds after her last one (or after five minutes at most). It ignores the mouse and keyboard focus. The real system cursor still moves as before, because the operating system has only one; Maria's pointer shows what she is doing. For element clicks that go through the accessibility backend, the pointer appears together with the click, since the position is only known after it.

A lone app name ("Excel.") is rewritten to "Open Excel" for known apps only (`bareAppNameToLaunchRequest`), because speech recognition often drops the word "open".

## Drawing on the real screen

**Ink (HeyClicky-style tracing):** `[PATH:x1,y1,x2,y2,...:label:colour]` draws a smooth pen line through two to twelve points and ends in an arrowhead, so a lesson can follow the real shape on screen (the bonds of a molecule, the route of a signal, the order of a sequence). Coloured shapes glow in their colour, and their labels are solid pills in a deeper tone of that colour with white bold text, as in the HeyClicky demo video. The lesson prompt asks the model to trace the actual parts of a diagram, label each traced part, and draw each trace right after the sentence that explains it so the drawing appears as Maria speaks. The coordinates are only as good as the vision model's reading of the screenshot; a trace can sit a little off a thin line.

Lessons can draw on the live screen with `[BOX]`, `[ARROW]`, `[CIRCLE]`, `[NOTE]`, `[HIGHLIGHT]` (translucent marker), `[UNDERLINE]`, `[POLY]` (three to eight corner points) and `[CURVE]` (curved arrow). Every shape may end with a colour (`red`, `blue`, `green`, `yellow`, `pink`, `orange`, `purple`), for example `[BOX:x,y,w,h:Kick row:red]`; a coloured shape gets a solid pill label. Colours are looked up in a fixed table on the desktop side, so a model cannot inject styles, and polygon and curve points are validated like every other coordinate.

## Diagrams over the desktop

"Explain Clueso with a diagram", "draw how OAuth works", "sketch how a heart pumps blood" (anything with a create verb plus diagram, flowchart, mind map, sketch or visualise, and no "this"/"that" pointing at something already on screen) is answered with a diagram drawn over the desktop. No screenshot and no screen permission are needed.

- `lib/voice/notch/diagram.ts`: intent (`isDiagramRequest`), the spec the model returns (2 to 10 boxes, up to 14 connections, a spoken explanation), and `layoutDiagram`, which computes positions in code on a 16:9 canvas (columns by longest path, cycles tolerated, no overlaps). The model never writes coordinates.
- `POST /api/voice/diagram`: optional 8 s web search for facts about the subject (so unfamiliar products are not invented), then one `chat_assistant` call returning JSON, retried once. Auth and rate limit as the other voice routes.
- Two styles: `flow` (boxes in columns, for processes, software, concepts) and `figure` (parts placed on an 8 by 4 grid, with `ellipse` or `box` shapes and a colour `tone`, for organs, machines, maps). A figure whose parts collide or lack a place falls back to flow.
- Real pictures: a figure can carry `art`, drawn first and big behind the labelled parts: a ready-made silhouette (`heart`, `lungs`, `cloud`, `database`, `person`, `monitor`, `document`, `globe`) or a custom SVG path from the model (drawing commands and numbers only, 1,500 characters at most, checked again in the desktop app).
- The overlay (`pointer-guide.cjs`, `space: "diagram"`) draws the title, then each column of boxes and its arrows as the pointer explains them, on a translucent panel with "Esc to close". It stays up after the last step (90 s at most) and is removed by Esc or by the next question.
- The voice agent's prompt tells Maria she can draw, so the request is forwarded instead of refused.
- Limits: 6 steps, 12 shapes per step, 40 in total. Never run live against a real model or the packaged desktop app.

## Safety rules this feature follows

- **Draft first, always.** Maria prepares emails and events; she never sends or creates them on her own. `prepareGmailMessage` and the calendar tools still run through the same approval and authenticated routes as the chat cards (`POST /api/integrations/gmail/send`, tool approval on `createCalendarEvent`).
- **"Send" has to be said.** A bare "yes" never sends an email. A bare "yes" confirms a calendar event or approval only when exactly one is waiting. See `website/src/lib/voice/notch/notch-intents.ts`.
- **Only some tools can be approved from the notch** (email, calendar create/update, Slack send, Notion create/update, Drive create). Anything else that needs approval, such as terminal commands, payments or deletions, still sends you to the main Rearvy chat. The allow-list is `INLINE_APPROVAL_TOOLS` in `notch-cards.ts`.
- **A draft waiting on you is never silently dropped** by an unrelated question, and it is not removed by the idle timer.
- **The screen is captured only when the request needs it, and the model decides.** Clear wording ("this person", "from my screen") captures straight away. Otherwise the model has a `lookAtScreen` tool (`ai/tools/look-at-screen.ts`), one of the tools Maria shares with the Rearvy chat on the desktop. When it judges that a good answer depends on what is displayed, it calls the tool; the tool captures nothing. The desktop then takes one screenshot and asks the same request again with it attached: Maria's dock does this inline, and the main and mini chats do it in the shared session layer (`client-chat-sessions.ts`). A request that already carries a picture is never repeated, so it cannot loop. Tools are shared by default; each surface adds what only it can do (for example Maria speaks, workers get mission-only tools). No keyword list and no extra model call. Without the permission, nothing is captured. Ordinary requests, including "send this email", attach nothing.
- **File search is read-only and narrow.** `findLocalFiles` (desktop app only) looks by name in Documents, Desktop and Downloads (including OneDrive copies), never at a path the model chooses, never at file contents, skipping hidden folders, symlinks, `node_modules` and `AppData`. It stops after 3.5 s or 80,000 entries.
- **"Show in Explorer" and "open link" are checked in the main process**: the path must be absolute, inside your profile folders, and exist; links must be plain `https`.

## How it fits together

```
voice agent ──ask_rearvy──▶ dictation-dock.tsx ──▶ /api/chat (tools, approval mode)
                                   │                         │
                                   │            tool parts (email draft, event, files…)
                                   ▼                         ▼
                      notch-state (reducer) ◀── notch-cards.extractNotchCards
                                   │
                    NotchPanel · cards · SentToast · ReminderPill
```

- `website/src/lib/voice/notch/` is plain, unit-tested logic: `notch-cards` (tool result → card), `notch-intents` (spoken confirm/cancel, "pointing" requests), `notch-state` (what the notch shows), `notch-chat` (waiting for an approved tool), `notch-format`, `pointer-context`.
- `website/src/app/dictation-overlay/notch/` is the UI. `dictation-dock.tsx` owns the voice session and drives it.
- **Reminders**: `setReminder`, `listReminders`, `cancelReminder` tools; Firestore collection `reminders` (server-only; the Admin SDK writes it, the default-deny rules keep clients out, so no rules deploy is needed); `GET /api/reminders` and `POST /api/reminders/[id]` (`snooze` | `complete` | `dismiss`). The dock polls every 60 s and fires each reminder at the time the **server** says. "Tomorrow at 9" is resolved with the profile timezone by `lib/reminders/time.ts`, not by the model. At most 200 open reminders per user.
- **Desktop** (`desktop-app`): the dock window is 520×600 and transparent; only the visible regions the notch reports (`set-shape-region`) accept the mouse. This includes the resting tab, curved shoulders, controls, and separate notification pills. Single-rectangle callers remain supported. Regions are validated and clamped in the main process, with a maximum of 16; gaps between surfaces stay outside the native shape. `lib/pointer-context.cjs` captures the display under the cursor, `lib/pointer-ring.cjs` draws the ring (a click-through window that follows the cursor and removes itself after 25 s), `lib/reveal-path.cjs` validates paths and links.
- The voice agent's instructions (`assemblyai-voice-agent.ts`) now tell it that a draft or event is on screen and **not** sent or created, and not to forward "send it" as a new request.

The silhouette and its scoped styles live in `notch-shell.tsx` and `notch.module.css`. The existing card views, voice session, authentication, and approval routes are reused. Panel content scrolls within the overlay, and icon-only close controls appear on keyboard focus as well as hover.

## Things worth knowing

- The dock window cannot take keyboard focus (it must not steal focus from your app), so cards are read-only. To change a draft, say what to change ("make it shorter") and Maria prepares a new one.
- The dock previously had no screen-capture bridge in its preload, so "read my screen" through Maria could not work. It now captures through the dock's own bridge.

## Verification status

The October 3 design update was checked in the live renderer and with the production components in an isolated Electron window on Windows. The native shape accepted separate regions for the 390×56 body and 50-pixel confirmation pill, preserving the 96-pixel gap. Resting, working, listening, confirmation, draft and reminder views were reviewed; narrow layouts and keyboard navigation were checked. Website type checking, source lint (excluding generated release artifacts), and the full test suite passed. This verifies the design and native geometry; the visual fixture does not send email or start a voice session.

Unit tests cover card extraction, spoken commands, the state reducer, reminder time/storage/tools, file search, pointer geometry, window hit-region geometry and the preload surface (all passing). The notch panel, cards, toast, reminder pill and the dock's resting/toolbar states were checked visually in a browser against the reference frames. **Not verified live:** a real manually started Maria voice session end to end, a real Gmail send, a real calendar creation with Meet, the Windows hit-region over a real screen, the cursor ring, the screen capture, and reminder delivery on a real clock. Try those once on your machine before relying on them.

## Not built

The reference site also shows a Privacy panel (transcript/diagnostics toggles). Maria's audio already goes only to the AssemblyAI voice session and is not stored by Rearvy, but there is no settings panel for it yet.

## Android floating orb

Over other Android apps, the folded notch says **Hold to talk**. Hold it to start a live conversation in Maria’s desktop Anna voice, tap to open the compact island, drag to move it, or double-tap for History. The waveform follows the microphone while Maria listens. Speak after her reply to continue in the same conversation. Tap the orb again, say “Bye Maria,” or fold the notch to close the live microphone. The notch also folds after an idle timeout.
