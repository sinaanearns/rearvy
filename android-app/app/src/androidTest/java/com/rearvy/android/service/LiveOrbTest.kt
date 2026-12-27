package com.rearvy.android.service

import android.app.KeyguardManager
import android.content.ClipboardManager
import android.content.Intent
import com.rearvy.android.MainActivity
import android.os.SystemClock
import android.speech.tts.TextToSpeech
import android.view.MotionEvent
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import com.rearvy.android.RearvyApplication
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assume.assumeTrue
import org.junit.Test

/** Opt-in device checks. Requires an unlocked signed-in phone, overlay, microphone and audible speaker. */
class LiveOrbTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val app = instrumentation.targetContext.applicationContext as RearvyApplication
    private val engine = app.container.mariaEngine

    private fun tap(x: Float, y: Float) {
        val down = SystemClock.uptimeMillis()
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            if (action == MotionEvent.ACTION_UP) SystemClock.sleep(55)
            val event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, x, y, 0)
            event.source = android.view.InputDevice.SOURCE_TOUCHSCREEN
            try {
                check(instrumentation.uiAutomation.injectInputEvent(event, true))
            } finally {
                event.recycle()
            }
        }
    }

    @Test fun liveOrb() {
        val args = InstrumentationRegistry.getArguments()
        val mode = args.getString("liveOrb")
        assumeTrue(mode in listOf("voice", "dictate", "worker", "timer"))
        check(app.getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == false) {
            "Unlock the test device before running live orb checks."
        }
        runBlocking {
            withTimeout(120_000) {
                val otherApp = if (mode == "timer") {
                    requireNotNull(app.packageManager.getLaunchIntentForPackage("com.android.chrome"))
                } else {
                    Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_APP_CALCULATOR)
                }
                app.startActivity(otherApp.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                MariaOverlayService.isRunning.first { it }
                engine.uiState.first { it.isSignedIn }
                val previousRuns = if (mode == "worker") {
                    app.container.repository.getWorkRuns().getOrThrow().map { it.id }.toSet()
                } else emptySet()
                delay(5000)
                val ready = CompletableDeferred<Boolean>()
                val tts = TextToSpeech(app) { ready.complete(it == TextToSpeech.SUCCESS) }
                try {
                    check(ready.await())
                    val x = args.getString("orbX")!!.toFloat()
                    val y = args.getString("orbY")!!.toFloat()
                    val phrase = when (mode) {
                        "timer" -> "Set a timer for five minutes."
                        "dictate" -> "The blue garden looks beautiful in the morning."
                        "worker" -> "Background task, write a short poem about a blue garden."
                        else -> "Open clock."
                    }
                    tap(x, y)
                    if (mode == "dictate") {
                        delay(90)
                        tap(x, y)
                        withTimeout(8000) { NotchDictation.activity.first { it != null } }
                    } else {
                        withTimeout(8000) { engine.uiState.first { it.isListening } }
                    }
                    delay(600)
                    if (mode == "dictate") {
                        // A resumed, non-focusable activity blocks key delivery to the previous app.
                        var stillResumed = true
                        withTimeout(3000) {
                            while (stillResumed) {
                                instrumentation.runOnMainSync {
                                    stillResumed = ActivityLifecycleMonitorRegistry.getInstance()
                                        .getActivitiesInStage(Stage.RESUMED).any { it is MariaVoiceActivity }
                                }
                                if (stillResumed) delay(100)
                            }
                        }
                        check(NotchDictation.activity.value?.isTranscribing == false) {
                            "Dictation stopped when the microphone activity finished"
                        }
                    }
                    if (mode == "timer") {
                        check(instrumentation.uiAutomation.rootInActiveWindow?.packageName == "com.android.chrome") {
                            "Chrome did not regain focus during voice capture"
                        }
                    }
                    speakAnswer(tts, phrase)
                    if (mode == "dictate") {
                        delay(450)
                        tap(x, y)
                        NotchDictation.activity.first { it == null }
                        check(engine.uiState.value.notchToast?.label?.startsWith("Dictation copied") == true) {
                            engine.uiState.value.notchToast?.label ?: "No clipboard confirmation"
                        }
                        // Android permits clipboard reads only after the test app regains focus.
                        app.startActivity(Intent(app, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                        val clipboard = app.getSystemService(ClipboardManager::class.java)!!
                        withTimeout(10000) {
                            while (clipboard.primaryClip == null) delay(200)
                        }
                        val text = clipboard.primaryClip?.getItemAt(0)?.text?.toString().orEmpty()
                        fun words(value: String) = Regex("""[\p{L}\p{N}']+""").findAll(value.lowercase()).map { it.value }.toList()
                        check(words(text) == words(phrase)) {
                            "Dictated words differ. Expected ${words(phrase).size} words, received ${words(text).size}."
                        }
                        instrumentation.sendStatus(1, android.os.Bundle().apply {
                            putString("exactTextIncludingPunctuation", (text == phrase).toString())
                        })
                    } else {
                        if (mode == "worker") {
                            engine.uiState.first { it.isThinking || !it.isVoiceSessionActive }
                            withTimeout(6000) {
                                while (instrumentation.uiAutomation.rootInActiveWindow?.packageName
                                        ?.toString()?.contains("calculator") != true) delay(100)
                            }
                            check(engine.uiState.value.isThinking) { "Calculator did not regain focus during processing" }
                            instrumentation.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_8)
                            check(instrumentation.uiAutomation.rootInActiveWindow?.packageName
                                ?.toString()?.contains("calculator") == true) { "Calculator lost focus" }
                        }
                        val state = engine.uiState.first { !it.isVoiceSessionActive }
                        check(state.errorMessage == null) { state.errorMessage.orEmpty() }
                        if (mode == "timer") {
                            val expected = PhoneCommand.ClockTimer(300)
                            check(parsePhoneCommand(state.lastTranscript) == expected) { "Unexpected timer transcript: ${state.lastTranscript.take(80)}" }
                            check(state.currentReply == expected.acknowledgement) { "Clock request failed: ${state.currentReply.take(120)}" }
                            delay(1200)
                            check(instrumentation.uiAutomation.rootInActiveWindow?.packageName == "com.android.chrome") {
                                "Chrome lost focus"
                            }
                        } else if (mode == "worker") {
                            check(parsePhoneCommand(state.lastTranscript) is PhoneCommand.BackgroundTask) { "No task recognized" }
                            engine.uiState.first { it.turns.any { turn ->
                                turn.role == "assistant" && turn.text.contains("garden", true)
                            } }
                            val runs = app.container.repository.getWorkRuns().getOrThrow()
                            check(runs.any {
                                it.id !in previousRuns && it.status == "completed" &&
                                    it.task?.contains("garden", true) == true &&
                                    it.summary?.contains("garden", true) == true
                            }) { "No new completed garden task with output" }
                        } else {
                            check(parsePhoneCommand(state.lastTranscript) is PhoneCommand.OpenApp) { "No app request recognized" }
                            check(state.currentReply == "Opening…")
                            withTimeout(5000) {
                                while (instrumentation.uiAutomation.rootInActiveWindow?.packageName
                                        ?.toString()?.contains("deskclock") != true) delay(100)
                            }
                        }
                    }
                } finally {
                    tts.shutdown()
                    instrumentation.runOnMainSync { engine.cancelListening() }
                }
            }
        }
    }
}
