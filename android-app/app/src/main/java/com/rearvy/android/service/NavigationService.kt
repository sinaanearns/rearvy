package com.rearvy.android.service

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.app.KeyguardManager
import android.content.Intent
import android.graphics.Path
import android.os.SystemClock
import android.view.accessibility.AccessibilityEvent
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull

/** No window content, screenshots or accessibility events. Only direct navigation commands. */
class NavigationService : AccessibilityService() {
    private val scroll = ScrollMemory()
    private var busy = false

    override fun onServiceConnected() { connected = this }
    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit
    override fun onInterrupt() = Unit

    override fun onUnbind(intent: Intent?): Boolean {
        if (connected === this) connected = null
        return super.onUnbind(intent)
    }

    private suspend fun perform(action: Navigation): Boolean = when (action) {
        Navigation.BACK -> performGlobalAction(GLOBAL_ACTION_BACK)
        Navigation.HOME -> performGlobalAction(GLOBAL_ACTION_HOME)
        Navigation.RECENTS -> performGlobalAction(GLOBAL_ACTION_RECENTS)
        Navigation.SHADE -> performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS)
        Navigation.QUICK -> performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS)
        Navigation.UP, Navigation.DOWN -> swipe(action == Navigation.DOWN)
    }

    private suspend fun swipe(down: Boolean): Boolean {
        val metrics = resources.displayMetrics
        val x = metrics.widthPixels * 0.5f
        val top = metrics.heightPixels * 0.30f
        val bottom = metrics.heightPixels * 0.72f
        val path = Path().apply {
            moveTo(x, if (down) bottom else top)
            lineTo(x, if (down) top else bottom)
        }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 380)).build()
        val done = CompletableDeferred<Boolean>()
        val accepted = dispatchGesture(gesture, object : GestureResultCallback() {
            override fun onCompleted(gestureDescription: GestureDescription) { done.complete(true) }
            override fun onCancelled(gestureDescription: GestureDescription) { done.complete(false) }
        }, null)
        return accepted && withTimeoutOrNull(1500) { done.await() } == true
    }

    companion object {
        private var connected: NavigationService? = null

        internal suspend fun handle(uid: String, command: PhoneCommand.Navigate): String {
            val service = connected
            val action = command.action ?: service?.scroll?.recent(uid, SystemClock.elapsedRealtime())
                ?: return "There’s no recent scroll to repeat. Say scroll up or scroll down."
            when (command.mode) {
                NavigationMode.GUIDE -> return action.guide
                NavigationMode.PREVIEW -> return "I would ${action.phrase} on this phone. Nothing changed."
                NavigationMode.DRIVE -> Unit
            }
            if (service == null) return "Rearvy needs Accessibility to swipe and navigate across apps. It cannot read screen contents through this service. Say set up phone navigation to open Android settings."
            if (service.getSystemService(KeyguardManager::class.java).isKeyguardLocked) return "Unlock your phone first."
            if (service.busy) return "A gesture is already in progress."
            service.busy = true
            return try {
                if (service.perform(action)) {
                    service.scroll.record(uid, action, SystemClock.elapsedRealtime())
                    "Sent the command to ${action.phrase}."
                } else "Android did not complete that navigation command."
            } finally {
                service.busy = false
            }
        }
    }
}
