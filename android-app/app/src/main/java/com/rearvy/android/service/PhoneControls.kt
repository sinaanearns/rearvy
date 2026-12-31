package com.rearvy.android.service

import android.app.AlarmManager
import android.app.PendingIntent
import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.AlarmClock
import android.provider.Settings
import com.rearvy.android.RearvyApplication
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.UUID

/** Local device boundary: authenticated user input, bounded timers, no server-triggered actions. */
internal class PhoneControls(private val context: Context) {
    private val prefs = context.getSharedPreferences("rearvy_phone_controls", Context.MODE_PRIVATE)
    private val alarms get() = context.getSystemService(AlarmManager::class.java)
    private val policy get() = context.getSystemService(DevicePolicyManager::class.java)
    private val admin get() = ComponentName(context, PhoneAdminReceiver::class.java)
    private fun userId() = (context.applicationContext as RearvyApplication).container.authManager.currentUser.value?.uid

    suspend fun handle(text: String): String? {
        val command = parsePhoneCommand(text) ?: return null
        return withContext(Dispatchers.Main.immediate) {
            val uid = userId() ?: return@withContext "Sign in to Rearvy before controlling this phone."
            try {
                when (command) {
                    is PhoneCommand.DeviceFact -> when (command.intent) {
                        LocalIntent.TIME -> android.text.format.DateFormat.getTimeFormat(context).format(java.util.Date())
                        LocalIntent.DATE -> java.text.DateFormat.getDateInstance(java.text.DateFormat.FULL).format(java.util.Date())
                        LocalIntent.BATTERY -> {
                            val level = context.getSystemService(android.os.BatteryManager::class.java)
                                .getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY)
                            if (level in 0..100) "Battery: $level%" else "Battery level unavailable."
                        }
                        LocalIntent.CHARGING -> if (context.getSystemService(android.os.BatteryManager::class.java).isCharging)
                            "Your phone is charging." else "Your phone is not charging."
                        LocalIntent.STORAGE -> android.text.format.Formatter.formatFileSize(context, context.filesDir.usableSpace) + " free"
                    }
                    is PhoneCommand.ResearchNote ->
                        (context.applicationContext as RearvyApplication).container.mariaEngine.researchNote(command.topic)
                    is PhoneCommand.BackgroundTask ->
                        (context.applicationContext as RearvyApplication).container.mariaEngine.dispatchWorkerTask(command.goal)
                    is PhoneCommand.Screen -> if (command.request == ScreenRequest.Setup) {
                        openSettings(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                        "Enable Rearvy screen tasks only if you want local reading of visible app labels and navigation clicks. Say stop screen task to stop."
                    } else ScreenTaskService.handle(uid, command.request)
                    is PhoneCommand.Navigate -> NavigationService.handle(uid, command)
                    PhoneCommand.NavigationSetup -> {
                        openSettings(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                        "Enable Rearvy navigation to allow swipes and system navigation across apps. This service cannot read screen contents. Then repeat your command."
                    }
                    PhoneCommand.TimerDuration -> "For how long?"
                    PhoneCommand.CallTarget -> "Who should I call?"
                    is PhoneCommand.Call -> placePhoneCall(context, command.target, uid)
                    is PhoneCommand.ClockTimer -> startClockTimer(command)
                    is PhoneCommand.Lock -> lock(command.delayMs, uid)
                    is PhoneCommand.KeepAwake -> {
                        if (!androidx.core.app.NotificationManagerCompat.from(context).areNotificationsEnabled()) {
                            openSettings(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
                            "Enable Rearvy notifications so the screen-awake timer has a visible Stop control, then repeat the command. No awake timer has started."
                        } else if (!Settings.canDrawOverlays(context)) {
                            openSettings(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}")))
                            "Enable Rearvy’s display-over-other-apps permission, then repeat the command. No awake timer has started."
                        } else {
                            PhoneAwakeService.start(context, command.durationMs, uid)
                        }
                    }
                    is PhoneCommand.PreferApp -> {
                        val matches = findApps(command.label)
                        if (matches.size != 1) "Choose one installed app by its exact name."
                        else {
                            prefs.edit().putString("preferred:$uid:${command.activity}", matches.single().activityInfo.packageName).apply()
                            "Saved ${command.label} for ${command.activity}."
                        }
                    }
                    is PhoneCommand.OpenApp -> {
                        if (command.label == "@video editing") {
                            val selected = prefs.getString("preferred:$uid:video editing", null) ?: "CapCut"
                            launchApp(selected, uid)
                        } else launchApp(command.label, uid)
                    }
                    is PhoneCommand.Calculate -> {
                        if (!text.contains("background", ignoreCase = true)) {
                            val opened = launchApp("calculator", uid)
                            if (opened != "Opening…") return@withContext "${command.answer}. $opened"
                        }
                        android.widget.Toast.makeText(context, command.answer, android.widget.Toast.LENGTH_LONG).show()
                        command.answer
                    }
                    PhoneCommand.Cancel -> { cancelAll(); "Cancelled phone timers." }
                    PhoneCommand.Status -> {
                        val remaining = remainingLockMs(uid)
                        val awake = PhoneAwakeService.remainingMs(uid)
                        "${if (remaining > 0) "Screen locks in ${(remaining + 999) / 1000} seconds." else "No screen-lock timer is active."} " +
                            if (awake > 0) "Keeping the screen awake for ${(awake + 999) / 1000} more seconds." else "No screen-awake timer is active."
                    }
                }
            } catch (error: Exception) {
                if (error is kotlinx.coroutines.CancellationException) throw error
                "Phone control failed: ${error.message ?: "Android did not allow this action"}."
            }
        }
    }

    private fun startClockTimer(command: PhoneCommand.ClockTimer): String {
        val request = Intent(AlarmClock.ACTION_SET_TIMER)
            .putExtra(AlarmClock.EXTRA_LENGTH, command.seconds)
            .putExtra(AlarmClock.EXTRA_SKIP_UI, true)
            .putExtra(AlarmClock.EXTRA_MESSAGE, "Rearvy")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION)
        val target = request.resolveActivity(context.packageManager)
            ?: return "No Clock app is available to start a timer."
        if (target.packageName == "android") return "Choose a default Clock app before setting a timer."
        context.startActivity(request.setComponent(target))
        return command.acknowledgement
    }

    private fun lock(delayMs: Long, uid: String): String {
        if (!context.packageManager.hasSystemFeature("android.software.device_admin")) return "This device does not support Android device-admin screen locking."
        if (!policy.isAdminActive(admin)) {
            openSettings(Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
                putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, admin)
                putExtra(DevicePolicyManager.EXTRA_ADD_EXPLANATION, "Allow Rearvy to lock the screen when you ask. No data-wipe permission is requested.")
            })
            return "Enable Rearvy’s screen-lock permission in Android, then repeat the command. No lock timer has started."
        }
        if (delayMs == 0L) {
            cancelAll()
            policy.lockNow()
            return "Locked."
        }
        if (Build.VERSION.SDK_INT >= 31 && !alarms.canScheduleExactAlarms()) {
            openSettings(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:${context.packageName}")))
            return "Allow Alarms & reminders for Rearvy, then repeat the command. No lock timer has started."
        }
        val token = UUID.randomUUID().toString()
        val deadline = SystemClock.elapsedRealtime() + delayMs
        val pending = lockIntent(token)
        try {
            alarms.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, deadline, pending)
            val oldToken = prefs.getString("token", null)
            check(prefs.edit().putString("token", token).putString("uid", uid).putLong("deadline", deadline)
                .putInt("boot", bootCount()).commit()) { "Could not save the phone timer" }
            if (oldToken != null) alarms.cancel(lockIntent(oldToken))
        } catch (error: Exception) {
            alarms.cancel(pending)
            throw error
        }
        return "Locking in ${delayMs / 1000} seconds."
    }

    fun cancelAll() {
        prefs.getString("token", null)?.let { alarms.cancel(lockIntent(it)) }
        prefs.edit().clear().commit()
        context.stopService(Intent(context, PhoneAwakeService::class.java))
    }

    private fun bootCount() = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1)
    private fun remainingLockMs(uid: String): Long =
        if (prefs.getString("uid", null) == uid && prefs.getInt("boot", -2) == bootCount())
            (prefs.getLong("deadline", 0) - SystemClock.elapsedRealtime()).coerceAtLeast(0) else 0

    fun receiveLock(token: String?) {
        if (token == null || token != prefs.getString("token", null)) return
        val uid = userId()
        val valid = uid != null && uid == prefs.getString("uid", null) &&
            prefs.getInt("boot", -2) == bootCount() &&
            SystemClock.elapsedRealtime() >= prefs.getLong("deadline", Long.MAX_VALUE)
        prefs.edit().clear().commit()
        if (valid && policy.isAdminActive(admin)) {
            context.stopService(Intent(context, PhoneAwakeService::class.java))
            policy.lockNow()
        }
    }

    private fun lockIntent(token: String) = PendingIntent.getBroadcast(context, 0,
        Intent(context, PhoneLockReceiver::class.java).setData(Uri.parse("rearvy-phone://lock/$token")),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    private fun openSettings(intent: Intent) = context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

    internal suspend fun findApps(label: String) = withContext(Dispatchers.IO) {
            context.packageManager.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
                .filter { it.loadLabel(context.packageManager).toString().equals(label, ignoreCase = true) || it.activityInfo.packageName == label }
                .distinctBy { it.activityInfo.packageName }
        }

    private suspend fun launchApp(label: String, uid: String): String {
        val matches = findApps(label)
        if (matches.isEmpty()) return "I couldn’t find an installed app named ‘$label’. Use its exact launcher name."
        if (matches.size > 1) return "Several apps are named ‘$label’. Repeat the command with the package name: ${matches.joinToString { it.activityInfo.packageName }}."
        check(userId() == uid) { "The signed-in account changed; repeat the command" }
        val match = matches.single()
        context.startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            .setComponent(ComponentName(match.activityInfo.packageName, match.activityInfo.name))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        return "Opening…"
    }
}

class PhoneAdminReceiver : DeviceAdminReceiver() {
    override fun onDisabled(context: Context, intent: Intent) { PhoneControls(context).cancelAll() }
}

class PhoneLockReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED) {
            PhoneControls(context).cancelAll()
        } else {
            // Receiver is private; a unique persisted token prevents obsolete alarms from locking.
            runCatching { PhoneControls(context).receiveLock(intent.data?.lastPathSegment) }
        }
    }
}
