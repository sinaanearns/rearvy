package com.rearvy.android.service

import android.app.AlarmManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Intent
import android.os.ParcelFileDescriptor
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.test.platform.app.InstrumentationRegistry
import com.rearvy.android.MainActivity
import com.rearvy.android.RearvyApplication
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.After

/** Run only on a dedicated emulator with an existing signed-in test session. */
class PhoneTimerIntegrationTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val controls = PhoneControls(context)
    private var activatedAdminForTest = false

    private fun shell(command: String) = instrumentation.uiAutomation.executeShellCommand(command).use {
        ParcelFileDescriptor.AutoCloseInputStream(it).bufferedReader().readText()
    }

    private fun prepare() {
        assumeTrue("Sign in to the emulator's Rearvy test account first",
            (context.applicationContext as RearvyApplication).container.authManager.currentUser.value != null)
        shell("input keyevent KEYCODE_WAKEUP")
        shell("wm dismiss-keyguard")
        context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        // The existing home carousel animates continuously; waiting for global UI idle can hang.
        Thread.sleep(1_000)
    }

    private fun requireLockPermissions() {
        val policy = context.getSystemService(DevicePolicyManager::class.java)
        val admin = ComponentName(context, PhoneAdminReceiver::class.java)
        if (!policy.isAdminActive(admin)) {
            shell("dpm set-active-admin ${admin.flattenToString()}")
            activatedAdminForTest = policy.isAdminActive(admin)
        }
        assumeTrue(policy.isAdminActive(admin))
        assumeTrue(context.getSystemService(AlarmManager::class.java).canScheduleExactAlarms())
    }

    @After fun restoreDeviceAdmin() {
        if (activatedAdminForTest) {
            val policy = context.getSystemService(DevicePolicyManager::class.java)
            val admin = ComponentName(context, PhoneAdminReceiver::class.java)
            policy.removeActiveAdmin(admin)
            repeat(50) { if (policy.isAdminActive(admin)) Thread.sleep(100) }
        }
    }

    @Test(timeout = 20_000) fun expiredStartRequestDoesNotCrashTheApp() {
        ContextCompat.startForegroundService(context, Intent(context, PhoneAwakeService::class.java)
            .putExtra("id", "expired-test-request"))
        // Android reports a missing foreground promotion asynchronously.
        Thread.sleep(7_000)
    }

    @Test(timeout = 30_000) fun scheduledLockActuallyTurnsTheScreenOff() = runBlocking {
        prepare()
        requireLockPermissions()
        try {
            val result = controls.handle("Lock my phone in 2 seconds").orEmpty()
            assertTrue(result, result.contains("in 2 seconds"))
            val power = context.getSystemService(PowerManager::class.java)
            val deadline = android.os.SystemClock.elapsedRealtime() + 10_000
            while (power.isInteractive && android.os.SystemClock.elapsedRealtime() < deadline) Thread.sleep(100)
            assertFalse("The scheduled alarm must turn the screen off", power.isInteractive)
        } finally {
            controls.cancelAll()
            shell("input keyevent KEYCODE_WAKEUP")
            shell("wm dismiss-keyguard")
        }
    }

    @Test(timeout = 30_000) fun replacingAndCancellingRejectsStaleAlarmDeliveries() = runBlocking {
        prepare()
        requireLockPermissions()
        val prefs = context.getSharedPreferences("rearvy_phone_controls", 0)
        try {
            assertTrue(controls.handle("Lock my phone in 30 seconds").orEmpty().contains("in 30 seconds"))
            val oldToken = prefs.getString("token", null)
            assertTrue(controls.handle("Lock my phone in 40 seconds").orEmpty().contains("in 40 seconds"))
            val newToken = prefs.getString("token", null)
            assertNotEquals(oldToken, newToken)
            controls.receiveLock(oldToken)
            assertEquals(newToken, prefs.getString("token", null))
            assertTrue(controls.handle("Cancel the phone timer").orEmpty().startsWith("Cancelled"))
            controls.receiveLock(newToken)
            assertNull(prefs.getString("token", null))
            assertTrue(context.getSystemService(PowerManager::class.java).isInteractive)
            assertTrue(controls.handle("Phone timer status").orEmpty().contains("No screen-lock timer"))
        } finally { controls.cancelAll() }
    }

    @Test(timeout = 30_000) fun awakeServiceExpiresAndReleasesItsWindow() = runBlocking {
        prepare()
        assumeTrue(Settings.canDrawOverlays(context))
        assumeTrue(NotificationManagerCompat.from(context).areNotificationsEnabled())
        try {
            val result = controls.handle("Keep my screen on for 2 seconds").orEmpty()
            assertTrue(result, result.startsWith("Keeping the screen awake"))
            // A stale start arriving during an active session must not keep it alive.
            ContextCompat.startForegroundService(context, Intent(context, PhoneAwakeService::class.java)
                .putExtra("id", "expired-test-request"))
            val uid = (context.applicationContext as RearvyApplication).container.authManager.currentUser.value!!.uid
            // Window removal runs asynchronously on the main thread after expiry.
            val timeout = android.os.SystemClock.elapsedRealtime() + 10_000
            var held = true
            while ((held || PhoneAwakeService.remainingMs(uid) > 0) && android.os.SystemClock.elapsedRealtime() < timeout) {
                Thread.sleep(250)
                held = shell("dumpsys window").lineSequence().any {
                    it.contains("mHoldScreenWindow=") && it.contains("RearvyScreenAwake")
                }
            }
            assertEquals(0L, PhoneAwakeService.remainingMs(uid))
            assertFalse("The awake window should be released after the timer expires", held)
        } finally { controls.cancelAll() }
    }
}
