# Rearvy for Android

Version 0.1.47 (8) keeps Rearvy Auto as the only built-in model. Older saved model choices fall back to Auto. Claude and ChatGPT remain under Provider Accounts. The Worker does not broker provider credentials.

Build 7 routed production text chat and conversation history to the Rearvy Cloudflare Worker with the signed-in user's Firebase token. Build 8 adds owned projects, connected-app summaries, alerts, personal notes, keyword search and WAV transcription. Other APIs use the configured website origin. Custom backend configurations retain their own routing.

Hosted voice uses bounded microphone turns, Cloudflare transcription, the existing chat stream and Android speech playback. Silence ends listening after 10 seconds. Each turn is capped at 25 seconds. Custom backends retain their live voice token flow. Test voice with microphone and speaker hardware before release.

The release manifest excludes the experimental screen task and navigation accessibility services. Phone controls report those commands as unavailable in release builds. Before uploading a bundle, check that the merged release manifest contains neither service nor the BIND_ACCESSIBILITY_SERVICE permission.

Rearvy opens with its logo centered on charcoal. A multiply tint softens the white areas to gray while preserving the dark oval and dot.

Phone commands in Chat and Maria support starting Clock countdowns, opening installed apps, timed screen locking, keeping the screen awake, cancellation and timer status. See [Android phone controls](../docs/ANDROID_PHONE_CONTROLS.md) for commands, Android permission setup and platform limits.

The native Jetpack Compose app uses Rearvy’s workspace palette. A new chat opens with the **What’s next?** starter carousel centered above the composer. If you haven’t sent anything after seven seconds, Maria greets you below the starters. Sending a message fades out the carousel and skips any greeting that hasn’t appeared yet. The **+** menu also offers **Conversation starters** in a new chat. Suggestions are ranked using the current project and recent owned chats. Automatic motion respects Android’s animation and TalkBack settings.

Maria introduces herself in two bubbles the first time she opens a new chat. Later new chats start with a casual check-in. After five completed turns, her text replies can take a more familiar tone when it fits. Progress is saved for the signed-in account on this Android installation. An account with existing personal chats starts with the returning greeting.

Tap the bottom tabs or swipe across the tab bar to switch between **Chat** (Maria’s blue orb) and **Apps**. The glass highlight follows your finger and settles onto the selected tab when you release. The tabs hide while the Android keyboard is open.

**Apps** lists connected accounts and their status. Tap **Add account** on Gmail or YouTube to connect another Google account or YouTube channel in the browser. Sign in with the same Rearvy account if prompted. **Manage accounts** opens the browser settings for first-time connections and other providers. Return to the app to refresh the list.

Tap **+** in the Chat composer to open **Library**, **Meetings**, or **Trading**. Press Back or tap **Chat** to return to your conversation and draft.

Swipe a message left to quote it and start typing a reply. Tap **Cancel reply** to clear the quote and keep your draft. Press and hold a message, including Maria's welcome bubbles, to open the emoji picker. Tap **More reactions** for the wink and other choices. The selected emoji appears in a blue badge at the message's top corner. Choose the same reaction again to remove it. Reactions are saved for the signed-in account on that Android installation. Maria shows typing dots before sending short conversational bubbles. She can add a GIF for a playful reply, celebration, or greeting. A build with GIPHY configured picks from a matching GIPHY category and uses a bundled animation if the catalog is unavailable. Detailed answers and tool results stay together. Turning off Android animations removes the pause between bubbles.

Use **Choose model** above the Chat composer. Routine actions such as starting a timer run directly when requested. Sensitive actions such as placing a call display **Approve** and **Deny** in the conversation. The green ring around Maria's Chat icon fills as the available daily AI allowance runs down. A full ring means none is left.

The model picker marks Rearvy Auto **Free** when the server reports a daily free allowance. Under **Provider accounts**, workspace owners can link or manage Claude in the browser. Sign in with the same Rearvy account and approve using an Admin or Billing account in the Claude organization. Return to Android and select **Claude** for text chat billed to that organization. This requires Rearvy’s Claude linked billing configuration on the web server. ChatGPT account linking requires approval for Rearvy through OpenAI’s commercial Sign in with ChatGPT program.

Type a caption if you want one, then tap **GIF** to search for an animation. The selection sends with the current draft text and quoted reply. GIFs shared from other Android apps support up to 700 KiB and 2,048 pixels per side, and Maria receives a first-frame preview. Android loads GIPHY animations directly from GIPHY and shares their catalog titles with Maria. Maria can reply to the GIF using the surrounding conversation. The hosted worker stores text turns, so a GIF you send may appear as text when you reopen a conversation.

