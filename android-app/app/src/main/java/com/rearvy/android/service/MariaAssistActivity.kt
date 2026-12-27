package com.rearvy.android.service

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.rearvy.android.MainActivity
import com.rearvy.android.RearvyApplication

/**
 * Handles Android system-wide Digital Assistant triggers (`ACTION_ASSIST`,
 * `ACTION_VOICE_COMMAND`, long-press Home / Power / corner swipe).
 * Summons the Maria Notch overlay directly over the current screen and starts listening,
 * or opens Rearvy MariaScreen if overlay permission has not been granted yet.
 */
class MariaAssistActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val app = application as? RearvyApplication
        val hasMic = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED

        if (Settings.canDrawOverlays(this)) {
            app?.container?.configStore?.setOverlayEnabled(true)
            val svcIntent = Intent(this, MariaOverlayService::class.java).apply {
                action = MariaOverlayService.ACTION_EXPAND
            }
            ContextCompat.startForegroundService(this, svcIntent)
            if (hasMic) {
                startActivity(
                    Intent(this, MariaVoiceActivity::class.java).apply {
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                        putExtra(MariaVoiceActivity.EXTRA_EXPAND_NOTCH, true)
                    }
                )
            }
        } else {
            val mainIntent = Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra(MainActivity.EXTRA_ROUTE, "maria")
            }
            startActivity(mainIntent)
            if (hasMic) {
                app?.container?.mariaEngine?.startListening()
            }
        }

        finish()
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
    }
}
