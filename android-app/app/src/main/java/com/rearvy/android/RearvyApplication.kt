package com.rearvy.android

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat
import com.rearvy.android.data.auth.AuthManager
import com.rearvy.android.data.config.RearvyConfigStore
import com.rearvy.android.data.network.RearvyApiClient
import com.rearvy.android.data.repository.RearvyRepository
import com.rearvy.android.data.repository.SavedMeetingNotesStore
import com.rearvy.android.service.MariaAssistantEngine
import com.rearvy.android.service.MariaOverlayService
import com.rearvy.android.service.NotchPlayUpdate
import java.io.File

class AppContainer(context: Context) {
    val configStore = RearvyConfigStore(context.applicationContext)
    val authManager = AuthManager(context.applicationContext)
    val apiClient = RearvyApiClient(authManager, configStore)
    val repository = RearvyRepository(apiClient)
    internal val meetingNotes = SavedMeetingNotesStore(File(context.noBackupFilesDir, "meeting-notes"))
    internal val notchUpdate by lazy { NotchPlayUpdate(context.applicationContext) }
    val mariaEngine = MariaAssistantEngine(
        appContext = context.applicationContext,
        authManager = authManager,
        configStore = configStore,
        repository = repository,
        meetingNotes = meetingNotes
    )
}

class RearvyApplication : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        AuthManager.ensureFirebaseApp(this)
        container = AppContainer(this)
        createNotificationChannels()
        ensureMariaOverlayIfAllowed()
    }

    fun ensureMariaOverlayIfAllowed() {
        if (
            container.authManager.currentUser.value == null ||
            !container.configStore.overlayChoiceMade.value ||
            !container.configStore.overlayEnabled.value
        ) return
        if (!Settings.canDrawOverlays(this)) return
        runCatching {
            ContextCompat.startForegroundService(
                this,
                Intent(this, MariaOverlayService::class.java)
            )
        }.onFailure { err ->
            Log.w("RearvyApplication", "Failed to start MariaOverlayService", err)
        }
    }

    private fun createNotificationChannels() {
        val manager = getSystemService(NotificationManager::class.java) ?: return

        val mariaChannel = NotificationChannel(
            CHANNEL_MARIA,
            getString(R.string.notification_channel_maria),
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Proactive alerts, companion updates, and Maria Notch Live Activity Island."
        }

        val workersChannel = NotificationChannel(
            CHANNEL_WORKERS,
            getString(R.string.notification_channel_workers),
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = "Autonomous worker mission updates and approval requests."
        }

        val meetingsChannel = NotificationChannel(
            CHANNEL_MEETINGS,
            getString(R.string.notification_channel_meetings),
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Active meeting audio recording status."
        }

        manager.createNotificationChannels(listOf(mariaChannel, workersChannel, meetingsChannel))
    }

    companion object {
        const val CHANNEL_MARIA = "rearvy_maria"
        const val CHANNEL_WORKERS = "rearvy_workers"
        const val CHANNEL_MEETINGS = "rearvy_meetings"
    }
}