Set the `REARVY_GIPHY_API_KEY` environment variable to Rearvy’s Android client API key before building to enable GIPHY trending and search. Use a dedicated key from the [GIPHY developer dashboard](https://developers.giphy.com/dashboard/) and set it in the Android build environment. The key is embedded in the client because GIPHY requires direct client requests.

Tap the floating circle once to talk to Maria. On the hosted service, each tap starts one turn. Pause to finish speaking or tap again to cancel. The floating circle starts a microphone foreground service for the voice turn so the previous app can regain focus during recording. Double-tap to dictate, then tap once to finish. With Rearvy Keyboard open in a supported field, the transcript goes into that field. Otherwise, with the keyboard closed, Rearvy copies the transcript to the clipboard for pasting. Dictation stops after one minute. Dark red means dictation is active or transcribing. Bright red means Maria is speaking or has a reply or alert. Tap sounds follow Android touch sound and ringer settings.

Long-press the circle for details, then tap **+N** to choose an activity. Fold with the arrow or tap outside. Folding leaves work running. The circle hides on the lock screen and during sign-in. Open **Settings** from your profile for overlay, assistant, media and keyboard controls.

Say or type "Run this in the background: draft a short project update" to request a worker run. With no available coworker, Rearvy creates and runs a manual mission. Check **Workers** for saved runs. The hosted worker supports writing and analysis. Direct phone commands such as "Maria, can you open Settings?" run locally.

For opt-in live Android checks, run `com.rearvy.android.service.LiveOrbTest` with instrumentation arguments `liveOrb` (`voice`, `dictate`, `worker` or `timer`), `orbX` and `orbY` (the circle center in pixels). Use an unlocked signed-in test phone with Calculator, Clock, speaker playback, microphone permission and the overlay enabled. The tests play a phrase aloud and use the real transcription service. Dictation replaces the clipboard. The worker test creates real work and checks for a new completed run. The timer test uses Chrome, checks focus during recording and after dispatch, and requests a real five-minute Clock timer. Verify the running countdown in Clock and remove the Rearvy timer after the test.

For music and video, tap **Media access for notch** under **Maria Device Notch** and enable **Rearvy notch media** in Android’s **Notification access** settings. The notch shows playback from apps that publish an Android media session, with artwork and the controls each app supports. Media session data stays on the phone. Rearvy does not read notification contents.

### Market charts and meetings in chat

Ask “How is AAPL doing?” to see the market close and an inline candlestick chart. Swipe the chart to view earlier candles and use the timeframe controls to change the interval. For listings outside the US, include the exchange suffix, such as `RELIANCE.NS`.

Connect Google Calendar in **Apps** and ask “What meetings do I have coming up?” in a private chat. Meeting times are displayed in your device’s time zone. When the hosted [meeting scheduler](../docs/GOOGLE_CLOUD_MIGRATION.md#schedule) is active, reminders appear in **Notifications** within five minutes of the start. Android push delivery requires Rearvy push notifications and the device’s notification permission. The notch’s **Saved notes** button opens recordings and transcripts over chat.

On a Play-installed build, the notch offers **Download update** when Google Play reports an available update. It shows download progress and offers **Restart to update** once the download is ready.

Expand the notch and tap **Note meeting**, then **Stop & Save**. You can also record or type transcript notes in **Meetings**. Recordings stop and save after two minutes if they are still running. Open **Meetings → Saved Meeting Notes** to read the transcripts and any generated summaries. Notes are stored on this device for the signed-in account. Audio and transcript text go through Rearvy’s existing transcription and summarization services, and the saved transcript remains available if summary generation fails.

Tap the **microphone** beside GIF in Chat to dictate. Allow microphone access if prompted, speak, then tap the stop button. Recordings stop automatically after one minute. Rearvy transcribes the recording and adds the text to the end of your draft so you can edit it before sending.

**Rearvy Keyboard** combines regular typing with Maria dictation. In **Settings**, tap **Set up Rearvy Keyboard**. Enable it in Android’s keyboard settings if prompted, return to Rearvy, and choose **Rearvy Keyboard** in Android’s keyboard picker. Rearvy opens a practice field with the keyboard. Allow microphone access to use the blue Maria button above **P**. Tap it to record, then tap it again to insert the transcript at the cursor. If the original field loses focus after you stop recording or cannot accept the text, the transcript goes to the clipboard. You can switch keyboards from the toolbar and select Rearvy Keyboard in other apps. Dictation uses the signed-in Rearvy account. Password, phone, numeric, and private fields support regular typing and have dictation disabled.

Open your profile at the bottom of the sidebar and tap **API key** to view credits, list keys, or create a key. **Settings** is directly below it.

Maria’s orb uses Dusk while Android reports a working internet connection and switches to Dawn while offline. It switches back automatically when internet access returns.

The Maria Notch stays off before sign-in. On the first sign-in, choose **Keep running** or **Close notch**; Android requests overlay permission only if you choose to keep it running.

Run these commands from the Android project directory with the Android SDK and JDK configured.

The app normally uses the hosted Rearvy API. To test with the local Next.js server from the Android emulator, run the server and pass its port to Gradle, for example `.\gradlew.bat :app:assembleDebug -PrearvyEmulatorApiPort=3000`. The emulator connects through `10.0.2.2`. Chats and projects require the server to have access to the Firebase project used by the signed-in account.

```powershell
.\gradlew.bat :app:assembleDebug :app:testDebugUnitTest
.\gradlew.bat :app:connectedDebugAndroidTest
```

Run the second command on a dedicated test device or emulator. Gradle removes the debug app during connected test cleanup, which can clear its local session.
