package com.rearvy.android.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.UserManager
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat
import com.rearvy.android.RearvyApplication

/**
 * Starts the Maria Notch & Live Activity Island automatically after user unlock on boot
 * or when the app package is updated, if overlay permission is granted.
 */
class MariaBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action == Intent.ACTION_BOOT_COMPLETED ||
            action == Intent.ACTION_MY_PACKAGE_REPLACED
        ) {
            val userManager = context.getSystemService(UserManager::class.java)
            if (userManager != null && !userManager.isUserUnlocked) return

            val app = context.applicationContext as? RearvyApplication
            val enabled = app?.container?.let {
                it.authManager.currentUser.value != null &&
                    it.configStore.overlayChoiceMade.value &&
                    it.configStore.overlayEnabled.value
            } ?: false
            if (enabled && Settings.canDrawOverlays(context)) {
                runCatching {
                    ContextCompat.startForegroundService(
                        context,
                        Intent(context, MariaOverlayService::class.java)
                    )
                }.onFailure { err ->
                    Log.w("MariaBootReceiver", "Could not start MariaOverlayService on $action", err)
                }
            }
        }
    }
}
