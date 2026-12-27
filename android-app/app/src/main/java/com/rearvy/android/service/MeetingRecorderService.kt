package com.rearvy.android.service

import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.rearvy.android.MainActivity
import com.rearvy.android.R
import com.rearvy.android.RearvyApplication

class MeetingRecorderService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            (application as RearvyApplication).container.mariaEngine.stopMeetingRecordingAndAnalyze()
            stopSelf()
            return START_NOT_STICKY
        }

        val openIntent = PendingIntent.getActivity(
            this,
            201,
            Intent(this, MainActivity::class.java).apply {
                setFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                putExtra(MainActivity.EXTRA_ROUTE, "meetings")
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = PendingIntent.getService(
            this,
            202,
            Intent(this, MeetingRecorderService::class.java).apply { action = ACTION_STOP },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(this, RearvyApplication.CHANNEL_MEETINGS)
            .setSmallIcon(R.drawable.rearvy_logo)
            .setContentTitle("Meeting Copilot listening")
            .setContentText("Capturing live meeting context for Rearvy.")
            .setOngoing(true)
            .setContentIntent(openIntent)
            .addAction(0, "Stop & Save", stopIntent)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        return START_NOT_STICKY
    }

    companion object {
        const val ACTION_STOP = "com.rearvy.android.action.STOP_MEETING_RECORDER"
        private const val NOTIFICATION_ID = 4102

    }
}
