package com.rearvy.android.service

import android.content.ComponentName
import android.content.Context
import android.graphics.Bitmap
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSession
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.service.notification.NotificationListenerService
import android.view.KeyEvent
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Android's system grant gives access to media sessions. No notification contents are read. */
class NotchMediaAccessService : NotificationListenerService() {
    override fun onListenerConnected() { connected.value = true }
    override fun onListenerDisconnected() { connected.value = false }
    override fun onDestroy() {
        connected.value = false
        super.onDestroy()
    }

    companion object {
        private val connected = MutableStateFlow(false)
        internal val isConnected = connected.asStateFlow()
    }
}

internal enum class NotchMediaAction { PREVIOUS, PLAY, PAUSE, NEXT }

internal data class NotchMedia(
    val token: MediaSession.Token,
    val title: String,
    val artist: String?,
    val isPlaying: Boolean,
    val artwork: Bitmap?,
    val actions: Set<NotchMediaAction>
)

/** Owned by the overlay service. All callbacks and controls run on the main thread. */
internal class NotchMediaMonitor(context: Context) : AutoCloseable {
    private val manager = context.getSystemService(MediaSessionManager::class.java)
    private val listenerComponent = ComponentName(context, NotchMediaAccessService::class.java)
    private val handler = Handler(Looper.getMainLooper())
    private val controllers = linkedMapOf<MediaSession.Token, TrackedSession>()
    private val current = MutableStateFlow<NotchMedia?>(null)
    val media = current.asStateFlow()
    private var listening = false
    private val expirePaused = Runnable { publish() }
    private val listener = MediaSessionManager.OnActiveSessionsChangedListener { sessions ->
        if (listening) replaceSessions(sessions.orEmpty())
    }

    fun setAccess(connected: Boolean) {
        if (!connected) {
            close()
        } else if (!listening) {
            val sessionManager = manager ?: return
            try {
                sessionManager.addOnActiveSessionsChangedListener(listener, listenerComponent, handler)
                listening = true
                replaceSessions(sessionManager.getActiveSessions(listenerComponent))
            } catch (_: SecurityException) {
                close()
            }
        }
    }

    fun control(token: MediaSession.Token, action: NotchMediaAction) {
        val shown = current.value ?: return
        if (shown.token != token || action !in shown.actions) return
        val session = controllers[token]?.controller ?: return
        val playback = session.playbackState ?: return
        if (action !in playback.notchActions()) return
        val controls = session.transportControls
        try {
            when (action) {
                NotchMediaAction.PREVIOUS -> controls.skipToPrevious()
                NotchMediaAction.PLAY ->
                    if (playback.actions and PlaybackState.ACTION_PLAY != 0L) controls.play() else session.togglePlayback()
                NotchMediaAction.PAUSE ->
                    if (playback.actions and PlaybackState.ACTION_PAUSE != 0L) controls.pause() else session.togglePlayback()
                NotchMediaAction.NEXT -> controls.skipToNext()
            }
        } catch (_: SecurityException) {
            close()
        }
    }

    private fun MediaController.togglePlayback() {
        dispatchMediaButtonEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE))
        dispatchMediaButtonEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE))
    }

    private fun replaceSessions(sessions: List<MediaController>) {
        val previous = controllers.toMap()
        val tokens = sessions.mapTo(hashSetOf()) { it.sessionToken }
        previous.filterKeys { it !in tokens }.values.forEach { it.controller.unregisterCallback(it) }
        controllers.clear()
        sessions.forEach { controller ->
            val token = controller.sessionToken
            controllers[token] = previous[token] ?: TrackedSession(controller).also {
                controller.registerCallback(it, handler)
            }
        }
        publish()
    }

    private fun publish() {
        handler.removeCallbacks(expirePaused)
        val now = SystemClock.elapsedRealtime()
        var expiresIn = Long.MAX_VALUE
        var playing: NotchMedia? = null
        var paused: NotchMedia? = null
        for ((token, tracked) in controllers) {
            val state = tracked.controller.playbackState ?: continue
            val isPlaying = state.state == PlaybackState.STATE_PLAYING || state.state == PlaybackState.STATE_BUFFERING
            if (!isPlaying && state.state != PlaybackState.STATE_PAUSED) continue
            if (!isPlaying) {
                val pausedAt = (state.lastPositionUpdateTime.takeIf { it in 1..now } ?: tracked.firstSeenAt)
                val remaining = PAUSED_VISIBILITY_MS - (now - pausedAt)
                if (remaining <= 0) continue
                expiresIn = minOf(expiresIn, remaining)
            }
            val description = tracked.controller.metadata?.description
            val title = description?.title?.toString()?.trim()?.take(140).orEmpty()
            // Some video players publish a transport session without title metadata.
            val item = NotchMedia(
                token, title.ifBlank { "Media playback" },
                description?.subtitle?.toString()?.trim()?.take(120)?.takeIf { it.isNotBlank() },
                isPlaying, description?.iconBitmap, state.notchActions()
            )
            if (isPlaying && playing == null) playing = item
            if (!isPlaying && paused == null) paused = item
        }
        current.value = playing ?: paused
        if (expiresIn != Long.MAX_VALUE) handler.postDelayed(expirePaused, expiresIn)
    }

    private inner class TrackedSession(val controller: MediaController) : MediaController.Callback() {
        val firstSeenAt = SystemClock.elapsedRealtime()
        override fun onPlaybackStateChanged(state: PlaybackState?) { publish() }
        override fun onMetadataChanged(metadata: MediaMetadata?) { publish() }
        override fun onSessionDestroyed() {
            if (controllers.remove(controller.sessionToken) === this) controller.unregisterCallback(this)
            publish()
        }
    }

    override fun close() {
        if (listening) manager?.removeOnActiveSessionsChangedListener(listener)
        listening = false
        handler.removeCallbacks(expirePaused)
        controllers.values.forEach { it.controller.unregisterCallback(it) }
        controllers.clear()
        current.value = null
    }

    private companion object {
        const val PAUSED_VISIBILITY_MS = 120_000L
    }
}

internal fun PlaybackState.notchActions(): Set<NotchMediaAction> = buildSet {
    fun supports(action: Long) = actions and action != 0L
    if (supports(PlaybackState.ACTION_SKIP_TO_PREVIOUS)) add(NotchMediaAction.PREVIOUS)
    if (state == PlaybackState.STATE_PAUSED) {
        if (supports(PlaybackState.ACTION_PLAY) || supports(PlaybackState.ACTION_PLAY_PAUSE)) add(NotchMediaAction.PLAY)
    } else if (supports(PlaybackState.ACTION_PAUSE) || supports(PlaybackState.ACTION_PLAY_PAUSE)) {
        add(NotchMediaAction.PAUSE)
    }
    if (supports(PlaybackState.ACTION_SKIP_TO_NEXT)) add(NotchMediaAction.NEXT)
}
