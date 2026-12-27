# Voice feature audit — 3 October 2026

This audit compares the current desktop and website source with the supplied VoiceOS examples. It preserves Claude's work. The checkout is still being edited; passing checks below apply to the voice files inspected during this audit, not every subsequent edit or the released installer.

## Already implemented in source

- Welcome/name setup, the Maria animation, spoken guidance, and a bundled instrumental with separate sound/voice controls.
- Existing Google/email authentication integrated into desktop setup.
- Individual device permission choices, default-off grants, and native enforcement/revocation.
- Microphone selection and "I couldn't hear you" recovery.
- Deliberate Ctrl + Alt pointer trails/circles and annotated screenshots for supported requests.
- Cursor actions **Move this**, **Merge those**, and **Add that**, including original voice wording, whole circle/arrow context, protection against accidental card confirmation, and action/tool routing. See [cursor action behavior](desktop-voice-setup.md#cursor-actions). This is implemented in source; the installer and physical action checks remain separate.
- Notch answer/action cards, normal saved chats, reminder tools, and desktop reminder notifications.
- Local Whisper wake listening, including Claude's latest pause-handling change, and improved meeting detection.

"Implemented in source" does not establish physical microphone accuracy, audible playback, account consent, or installed-release success.

## Confirmed remaining work

| Item | Evidence and practical effect | Completion needed |
| --- | --- | --- |
| Updated Windows installer | Source manifests are 0.1.35. The staged candidate and download metadata remain 0.1.34. Its packaged route manifest has no cloud-service rewrites; its public assets do not contain the new welcome MP3. Its application archive also lacks the latest meeting-title helper. | Build and validate a new candidate from the final source, then install and test it before release. |
| Direct screen answers | `screen-answer.ts` calls `/api/voice/screen-answer`, but `cloud-service-routes.ts` does not forward that endpoint in the packaged build. The local server excludes private service credentials. A live unauthenticated POST to the hosted endpoint returned 404 during this audit. | Add the fixed hosted-service route, deploy the server endpoint, and cover the request/response path with tests. |
| Files on the user's computer | Packaged `/api/chat` is forwarded to the hosted server. `findLocalFiles` explicitly refuses execution under `process.env.VERCEL`; the chat client has no local-file-search handoff. | Execute this tool through the existing trusted desktop bridge, with validated folder scope and bounded results. |
| Important-email alerts | Gmail listener infrastructure exists, but its `notify` action currently returns matching IDs. The voice dock polls scheduled reminders and has no incoming-email alert subscription. | Connect matched incoming email events to owner-scoped notification delivery and notch cards, with deduplication and notification consent. |
| Saved-task drawer in the voice overlay | Existing voice chats are saved through normal chat. The notch has no searchable saved-task drawer matching the supplied sidebar example. Direct screen answers intentionally create no saved chat. | Agree the intended history behavior with the existing design, then expose existing owner-scoped conversations through the overlay. |

The official VoiceOS site describes cursor context as **point and ask**, and its changelog also documents **hold-to-draw** and prompts with numbered screenshots. Those provide context for the supplied arrow example; they do not establish that Rearvy already executes every indicated action. Sources: [VoiceOS](https://www.voiceos.com/) and [VoiceOS changelog](https://www.voiceos.com/changelog).

## Verification performed now

- All **263 desktop tests** passed, including the new wake-pause and meeting-title tests.
- **131 focused website tests** passed for voice/notch behavior, cloud routing, microphones, reminders, and local-file search.
- Website type checking passed.
- Lint for the inspected files completed with no errors. `desktop-app/main.cjs` is excluded by the repository's lint configuration; its separate syntax check passed.
- Live unauthenticated hosted checks: reminders **401**, voice-agent token **401**, new screen-answer endpoint **404**. A 401 confirms authentication enforcement only; it does not verify a signed-in service call.
- The packaged archive reports version **0.1.34**. Its route manifest and missing bundled assets establish the release mismatch above.

Logs: `artifacts/voice-current-audit-desktop-tests.log`, `artifacts/voice-current-audit-web-tests.log`, `artifacts/voice-current-audit-typecheck.log`, and `artifacts/voice-current-audit-lint.log`.

Browser policy blocked inspecting the current in-app page. No alternative browser surface or direct browser-control workaround was used. This audit therefore does not claim fresh visual verification of that page.

## Installed-app checks still required

- Hear the welcome/music, mute each independently, and confirm playback stops when leaving setup.
- Complete Google sign-in and return to the installed setup/account.
- Choose device permissions; exercise grant, denial and revocation using a physical microphone.
- Say "Hey Maria", receive an audible answer, and exercise no-speech and disconnected-device recovery.
- Circle an item on each display and verify the correct requested context and action approvals.
- Dictate into a disposable document and confirm the original input receives the text.
- Connect the desired Gmail/Calendar/Drive and other accounts; exercise real cards, reminders and email alerts.
- Verify the final installation/upgrade and publish matching release/download metadata.

These user/account/device checks remain distinct from automated tests. No production promotion, installer publication, account sign-in, or permission grant was performed by this audit.
