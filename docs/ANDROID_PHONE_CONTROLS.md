# Android phone controls

Rearvy Chat and Maria (text and live voice) accept these direct commands:

| Request | Action |
| --- | --- |
| “In the next 15 minutes, close the phone.” | Schedule screen lock and screen off. |
| “Lock my phone in 23 minutes.” | Replace the previous screen-lock timer. |
| “Lock my phone now.” | Cancel timers and lock immediately. |
| “For the next 26 minutes, I want you to keep the phone open.” | Keep the unlocked screen awake across apps for a bounded period. |
| “Keep my screen on for 90 seconds.” | Replace the previous awake session. |
| “Cancel the phone timer.” | Cancel the lock timer and stop the awake session. |
| “Phone timer status.” | Report active device timers. |
| “Open Maps.” | Request Android to launch the matching installed app. |

Durations accept whole seconds, minutes or hours, with a maximum of 24 hours. App matching uses an exact, case-insensitive launcher label or an exact package name. Duplicate labels require a package name; no arbitrary app is selected. Questions, quoted instructions, negations and compound requests do not trigger local controls. This is a bounded direct-command vocabulary, rather than a universal natural-language device agent.

## One-time Android setup

Locking needs the Android screen-lock device-admin grant. Only `force-lock` is declared: no erase, password modification, or uninstall privileges. A delayed lock also needs **Alarms & reminders** access on Android 12+. If a grant is absent, Rearvy opens the relevant Android settings and explains that the user must repeat the command afterward; it does not silently queue the action. To uninstall after enabling device admin, first deactivate Rearvy in Android's device admin settings.

Keeping the screen awake requires notifications and **Display over other apps**. A foreground service owns a noninteractive 1×1 overlay with `FLAG_KEEP_SCREEN_ON`; it never receives taps or captures the screen. Its notification includes **Stop**. The user must initially unlock and turn on the screen. The power button, a screen-lock command, signing out, changing accounts, ending the service, or restarting the device ends the awake session. Expiry releases the awake flag and restores Android's normal timeout; it does not forcibly lock the phone.

Lock and awake timers can coexist: the lock deadline takes precedence. Device locks may require the PIN/password/pattern afterward, depending on Android's policy. Rearvy never unlocks or bypasses authentication.

## Architecture and lifecycle

- `PhoneCommand.kt` recognizes only direct commands. Local execution runs before the cloud chat request. Device-command turns are shown in the current conversation without creating a separate backend chat turn.
- `PhoneControls.kt` validates authentication, requests system setup, resolves installed apps and schedules locks. No network calls or LLM tokens are needed for typed phone commands.
- Live Maria calls the existing `ask_rearvy` tool; the engine executes the latest actual user transcript, not generated tool arguments. Completed phone results are cached per voice turn to avoid repeated actions.
- Locks use `AlarmManager.setExactAndAllowWhileIdle` with monotonic time. A private receiver checks a persisted unique token, boot count, owner account and deadline before locking. Scheduling survives ordinary process death. Replacement/cancellation invalidates stale deliveries. Reboot intentionally cancels timers. Force stop, permission revocation and OEM restrictions can interrupt alarms; status does not guarantee future Android delivery.
- Awake sessions are deliberately not restored after process death or reboot. They use no screen wake lock and cannot wake a powered-off or locked screen. Android/OEM overlay handling must be verified on supported devices.
- Account changes cancel device timers through the existing application-scoped Maria engine. No screenshot, attachment, web content, remote worker response or model reply can invoke this device boundary.

## Scope and remaining platform work

This increment adds app launching and timed screen controls. It does **not** establish Windows feature parity or automation inside arbitrary Android apps. Existing phone features include voice, dictation keyboard, sharing into Rearvy, meeting recording, image analysis, workspace tasks and notifications. Cross-app navigation/typing/tapping, live screen capture, contacts/calendar integrations and other system controls need separate Android integrations and permission UX. Shutdown/reboot and silent unlocking are not offered by this implementation.

## Validation

Run from `android-app`:

```powershell
$env:ANDROID_HOME = "$env:LOCALAPPDATA/Android/Sdk"
.\gradlew.bat :app:assembleDebug :app:testDebugUnitTest :app:lintDebug
```

`PhoneCommandTest` covers the requested timers, basic controls, exact app requests, bounds, negatives, informational text and compound commands. On a dedicated emulator/device, verify permission denial and grant, timer replacement/cancellation, screen timeout while another app is foreground, manual power-button override, locking while Rearvy is backgrounded, sign-out and restart. Test both default and OEM Android power management before release. Foreground-service special-use declarations must be included in the Play release review.

`ScreenAwakeWindowTest` checks Android WindowManager's actual hold-screen owner across apps and after cleanup. `PhoneTimerIntegrationTest` checks scheduled screen off, stale alarm deliveries after replacement/cancellation, and automatic awake-service expiry. The integration tests require a signed-in emulator test account and exact-alarm access. They temporarily activate the screen-lock admin through the emulator shell when needed, then deactivate it. Do not run these screen-lock tests on a personal device.

Build the instrumentation APK with `:app:assembleDebugAndroidTest`, install both APKs with `adb install -r`, and run the two test classes with `adb shell am instrument -w -e class <fully-qualified-class> com.rearvy.android.test/androidx.test.runner.AndroidJUnitRunner`. Use an explicit emulator serial for every adb command. Direct installation preserves the emulator's sign-in session; Gradle connected-test cleanup can uninstall the app. Restore any shell-granted exact-alarm access to its previous app-op mode after testing.

Local verification on December 2, 2026: debug APK built; all 33 Android unit tests passed; all four new emulator tests passed. Lint reported zero errors (existing and advisory warnings remain). Physical-device/OEM testing, permission-denial UX, process-death/reboot behavior, and live microphone-to-tool dispatch remain to be verified before release.

Platform references: [DevicePolicyManager](https://developer.android.com/reference/android/app/admin/DevicePolicyManager), [exact alarms](https://developer.android.com/develop/background-work/services/alarms), [window flags](https://developer.android.com/reference/android/view/WindowManager.LayoutParams#FLAG_KEEP_SCREEN_ON), [background activity starts](https://developer.android.com/guide/components/activities/secure-bal).
