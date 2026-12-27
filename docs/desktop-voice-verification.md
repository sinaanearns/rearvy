# Desktop voice verification — 3 October 2026

The local implementation includes the spoken welcome and quiet background sound, name setup, existing Google/email sign-in, individual device consent, microphone recovery and selection, and deliberate Ctrl + Alt cursor context. It extends the existing desktop voice and chat paths. The notch design and preview are managed separately.

## Evidence recorded

| Check | Result |
| --- | --- |
| Full repository checks | Lint, website types and the full test suite passed: 3,049 passed, one existing skip. |
| Latest native change | All 257 desktop tests passed after adding the check that rejects a permission result when the setup page has been left. |
| Production website build | Compilation, type validation and route generation passed in a separate release snapshot. |
| Packaged application source | The main process, both preloads, permission store/IPC, and cursor gesture modules match the tested working files byte for byte. |
| Packaged local website | `/desktop-setup` and checked JavaScript assets return 200 with the Rearvy runtime header. Unauthenticated audio, chat and reminder requests return 401. |
| Native setup and recovery | The setup name screen renders in Electron. Recording without consent opens the microphone recovery controls. Its Permissions action reopens setup. |
| Local secrets | No environment files are present in the application archive or packaged website. |
| Windows candidate | Installer build completed successfully. Both application and installer signatures validate locally. The signed installer's hash and size match the regenerated updater metadata. |
| Bundled automation | The packaged Python 3.11 and OCR runtime initialize without system Python or live inference. The package scan checked 4,538 application files for local provider keys and environment files. |

The candidate is `desktop-release/voice-setup-20261003/RearvyUserSetup-x64-0.1.34.exe` (558,739,736 bytes). Its SHA-256 is `a7c464ac0d4250a5eb84d711c9f960bb84459c31a5c4ed7599b488446d50c922`. The matching installer and blockmap are also staged in both local download directories. This does not publish them.

Detailed local logs are in `artifacts/voice-finish-active-check.log`, `artifacts/voice-finish-desktop-test.log`, `artifacts/voice-release-final-build.log`, and `artifacts/voice-packaged-runtime.log`. These logs are not release artifacts or authenticated end-to-end proof.

## Checks requiring the installed app and the user's participation

1. Install the local candidate and start Rearvy. Confirm that the spoken welcome and background sound are audible, can be muted, and stop when setup is left.
2. Complete Google or email sign-in in the installed app. Confirm that it returns to setup and then opens the signed-in account.
3. Choose permissions explicitly. Check recording with the chosen physical microphone, denial/revocation, no-speech recovery, and unplugged-device recovery.
4. Start Ask Maria, hold Ctrl + Alt to circle an item, and ask about it. Confirm the correct display and requested context; repeat after revoking screen access to confirm it is blocked.
5. Dictate into a disposable document, reopen the saved conversation, connect the desired apps, and exercise a reminder with notifications both enabled and disabled. Connected services need their actual account consent and configured backend; the unauthenticated smoke checks above do not establish live service success.

The release uses the repository's existing version, 0.1.34, and is a local candidate. Installing it over the same version requires a manual install; no automatic update or public distribution is established by building it. The signing certificate is `CN=Rearvy`, issued by `CN=Rearvy`: it is a local certificate, so signature validity on this machine does not establish trust on other machines. Publication, an installed upgrade, and the authenticated checks remain separate release gates.
