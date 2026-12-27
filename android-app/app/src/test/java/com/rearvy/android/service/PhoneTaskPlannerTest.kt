package com.rearvy.android.service

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PhoneTaskPlannerTest {
    private val settings = phoneTaskApps.first()

    @Test fun plansFromObservedControlsAndVerifiesDestination() = runBlocking {
        val decisions = ArrayDeque(listOf(PhoneDecision("open", "Settings"),
            PhoneDecision("click", "Battery"), PhoneDecision("click", "Battery usage"),
            PhoneDecision("done", "Battery usage")))
        var screen = PhoneTaskScreen(settings, setOf("Battery"), setOf("Settings"), false)
        val result = executePhoneTask(
            apps = listOf(settings), valid = { true },
            decide = { state, _ ->
                if (decisions.size == 2) assertTrue(state.contains("Available controls: Battery usage"))
                decisions.removeFirst()
            },
            open = { assertEquals(settings, it) },
            observe = { screen },
            click = { _, label ->
                screen = if (label == "Battery") {
                    PhoneTaskScreen(settings, setOf("Battery usage"), setOf("Battery"), false)
                } else PhoneTaskScreen(settings, emptySet(), setOf("Battery usage"), false)
                true
            },
            scroll = { _, _ -> false }, settle = {},
        )
        assertEquals("Showing Battery usage in Settings.", result)
    }

    @Test fun aPrematureDoneNavigatesOnlyToTheExplicitRequestedControl() = runBlocking {
        val decisions = ArrayDeque(listOf(PhoneDecision("open", "Settings"), PhoneDecision("done", "Battery usage"),
            PhoneDecision("done", "Battery usage")))
        var screen = PhoneTaskScreen(settings, setOf("Battery usage"), setOf("Battery"), false)
        assertEquals("Showing Battery usage in Settings.", executePhoneTask(
            listOf(settings), { true }, { _, _ -> decisions.removeFirst() }, {},
            { screen }, { _, label ->
                assertEquals("Battery usage", label)
                screen = PhoneTaskScreen(settings, emptySet(), setOf(label), false)
                true
            }, { _, _ -> false }, {}, goal = "Show battery usage in Settings",
        ))
    }

    @Test fun refusesCompletionWhenOnlyTheMenuItemIsVisible() = runBlocking {
        val decisions = ArrayDeque(listOf(PhoneDecision("open", "Settings"), PhoneDecision("done", "Battery")))
        assertEquals("I couldn’t verify the result on this screen.", executePhoneTask(
            listOf(settings), { true }, { _, _ -> decisions.removeFirst() }, {},
            { PhoneTaskScreen(settings, setOf("Battery"), setOf("Settings"), false) },
            { _, _ -> error("Unexpected click") }, { _, _ -> false }, {},
        ))
    }

    @Test fun verifiedIntermediateDestinationContinuesToTheNextApp() = runBlocking {
        val clock = phoneTaskApps.last()
        val apps = listOf(settings, clock)
        val order = orderedPhoneApps("Show Stopwatch in Clock then Battery usage in Settings", apps)
        assertEquals(listOf(clock, settings), order)
        val opened = mutableListOf<PhoneTaskApp>()
        val decisions = ArrayDeque(listOf(PhoneDecision("open", "Clock"),
            PhoneDecision("done", "Stopwatch"), PhoneDecision("done", "Battery usage")))
        assertEquals("Showing Battery usage in Settings.", executePhoneTask(
            apps, { true }, { _, _ -> decisions.removeFirst() }, { opened.add(it) },
            { app -> PhoneTaskScreen(app, emptySet(),
                setOf(if (app == clock) "Stopwatch" else "Battery usage"), false) },
            { _, _ -> error("Unexpected click") }, { _, _ -> false }, {}, orderedApps = order,
        ))
        assertEquals(order, opened)
    }

    @Test fun ignoresAdviceAndAcceptsNaturalRequests() {
        assertTrue(mayBePhoneTask("Please show me battery usage in Settings"))
        assertTrue(mayBePhoneTask("Bring up the battery usage screen"))
        assertFalse(mayBePhoneTask("How do I show battery usage in Settings?"))
    }
}
