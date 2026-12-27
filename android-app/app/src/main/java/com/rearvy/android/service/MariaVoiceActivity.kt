package com.rearvy.android.service

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import com.rearvy.android.data.config.RearvyConfigStore
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import com.rearvy.android.RearvyApplication
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/**
 * Gives an explicit Notch voice turn a foreground activity while Rearvy is behind another app.
 * The Notch retains its voice controls over this transparent window.
 */
class MariaVoiceActivity : ComponentActivity() {
    private val engine get() = (application as RearvyApplication).container.mariaEngine
    private var ownsCapture = false
    private var startedMeeting = false
    private var waitingForMeetingPermission = false
    private val isDictation get() = intent.getBooleanExtra(EXTRA_DICTATION, false)
    private var dictating = false
    private val isMeetingCapture get() = intent.getBooleanExtra(EXTRA_MEETING_CAPTURE, false)
    private val meetingPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        waitingForMeetingPermission = false
        if (granted && lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
            startMeetingCapture()
        } else if (!granted) {
            engine.showToast("Allow microphone access to take meeting notes.", isError = true)
            finish()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        window.addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE)
        window.attributes = window.attributes.apply { alpha = 0f }
        super.onCreate(savedInstanceState)
        if (isMeetingCapture && savedInstanceState != null) finish()
    }

    override fun onPostResume() {
        super.onPostResume()
        if (ownsCapture || isFinishing) return
        if (isDictation) {
            if (!dictating) startClipboardDictation()
            return
        }
        if (isMeetingCapture) {
            startMeetingCapture()
            return
        }
        if (!MariaOverlayService.isRunning.value || engine.uiState.value.isVoiceSessionActive) {
            finish()
            return
        }
        if (intent.getBooleanExtra(EXTRA_EXPAND_NOTCH, false)) {
            engine.setNotchStage(NotchStage.EXPANDED)
        }
        val origin = (application as RearvyApplication).container.configStore.baseUrl.value
        if (origin.trimEnd('/') == RearvyConfigStore.PROD_URL &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        ) {
            // Launch while resumed so Android can authorize microphone use for this one turn.
            runCatching {
                ContextCompat.startForegroundService(this, Intent(this, OrbMicrophoneService::class.java))
            }.onSuccess {
                finish()
                return
            }
        }
        engine.startListening(fromVoiceActivity = true)
        ownsCapture = engine.uiState.value.isVoiceSessionActive
        if (!ownsCapture) {
            finish()
            return
        }
        lifecycleScope.launch {
            engine.uiState.first { !it.isVoiceSessionActive }
            ownsCapture = false
            finish()
        }
    }

    private val dictationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (!granted) {
            engine.showToast("Allow microphone access to dictate.", isError = true)
            finish()
        }
    }

    private fun startClipboardDictation() {
        val container = (application as RearvyApplication).container
        val uid = container.authManager.currentUser.value?.uid ?: return finish()
        val origin = container.configStore.baseUrl.value
        val state = engine.uiState.value
        if (!MariaOverlayService.isRunning.value || state.isMeetingRecording ||
            state.isVoiceSessionActive || NotchDictation.activity.value != null
        ) return finish()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            dictationPermission.launch(Manifest.permission.RECORD_AUDIO)
            return
        }
        // A non-focusable activity cannot stay resumed during dictation. Android
        // otherwise directs keyboard input to a window that cannot receive it.
        dictating = true
        try {
            ContextCompat.startForegroundService(this, Intent(this, OrbMicrophoneService::class.java)
                .setAction(OrbMicrophoneService.ACTION_DICTATE)
                .putExtra("uid", uid)
                .putExtra("origin", origin))
        } catch (_: RuntimeException) {
            engine.showToast("Open Rearvy to dictate.", isError = true)
        } finally {
            finish()
        }
    }

    private fun startMeetingCapture() {
        if (startedMeeting || waitingForMeetingPermission || isFinishing) return
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            waitingForMeetingPermission = true
            meetingPermission.launch(Manifest.permission.RECORD_AUDIO)
            return
        }
        if (engine.uiState.value.isMeetingRecording) {
            finish()
            return
        }
        startedMeeting = true
        engine.startMeetingRecording()
        if (!engine.uiState.value.isMeetingRecording) {
            finish()
            return
        }
        lifecycleScope.launch {
            engine.uiState.first { !it.isMeetingRecording }
            finish()
        }
    }

    override fun onStop() {
        if (isMeetingCapture) {
            super.onStop()
            return
        }
        if (ownsCapture && engine.uiState.value.isVoiceSessionActive) {
            engine.cancelListening()
        }
        ownsCapture = false
        if (!isFinishing) finish()
        super.onStop()
    }

    companion object {
        const val EXTRA_DICTATION = "maria_dictation"
        const val EXTRA_EXPAND_NOTCH = "expand_maria_notch"
        const val EXTRA_MEETING_CAPTURE = "maria_meeting_capture"
    }
}
