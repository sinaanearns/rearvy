# Rearvy desktop voice setup

The blue globe in the desktop notch starts Maria when clicked. Click it again to stop Maria and release voice capture; click it to restart. The same control stays available in Maria's listening, working, and reply panels. It supports keyboard focus and native button activation, with Start Maria/Stop Maria labels. Starting is unavailable while dictation is recording or processing, while stopping an active session remains available. The separate Ask Maria button has been removed; microphone dictation, Memory, and Open Rearvy retain their existing controls.

A first manual desktop launch opens `/desktop-setup` before the usual sign-in or chat entry. Existing deep links and development preview routes are preserved. After setup is completed, later launches use the original destination.

On Windows, Maria's floating notch stays hidden until sign-in. The first signed-in session asks whether to keep it running or close it; that choice is saved for the account on this device. The notch does not listen unless the user starts a voice action.

## Check your daily AI allowance

Hover over the small green ring beside Maria's controls. The circle enlarges and
shows the live reset countdown inside it, with hours, minutes and seconds on three
lines. There is no popup. The idle ring indicates the allowance left. You can
also ask Maria **"How much AI usage do I have left?"** or **"When is my daily reset?"**.
These checks do not spend a daily AI request, including when no allowance remains.
The daily reset is **5:30 AM in India** (midnight UTC).
While the ring is hovered or focused, a live hours/minutes/seconds countdown shows the time
until reset. It uses the server's remaining duration and refreshes the allowance
when the countdown reaches zero. The timer stops when the countdown is hidden.

Rearvy's current daily allowance counts requests. A remaining daily token balance
is not tracked, so Maria explains that rather than treating the conversation's
context-window tokens as a daily quota. A grey unknown indicator means the
allowance has not been verified, you are signed out, or this mode has no Rearvy
daily request allowance; hover to see the reason.

Ask Maria for request counts and whether the account or shared pool is used up.
After the desktop wakes past the reset, the old balance is hidden immediately
while the current allowance is fetched, even if the network is slow.
The main desktop window announces account switches to the same-origin dock.
If the dock still holds the previous account, it reloads to read Firebase's shared
sign-in persistence and fetch the selected account's allowance. This notification
contains an account identifier only, never a password or authentication token.

## First-run experience

1. Click **Begin setup**. Maria speaks a welcome, and a slow, peaceful instrumental plays softly. The existing Maria orb reflects speech. Background sound and spoken welcome have separate controls; neither needs microphone access. Music fades down while Maria speaks and stops when the page is hidden or left.
2. Enter the name Maria should use. It is saved as a device preference, without overwriting the account profile.
3. Use the existing Google authentication flow or sign in with email. Desktop Google authentication opens the system browser and returns through the existing Rearvy authentication bridge. Google sign-in identifies the user; it does not connect Gmail, Drive, Calendar, or other apps.
4. Choose device permissions individually. Every permission starts off. Continue is available even if all permissions remain off. Apps request their own connection scopes separately, and action review remains in place.

The checklist separates microphone recording, text insertion, requested screen context, reminder notifications, and two optional notch switches (now playing, battery status; both off by default, see [LIVE_ACTIVITY_ISLAND.md](LIVE_ACTIVITY_ISLAND.md)). It describes speech processing, temporary clipboard use, saved screenshot attachments and lock-screen notification exposure. App consent is separate from operating-system permission; a system denial is never shown as an app grant.

## Welcome music

`website/public/audio/rearvy-peaceful-welcome.mp3` is an original instrumental generated with ElevenLabs Music v2 for this welcome screen: sparse felt piano, warm ambient pads, a slow pace, and no vocals or percussion. The 90-second source was normalized for quiet background listening, joined with a six-second circular crossfade, and encoded as an 84-second stereo MP3 loop (48 kHz, 128 kbps, approximately 1.3 MB). Generation ID: `QsDM1MRZvWIo4axhgUI5`.

The existing welcome-audio controller loads this same-origin static asset only after setup begins with background sound enabled. No ElevenLabs account, key, or generation request is needed during playback. The decoded buffer loops without playback timers, fades in gently, and drops in volume during Maria's speech. Muting during loading stays muted when decoding finishes. Leaving setup aborts loading, stops the source, releases the buffer, and closes the audio context; a late decode cannot restart it. Failed loading leaves setup and spoken welcome available.

## Permission enforcement

`desktop-app/lib/voice-permissions.cjs` owns device consent in the main process. It persists `voice-permissions.json` in Electron's user-data directory with atomic, serialized writes and private file permissions where the platform supports them. No account tokens or recordings are stored in that file. Unknown grants, invalid values, unsupported versions, and a missing or corrupt file cannot enable access. A failed write leaves the prior permissions in effect.

