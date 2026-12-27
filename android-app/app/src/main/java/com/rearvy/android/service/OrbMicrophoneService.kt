package com.rearvy.android.service

import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.rearvy.android.R
import com.rearvy.android.RearvyApplication
import com.rearvy.android.data.config.RearvyConfigStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.launch

/** Keeps a single user-initiated microphone capture alive after focus returns to the previous app. */
class OrbMicrophoneService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val container get() = (application as RearvyApplication).container
    private var capturing = false
    private var dictating = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val engine = container.mariaEngine
        if (intent?.action == ACTION_STOP) {
            if (dictating) {
                NotchDictation.stop()
                return START_NOT_STICKY
            }
            if (capturing) engine.cancelListening()
            stopSelf()
            return START_NOT_STICKY
        }
        if (capturing || dictating) return START_NOT_STICKY
        val dictate = intent?.action == ACTION_DICTATE
        val stop = PendingIntent.getService(
            this, 0, Intent(this, OrbMicrophoneService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE
        )
        val notification = NotificationCompat.Builder(this, RearvyApplication.CHANNEL_MARIA)
            .setSmallIcon(R.drawable.rearvy_logo)
            .setContentTitle(if (dictate) "Rearvy is dictating" else "Maria is listening")
            .setSilent(true)
            .setOngoing(true)
            .addAction(0, "Stop", stop)
            .build()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                startForeground(4104, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            } else {
                startForeground(4104, notification)
            }
        } catch (error: RuntimeException) {
            engine.showToast("Open Rearvy to use the microphone.", isError = true)
            stopSelf()
            return START_NOT_STICKY
        }
        if (!MariaOverlayService.isRunning.value || engine.uiState.value.isVoiceSessionActive ||
            engine.uiState.value.isMeetingRecording || NotchDictation.activity.value != null ||
            (!dictate && container.configStore.baseUrl.value.trimEnd('/') != RearvyConfigStore.PROD_URL)
        ) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (dictate) {
            val uid = intent?.getStringExtra("uid")
            val origin = intent?.getStringExtra("origin")
            if (uid == null || origin == null || uid != container.authManager.currentUser.value?.uid ||
                origin != container.configStore.baseUrl.value
            ) {
                stopSelf()
                return START_NOT_STICKY
            }
            dictating = true
            captureDictation(uid, origin)
            return START_NOT_STICKY
        }
        capturing = true
        engine.startListening(fromVoiceActivity = true, onCaptureFinished = {
            capturing = false
            stopSelf()
        })
        scope.launch {
            engine.uiState.first { !it.isVoiceSessionActive }
            capturing = false
            stopSelf()
        }
        return START_NOT_STICKY
    }

    private fun captureDictation(uid: String, origin: String) {
        val engine = container.mariaEngine
        scope.launch {
            var handedOff = false
            val recorder = AudioRecorderHelper()
            val stop = CompletableDeferred<Unit>()
            val limit = RearvyDictationService.MAX_RECORDING_MS
            fun sameAccount() = uid == container.authManager.currentUser.value?.uid &&
                origin == container.configStore.baseUrl.value
            try {
                if (!recorder.start(this, maxDurationMs = limit)) {
                    engine.showToast("Microphone unavailable.", isError = true)
                    return@launch
                }
                NotchDictation.started { stop.complete(Unit) }
                withTimeoutOrNull(limit) { stop.await() }
                NotchDictation.transcribing()
                val audio = recorder.stopAndGetWav()
                ensureActive()
                if (!sameAccount()) return@launch
                if (audio == null) {
                    engine.showToast("No audio recorded.", isError = true)
                    return@launch
                }
                engine.transcribeClipboardDictation(audio, uid, origin)
                handedOff = true
            } finally {
                recorder.cancel()
                if (!handedOff) NotchDictation.cleared()
                dictating = false
                stopSelf()
            }
        }
    }

    override fun onDestroy() {
        scope.cancel()
        if (capturing) container.mariaEngine.cancelListening()
        super.onDestroy()
    }

    internal companion object {
        const val ACTION_DICTATE = "com.rearvy.android.DICTATE_FROM_ORB"
        const val ACTION_STOP = "com.rearvy.android.STOP_ORB_MICROPHONE"
    }
}
