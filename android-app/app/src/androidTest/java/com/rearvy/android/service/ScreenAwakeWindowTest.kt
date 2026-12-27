package com.rearvy.android.service

import android.provider.Settings
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

class ScreenAwakeWindowTest {
    @Test fun holdsScreenAcrossAppsAndReleasesOnClose() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        assumeTrue("Grant display-over-other-apps on the dedicated test emulator", Settings.canDrawOverlays(context))
        fun shell(command: String): String = instrumentation.uiAutomation.executeShellCommand(command).use {
            android.os.ParcelFileDescriptor.AutoCloseInputStream(it).bufferedReader().readText()
        }
        lateinit var window: ScreenAwakeWindow
        shell("input keyevent KEYCODE_WAKEUP")
        shell("wm dismiss-keyguard")
        instrumentation.runOnMainSync { window = ScreenAwakeWindow(context); window.attach() }
        try {
            shell("input keyevent KEYCODE_HOME")
            // WindowManager publishes the display's hold-screen owner asynchronously.
            var holding = false
            repeat(20) {
                if (!holding) {
                    holding = shell("dumpsys window").lineSequence().any { line ->
                        line.contains("mHoldScreenWindow=") && line.contains("RearvyScreenAwake")
                    }
                    if (!holding) Thread.sleep(100)
                }
            }
            assertTrue("Android must honor the overlay across apps", holding)
        } finally {
            instrumentation.runOnMainSync { window.close() }
        }
        Thread.sleep(300)
        assertFalse(shell("dumpsys window").lineSequence().any {
            it.contains("mHoldScreenWindow=") && it.contains("RearvyScreenAwake")
        })
    }
}
