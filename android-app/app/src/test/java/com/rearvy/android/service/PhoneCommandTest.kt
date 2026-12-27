package com.rearvy.android.service

import org.junit.Assert.*
import org.junit.Test

class PhoneCommandTest {
    @Test fun screenTasksSupportExplicitAppControls() {
        assertEquals(
            ScreenRequest.Run(listOf(ScreenStep(ScreenOp.OPEN, "capcut"),
                ScreenStep(ScreenOp.CLICK, "capcut", "new project"))),
            parseScreenRequest("screen task open capcut then tap new project in capcut")
        )
        assertEquals(ScreenRequest.Help, parseScreenRequest("screen task tap pay in wallet"))
    }
    @Test fun researchNoteRequiresExplicitSave() {
        assertEquals(PhoneCommand.ResearchNote("potential clients in dubai"),
            parsePhoneCommand("Research potential clients in Dubai and save the results to Rearvy notes"))
        assertNull(parsePhoneCommand("Research potential clients in Dubai"))
    }
    @Test fun videoEditorPreferenceCommands() {
        assertEquals(PhoneCommand.PreferApp("video editing", "capcut"), parsePhoneCommand("Use CapCut for video editing"))
        assertEquals(PhoneCommand.OpenApp("@video editing"), parsePhoneCommand("Open and edit a video"))
        assertNull(parsePhoneCommand("Use CapCut for video editing and call Mom"))
    }
    @Test fun spokenBackgroundRequestsAcceptPolitePrefixesAndSentenceBreaks() {
        val goal = "Write a short poem about a blue garden."
        for (prefix in listOf(
            "Hey Maria, can you please run this in the background:",
            "Could you run this in the background,",
            "Background task.",
            "Rearvy, please delegate to a worker:"
        )) {
            assertEquals(prefix, PhoneCommand.BackgroundTask(goal), parsePhoneCommand("$prefix $goal"))
        }
        assertEquals(PhoneCommand.ClockTimer(300),
            parsePhoneCommand("Can you run this in the background: set a timer for five minutes?"))
        for (text in listOf(
            "Can you explain how to run this in the background: open Clock?",
            "Don't run this in the background: call Alex",
            "Can you run this in the background?",
            "Background task: ...",
            "Explain why background tasks need permission"
        )) assertNull(text, parsePhoneCommand(text))
    }

    @Test fun spokenCommandsPreserveTaskContentAndRejectIndirectInstructions() {
        assertEquals(PhoneCommand.OpenApp("settings"), parsePhoneCommand("Hey Maria, can you please open Settings?"))
        assertEquals(PhoneCommand.BackgroundTask("Draft a note to Sam."),
            parsePhoneCommand("Run this in the background: Draft a note to Sam."))
        assertNull(parsePhoneCommand("Explain how to run in the background: open Settings"))
        assertNull(parsePhoneCommand("Could you explain how to lock my phone?"))
    }

    @Test fun clockCountdownIsIndependentOfScreenTimers() {
        assertEquals(PhoneCommand.ClockTimer(300), parsePhoneCommand("Set a timer for five minutes."))
        assertEquals(PhoneCommand.ClockTimer(300), parsePhoneCommand("Start a 5-minute timer in Clock"))
        assertEquals(PhoneCommand.ClockTimer(90), parsePhoneCommand("Background task, set a timer for 1 minute and 30 seconds"))
        assertEquals(PhoneCommand.ClockTimer(86400), parsePhoneCommand("Set a timer in the Clock app for 24 hours"))
        listOf("Set a timer for 0 seconds", "Set a timer for 25 hours", "Do not start a ten minute timer",
            "Start a timer for 1 minute then open Chrome", "Start a timer for 2 minutes 3 minutes").forEach {
            assertNull(it, parsePhoneCommand(it))
        }
    }

    @Test fun contactChoiceRequiresAllFourDigits() {
        assertEquals(ContactSelector("sam", "1234"), contactSelector("sam ending 1234"))
        assertEquals(ContactSelector("sam lee", "0123"), contactSelector("sam lee, ending in 0 1 2 3"))
        assertEquals(ContactSelector("sam ending 12", ""), contactSelector("sam ending 12"))
    }

    @Test fun directCallsAndQuietActions() {
        assertEquals(PhoneCommand.Call("sam lee"), parsePhoneCommand("Maria, please call Sam Lee."))
        assertEquals("+15550101234", directCallNumber("+1 (555) 010-1234"))
        assertNull(directCallNumber("*123#"))
        assertNull(directCallNumber("5551234,123"))
        assertNull(parsePhoneCommand("Call Sam tomorrow"))
        assertNull(parsePhoneCommand("Do not call Sam"))
        assertNull(parsePhoneCommand("Call Sam and then call Jane"))
        assertEquals(PhoneCommand.TimerDuration, parsePhoneCommand("Set a timer"))
        assertEquals(PhoneCommand.CallTarget, parsePhoneCommand("Make a call"))
        assertTrue(PhoneCommand.Call("sam").quietAfter("Calling…"))
        assertFalse(PhoneCommand.Call("sam").quietAfter("Multiple matches. What number?"))
        assertTrue(PhoneCommand.OpenApp("clock").quietAfter("Opening…"))
        assertFalse(PhoneCommand.Status.quietAfter("No timers."))
    }

    @Test fun requestedTimers() {
        assertEquals(PhoneCommand.Lock(15 * 60_000L), parsePhoneCommand("In the next 15 minutes, close the phone."))
        assertEquals(PhoneCommand.Lock(23 * 60_000L), parsePhoneCommand("Lock my phone in 23 minutes"))
        assertEquals(PhoneCommand.KeepAwake(26 * 60_000L), parsePhoneCommand("For the next 26 minutes, I want you to keep the phone open."))
        assertEquals(PhoneCommand.KeepAwake(90_000L), parsePhoneCommand("Keep my screen on for 90 seconds"))
    }

    @Test fun launchAndControl() {
        assertEquals(PhoneCommand.OpenApp("google maps"), parsePhoneCommand("Please open Google Maps"))
        assertEquals(PhoneCommand.Cancel, parsePhoneCommand("Cancel the phone timer"))
        assertEquals(PhoneCommand.Status, parsePhoneCommand("Phone timer status"))
        assertEquals(PhoneCommand.Lock(0), parsePhoneCommand("Lock my phone now"))
    }

    @Test fun durationBoundsAndNormalization() {
        assertEquals(PhoneCommand.Lock(86_400_000L), parsePhoneCommand("Please lock my phone in 24 hours!"))
        assertEquals(PhoneCommand.KeepAwake(1_000L), parsePhoneCommand("  keep   my screen awake for 1 second  "))
        assertEquals(PhoneCommand.OpenApp("com.google.android.apps.maps"), parsePhoneCommand("Launch app com.google.android.apps.maps"))
        assertNull(parsePhoneCommand("Keep my screen on for 86401 seconds"))
        assertNull(parsePhoneCommand("\"Lock my phone now\""))
        assertNull(parsePhoneCommand("Open https://example.com"))
    }

    @Test fun rejectsAmbiguousOrUnsafeRequests() {
        listOf("How do I lock my phone in 15 minutes?", "Don't lock my phone",
            "Explain how to open Maps", "Lock my phone in 0 minutes", "Lock my phone in 99999999999999 hours",
            "Lock my phone in -5 minutes", "Lock my phone in 1.5 minutes", "Keep my phone open",
            "Lock my phone in 2 minutes and open Maps", "Close the phone in 25 hours").forEach {
            assertNull(it, parsePhoneCommand(it))
        }
    }
}
