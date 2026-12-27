package com.rearvy.android.ui

import android.os.Build
import android.os.ParcelFileDescriptor
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import androidx.test.platform.app.InstrumentationRegistry
import com.rearvy.android.RearvyApplication
import com.rearvy.android.ui.components.MariaGlobeOrb
import com.rearvy.android.ui.theme.RearvyTheme
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test

class MariaConnectivityToneTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun theGlobeUsesDawnOnlyWhileTheDefaultConnectionHasNoInternet() {
        // Explicit opt-in because this test temporarily changes the emulator's radio settings.
        assumeTrue(InstrumentationRegistry.getArguments().getString("exerciseConnectivity") == "true")
        assumeTrue(Build.FINGERPRINT.contains("sdk_gphone"))
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val app = instrumentation.targetContext.applicationContext as RearvyApplication
        val engine = app.container.mariaEngine

        fun shell(command: String): String =
            ParcelFileDescriptor.AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command))
                .bufferedReader().use { it.readText().trim() }

        val wifi = shell("settings get global wifi_on")
        val data = shell("settings get global mobile_data")
        assumeTrue(wifi in setOf("0", "1") && data in setOf("0", "1"))
        compose.waitUntil(30_000) { !engine.uiState.value.isOffline }
        compose.setContent {
            val state by engine.uiState.collectAsState()
            RearvyTheme {
                MariaGlobeOrb(Modifier.testTag("maria-tone"), size = 28.dp, isOffline = state.isOffline)
            }
        }

        fun lowerGlobeColor() = compose.onNodeWithTag("maria-tone").captureToImage().toPixelMap().let {
            it[it.width / 2, it.height * 3 / 4]
        }

        fun restoreConnections() {
            shell("svc data ${if (data == "1") "enable" else "disable"}")
            shell("svc wifi ${if (wifi == "1") "enable" else "disable"}")
        }

        val online = lowerGlobeColor()
        assertTrue("Dusk should be warmer than Dawn", online.red > online.green)
        try {
            shell("svc wifi disable")
            shell("svc data disable")
            compose.waitUntil(30_000) { engine.uiState.value.isOffline }
            val offline = lowerGlobeColor()
            assertTrue("Dawn should have a brighter blue palette", offline.green > offline.red)
        } finally {
            restoreConnections()
        }
        compose.waitUntil(45_000) { !engine.uiState.value.isOffline }
        val reconnected = lowerGlobeColor()
        assertTrue("Dusk should return after reconnection", reconnected.red > reconnected.green)
    }
}
