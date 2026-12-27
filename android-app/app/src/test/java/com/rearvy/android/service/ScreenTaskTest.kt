package com.rearvy.android.service

import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test

@OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
class ScreenTaskTest {
    @Test fun exactCommandsOnly() {
        assertNull(parsePhoneCommand("explain screen task click home in Clock"))
        for (bad in listOf("click send in mail", "click delete in gallery", "watch clock then open mail", "tap help in mail then pay")) {
            assertEquals(PhoneCommand.Screen(ScreenRequest.Help), parsePhoneCommand("screen task $bad"))
        }
        val task = parsePhoneCommand("Screen task, open Clock then tap Timer in Clock.") as PhoneCommand.Screen
        assertEquals(listOf(ScreenStep(ScreenOp.OPEN, "clock"), ScreenStep(ScreenOp.CLICK, "clock", "timer")),
            (task.request as ScreenRequest.Run).steps)
    }

    @Test fun waitsForConditionThenActsOnce() = runTest {
        val plan = parseScreenRequest("screen task wait for ready in clock then tap home in calendar") as ScreenRequest.Run
        var polls = 0
        val calls = mutableListOf<String>()
        runScreenSteps(plan.steps, { true }, {
            calls.add(it.app)
            ScreenSample(2, 3, ++polls >= 3)
        }, {}, { testScheduler.currentTime })
        assertEquals(listOf("clock", "clock", "clock", "calendar"), calls)
    }

    @Test fun watchCountsChangesAndStopsAtDeadline() = runTest {
        var polls = 0
        val result = runScreenSteps(listOf(ScreenStep(ScreenOp.WATCH, "clock")), { true },
            { ScreenSample(1, if (++polls > 2) 2 else 1, false) }, {}, { testScheduler.currentTime })
        assertEquals("Watch ended after 1 changes.", result)
        assertEquals(75, polls)
    }

    @Test fun ownerLossStopsBeforeNextAction() = runTest {
        var active = true
        val plan = parseScreenRequest("screen task wait for ready in clock then click home in calendar") as ScreenRequest.Run
        val result = runScreenSteps(plan.steps, { active }, {
            assertEquals(ScreenOp.WAIT, it.op)
            active = false
            ScreenSample(1, 1, true)
        }, {}, { testScheduler.currentTime })
        assertEquals("Screen task stopped.", result)
    }
}
