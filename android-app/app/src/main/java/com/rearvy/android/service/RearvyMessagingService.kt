package com.rearvy.android.service

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.rearvy.android.MainActivity
import com.rearvy.android.R
import com.rearvy.android.RearvyApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class RearvyMessagingService : FirebaseMessagingService() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        val app = application as? RearvyApplication ?: return
        val container = app.container
        if (container.authManager.currentUser.value != null) {
            scope.launch {
                val label = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
                container.repository.registerPushToken(token, label)
            }
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val title = message.notification?.title
            ?: message.data["title"]
            ?: "Maria"
        val body = message.notification?.body
            ?: message.data["body"]
            ?: message.data["summary"]
            ?: "New Rearvy update"
        val route = message.data["route"]
            ?: if (message.data["source"] == MainActivity.MEETING_REMINDER_SOURCE) "notifications" else "maria"
        val chatId = message.data["chatId"]

        val channelId = if (message.data["source"] == "worker") {
            RearvyApplication.CHANNEL_WORKERS
        } else {
            RearvyApplication.CHANNEL_MARIA
        }

        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(MainActivity.EXTRA_ROUTE, route)
            if (!chatId.isNullOrBlank()) {
                putExtra(MainActivity.EXTRA_CHAT_ID, chatId)
            }
        }

        val pendingIntent = PendingIntent.getActivity(
            this,
            System.currentTimeMillis().toInt(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(R.drawable.rearvy_logo)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        val manager = getSystemService(NotificationManager::class.java) ?: return
        manager.notify((System.currentTimeMillis() and 0x7fffffff).toInt(), notification)
    }
}