Only the trusted main `/desktop-setup` page can change grants, welcome preferences, or setup completion. The dedicated dock may read state, select a microphone, open setup, and open an allowlisted system sound-settings destination. Subframes and unrelated renderers are rejected. Both windows receive permission-change events.

Chromium microphone requests, dictation, voice sessions, chat screen capture, cursor context, dictation paste, and desktop reminder notifications check the corresponding grant. Revoking the microphone stops active capture; changing the microphone ends the current voice session. Revoking screen context clears gesture and pointer overlays. Screen and paste requests recheck consent after asynchronous work, so a late result cannot bypass revocation. Approved desktop automation has its existing additional workflow and workspace policies.

On macOS, microphone access uses the OS permission request and text insertion checks Accessibility access. Screen context also remains subject to Screen Recording access. On Windows, app consent controls these features even where Windows does not show a separate per-app prompt.

## Microphone recovery

Microphone failures and an initial voice session that hears no speech for 15 seconds show **I couldn't hear you**, with **Change mic**, **Sound settings**, **Permissions**, and **Try again**. Unrelated calendar or screen errors do not trigger microphone help. Speech arriving after the notice dismisses it.

The microphone picker lists actual available audio inputs. The chosen device is used for dictation and voice chat, and a disconnected selection reports a problem instead of silently choosing another microphone. Maria voice chat starts through Ask Maria. Idle wake detection has been removed, and old wake-listening grants are ignored. Stopping while a permission request is pending prevents a later stream from being retained.

## Point and circle

With **Screen context** allowed and Maria in an active voice conversation, hold **Ctrl + Alt** and move the cursor to trace or circle an item. The transparent trail ignores mouse input and does not take keyboard focus. Release the keys and ask about “this”, “that”, or the circled area within 20 seconds. Plain pointing remains available without drawing.

The existing native shortcut hook observes the gesture only during the active session; ordinary cursor movements are discarded. Gestures contain at most 256 points, drawing ends after 30 seconds, and session end or revocation clears them. A requested capture uses the gesture's original display, maps display coordinates to image pixels, and marks the screenshot for the existing authenticated chat. Gestures crossing monitors are limited to the original display. Drawing alone never takes a screenshot or performs an action. Requests and approvals use the existing owner-scoped chat route.

The circle gesture needs the desktop native hook; the existing dictation button and plain pointer capture continue to work when that hook is unavailable. Native microphone, OS prompts, physical cursor interaction, and a complete authenticated voice conversation should be exercised on the target installed build before release.

### Cursor actions

**Move this**, **Merge those**, and **Add that** now attach the requested pointer context and take the existing chat/tool route. Polite requests, plural references, and related drag, place, combine, group, insert, and attach commands also work. Ordinary tasks such as adding a reminder or moving a meeting do not acquire pointer context through this action detector.

The final spoken pointing command is preserved if the voice agent rewords it, including its destination. A circle is described by its complete marked region. An arrow includes the trail's start and end in screenshot pixels; the endpoint ring is not treated as the centre of a circle. The drawing and screen access still use the existing permissions, monitor mapping, limits and expiry.

**Add that** is a new pointed request even when a calendar or approval card is waiting. **Add it**, **Create it**, **Confirm**, and the card buttons keep their existing approval behavior. Pointer actions are excluded from the card-reply duplicate filter. Mixed requests such as “Merge those and analyze my screen” retain tools when the desktop request includes the screenshot; approval continuations retain that original attachment, while an older image cannot supply context for a later request. Plain screen questions keep their read-only routing.

Capture and annotation recheck screen consent. If the bridge is absent, capture fails, or access is revoked, the pointed request fails with guidance instead of reaching the model without its target. The target is sent to the existing authenticated chat with its normal tool and action approvals. If an operation, target, or destination is ambiguous, Maria is instructed to ask before acting; completion must come from an execution result. A phrase alone cannot create a new integration or perform an unsupported application operation.

Checks cover command recognition, protection of waiting cards, original voice wording, queued voice turns, annotated attachments, capture failures, revocation during annotation, full circle/arrow geometry, and retention of action tools through screen analysis and approval continuations. Physical pointing/action verification still requires the updated desktop build and the user's signed-in account.

## Verification

Focused tests cover safe defaults, persistence failures, concurrent writes, revocation, IPC sender and subframe boundaries, OS denial, allowlisted sound settings, microphone constraints and errors, stopped voice startup, gesture limits/expiry, and multi-monitor mapping. Run `npm run check:active` before a release. Browser visual verification does not establish installed-desktop microphone or authentication success.
