package com.rearvy.android.service

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.rearvy.android.R
import com.rearvy.android.RearvyApplication
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.util.UUID

/** A bounded, user-visible awake session across apps; never bypasses the lock screen. */
class PhoneAwakeService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var timer: Job? = null
    private var awakeWindow: ScreenAwakeWindow? = null
    private var latestStartId = 0
    private val screenOff = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) { stopSelf() }
    }

    override fun onCreate() {
        super.onCreate()
        ContextCompat.registerReceiver(this, screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF), ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        latestStartId = startId
        if (intent?.action == STOP) { stopSelf(); return START_NOT_STICKY }
        val id = intent?.getStringExtra("id")
        val request = requests.remove(id)
        if (request == null && awakeWindow != null) return START_NOT_STICKY
        try {
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel(CHANNEL, "Phone screen control", NotificationManager.IMPORTANCE_LOW))
            val stop = PendingIntent.getService(this, 0, Intent(this, PhoneAwakeService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
            val notification = NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.drawable.rearvy_logo)
                .setContentTitle("Rearvy is keeping the screen awake")
                .setContentText(request?.let { "For ${it.durationMs / 1000} seconds. Tap Stop to end early." }
                    ?: "Starting screen control.")
                .setOngoing(true).addAction(0, "Stop", stop).build()
            // Android requires foreground promotion even when a delayed start arrives
            // after its caller has timed out or the account has changed.
            if (Build.VERSION.SDK_INT >= 34) startForeground(7301, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            else startForeground(7301, notification)
            if (request == null) { if (awakeWindow == null) stopSelf(startId); return START_NOT_STICKY }
            check((application as RearvyApplication).container.authManager.currentUser.value?.uid == request.uid) { "Sign in again" }
            check(getSystemService(PowerManager::class.java).isInteractive && !getSystemService(KeyguardManager::class.java).isKeyguardLocked) {
                "Unlock the phone and turn the screen on first"
            }
            awakeWindow?.close()
            awakeWindow = ScreenAwakeWindow(this).also { it.attach() }
            owner = request.uid
            deadline = SystemClock.elapsedRealtime() + request.durationMs
            timer?.cancel()
            timer = scope.launch {
                while (SystemClock.elapsedRealtime() < deadline &&
                    (application as RearvyApplication).container.authManager.currentUser.value?.uid == owner) delay(500)
                stopSelf(latestStartId)
            }
            request.reply.complete("Keeping the screen awake for ${request.durationMs / 1000} seconds.")
        } catch (error: Exception) {
            request?.reply?.complete("Could not keep the screen awake: ${error.message ?: "Android denied access"}.")
            stopSelf()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        timer?.cancel()
        scope.cancel()
        runCatching { unregisterReceiver(screenOff) }
        runCatching { awakeWindow?.close() }
        awakeWindow = null
        deadline = 0
        owner = null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        private const val CHANNEL = "rearvy_phone_control"
        private const val STOP = "com.rearvy.android.STOP_AWAKE"
        private data class Request(val uid: String, val durationMs: Long, val reply: CompletableDeferred<String>)
        // Access confined to Main: the command handler and Service callbacks.
        private val requests = mutableMapOf<String, Request>()
        private var deadline = 0L
        private var owner: String? = null
        internal fun remainingMs(uid: String): Long = if (uid == owner) (deadline - SystemClock.elapsedRealtime()).coerceAtLeast(0) else 0

        internal suspend fun start(context: Context, durationMs: Long, uid: String): String {
            val id = UUID.randomUUID().toString()
            val reply = CompletableDeferred<String>()
            requests[id] = Request(uid, durationMs, reply)
            try {
                ContextCompat.startForegroundService(context, Intent(context, PhoneAwakeService::class.java).putExtra("id", id))
                return withTimeoutOrNull(5_000) { reply.await() }
                    ?: "Android did not start the screen-awake timer in time. Repeat the command."
            } finally {
                requests.remove(id)
            }
        }
    }
}
