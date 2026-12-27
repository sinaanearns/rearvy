package com.rearvy.android.ui.screens

import android.content.Context
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.assertIsDisplayed
import com.rearvy.android.service.NotchDictation
import org.junit.Assert.assertTrue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.click
import androidx.compose.ui.test.doubleClick
import androidx.compose.ui.test.longClick
import org.junit.Assert.assertEquals
import androidx.test.platform.app.InstrumentationRegistry
import com.rearvy.android.RearvyApplication
import com.rearvy.android.service.NotchMediaAccessService
import com.rearvy.android.service.NotchMediaAction
import com.rearvy.android.service.NotchMediaMonitor
import com.rearvy.android.service.NotchStage
import com.rearvy.android.ui.components.MariaNotchOverlayContent
import com.rearvy.android.ui.theme.RearvyTheme
import com.rearvy.android.viewmodel.MariaUiState
import java.util.concurrent.atomic.AtomicBoolean
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test

class MariaNotchActivityTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun voiceAndDictationUseShadedCirclesWithoutWhiteCenters() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as RearvyApplication
        val speaking = mutableStateOf(false)
        val dictating = mutableStateOf(false)
        compose.setContent {
            RearvyTheme {
                MariaNotchOverlayContent(
                    state = MariaUiState(isVoiceSessionActive = !dictating.value, isSpeaking = speaking.value),
                    media = null,
                    dictation = if (dictating.value) NotchDictation.Activity(android.os.SystemClock.elapsedRealtime()) else null,
                    update = null, engine = app.container.mariaEngine, onDragBy = { _, _ -> },
                    onOpenMainActivity = {}, onStartVoiceConversation = {}, onMediaAction = { _, _ -> },
                    onCompleteUpdate = {}
                )
            }
        }
        fun centerColor(label: String): androidx.compose.ui.graphics.Color {
            val pixels = compose.onNodeWithContentDescription(label).captureToImage().toPixelMap()
            val x = pixels.width / 2
            val center = pixels[x, pixels.height / 2]
            assertTrue("White center", center.green < 0.95f)
            assertTrue("Missing shading", pixels[x, pixels.height / 3].red > pixels[x, pixels.height * 2 / 3].red)
            return center
        }
        val purple = centerColor("End Maria conversation")
        assertTrue(purple.blue > purple.red)
        compose.runOnIdle { speaking.value = true }
        val red = centerColor("End Maria conversation")
        assertTrue(red.red > red.blue)
        compose.runOnIdle {
            speaking.value = false
            dictating.value = true
        }
        val darkRed = centerColor("Stop dictation")
        assertTrue(darkRed.red > darkRed.blue && darkRed.red < red.red)
    }

    @Test
    fun singleAndDoubleTapAreExclusiveAndLongPressShowsDetails() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as RearvyApplication
        val engine = app.container.mariaEngine
        val events = mutableListOf<String>()
        compose.runOnUiThread { engine.setNotchStage(NotchStage.COLLAPSED) }
        compose.setContent {
            val state by engine.uiState.collectAsState()
            RearvyTheme {
                MariaNotchOverlayContent(
                    state = state.copy(isSignedIn = true), media = null, dictation = null, update = null,
                    engine = engine, onDragBy = { _, _ -> }, onOpenMainActivity = {},
                    onStartVoiceConversation = { events.add("voice") },
                    onStartDictation = { events.add("dictation") },
                    onMediaAction = { _, _ -> }, onCompleteUpdate = {}
                )
            }
        }
        val orb = compose.onNodeWithContentDescription("Talk to Maria")
        orb.performTouchInput { doubleClick() }
        compose.mainClock.advanceTimeBy(600)
        compose.runOnIdle { assertEquals(listOf("dictation"), events) }
        orb.performTouchInput { click() }
        compose.mainClock.advanceTimeBy(600)
        compose.runOnIdle { assertEquals(listOf("dictation", "voice"), events) }
        orb.performTouchInput { longClick() }
        compose.onNodeWithContentDescription("Fold notch").performClick()
        compose.runOnIdle { assertEquals(2, events.size) }
    }

    @Test
    fun mediaSessionChangesTheNotchAndExposesOnlySupportedControls() {
        val context: Context = InstrumentationRegistry.getInstrumentation().targetContext
        assumeTrue("Grant notification access on the emulator for this test", NotchMediaAccessService.isConnected.value)
        val engine = (context.applicationContext as RearvyApplication).container.mariaEngine
        val monitor = NotchMediaMonitor(context)
        val paused = AtomicBoolean(false)
        val session = MediaSession(context, "Rearvy notch media test")
        try {
            compose.runOnUiThread {
                engine.setNotchStage(NotchStage.COLLAPSED)
                monitor.setAccess(true)
                session.setMetadata(MediaMetadata.Builder()
                    .putString(MediaMetadata.METADATA_KEY_TITLE, "Notch test track")
                    .putString(MediaMetadata.METADATA_KEY_ARTIST, "Notch test artist").build())
                session.setPlaybackState(playback(PlaybackState.STATE_PLAYING, PlaybackState.ACTION_PAUSE))
                session.setCallback(object : MediaSession.Callback() {
                    override fun onPause() {
                        session.setPlaybackState(playback(PlaybackState.STATE_PAUSED, PlaybackState.ACTION_PLAY))
                        paused.set(true)
                    }
                })
                session.isActive = true
            }
            compose.waitUntil(5_000) { monitor.media.value?.title == "Notch test track" }
            compose.setContent {
                val state by engine.uiState.collectAsState()
                val media by monitor.media.collectAsState()
                RearvyTheme {
                    MariaNotchOverlayContent(
                        state = MariaUiState(notchStage = state.notchStage),
                        media = media,
                        dictation = null,
                        update = null,
                        engine = engine,
                        onDragBy = { _, _ -> },
                        onOpenMainActivity = {},
                        onStartVoiceConversation = {},
                        onMediaAction = { item, action -> monitor.control(item.token, action) },
                        onCompleteUpdate = {}
                    )
                }
            }
            compose.onNodeWithText("Notch test track").assertDoesNotExist()
            compose.onNodeWithText("Hold / Tap to Talk").assertDoesNotExist()
            compose.onNodeWithContentDescription("Talk to Maria").performTouchInput { longClick() }
            compose.onNodeWithText("Notch test track").assertIsDisplayed()
            compose.onNodeWithContentDescription("Next").assertDoesNotExist()
            compose.onNodeWithContentDescription("Pause").performClick()
            compose.waitUntil(5_000) { paused.get() && monitor.media.value?.actions == setOf(NotchMediaAction.PLAY) }
            compose.onNodeWithContentDescription("Play").assertIsDisplayed()
            compose.onNodeWithContentDescription("Fold notch").performClick()
            compose.onNodeWithContentDescription("Play").assertDoesNotExist()
            compose.onNodeWithText("Notch test track").assertDoesNotExist()
            compose.runOnUiThread { monitor.setAccess(false) }
            compose.onNodeWithText("Notch test track").assertDoesNotExist()
        } finally {
            compose.runOnUiThread {
                session.release()
                monitor.close()
            }
        }
    }

    private fun playback(state: Int, actions: Long): PlaybackState =
        PlaybackState.Builder().setActions(actions).setState(state, 0L, 1f).build()
}
