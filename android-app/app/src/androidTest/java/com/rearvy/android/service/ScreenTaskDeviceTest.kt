package com.rearvy.android.service

import android.accessibilityservice.AccessibilityServiceInfo
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertTrue
import org.junit.Test

class ScreenTaskDeviceTest {
    @Test fun navigateClockThenSettings() = runBlocking {
        val inst = InstrumentationRegistry.getInstrumentation()
        val ui = inst.uiAutomation
        val original = ui.serviceInfo.flags
        ui.serviceInfo = ui.serviceInfo.apply { flags = flags or AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS }
        val context = inst.targetContext
        val plan = parseScreenRequest("screen task open clock then click stopwatch in clock then click timer in clock then wait for 5 in clock then open settings then wait for battery in settings") as ScreenRequest.Run
        val controls = PhoneControls(context)
        val apps = plan.steps.map { it.app }.distinct().associateWith {
            controls.findApps(it).single().activityInfo.packageName
        }
        try {
            val result = runScreenSteps(plan.steps, { true }, { step ->
                sampleStep(context, step, apps.getValue(step.app), { ui.windows }) { true }
            }, {})
            assertTrue(result, result.contains("completed 6"))
        } finally {
            ui.serviceInfo = ui.serviceInfo.apply { flags = original }
        }
    }
}
