package com.rearvy.android.service

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import androidx.core.content.ContextCompat
import com.rearvy.android.RearvyApplication

/**
 * Android Quick Settings Tile ("Maria Notch") allowing the user to summon
 * or toggle Maria's Notch & Live Activity Island from the notification shade
 * over any app or the home screen.
 */
class MariaQuickTileService : TileService() {

    override fun onStartListening() {
        super.onStartListening()
        syncTileState()
    }

    override fun onClick() {
        super.onClick()
        val app = application as? RearvyApplication
        if (!Settings.canDrawOverlays(this)) {
            val permIntent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:$packageName")
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            launchAndCollapse(permIntent, 301)
            return
        }

        if (MariaOverlayService.isRunning.value) {
            val listenIntent = Intent(this, MariaVoiceActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra(MariaVoiceActivity.EXTRA_EXPAND_NOTCH, true)
            }
            launchAndCollapse(listenIntent, 302)
        } else {
            app?.container?.configStore?.setOverlayEnabled(true)
            val startIntent = Intent(this, MariaOverlayService::class.java).apply {
                action = MariaOverlayService.ACTION_EXPAND
            }
            ContextCompat.startForegroundService(this, startIntent)
        }
        syncTileState()
    }

    @SuppressLint("StartActivityAndCollapseDeprecated")
    private fun launchAndCollapse(intent: Intent, requestCode: Int) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startActivityAndCollapse(
                PendingIntent.getActivity(
                    this,
                    requestCode,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
            )
        } else {
            @Suppress("DEPRECATION")
            startActivityAndCollapse(intent)
        }
    }

    private fun syncTileState() {
        val tile = qsTile ?: return
        val active = MariaOverlayService.isRunning.value && Settings.canDrawOverlays(this)
        tile.state = if (active) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
        tile.label = "Maria AI"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            tile.subtitle = if (active) "Notch Active" else "Tap to summon"
        }
        tile.updateTile()
    }
}
