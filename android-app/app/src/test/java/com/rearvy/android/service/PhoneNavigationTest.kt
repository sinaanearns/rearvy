package com.rearvy.android.service

import org.junit.Assert.*
import org.junit.Test

class PhoneNavigationTest {
    @Test fun modesAreBoundToOneExactCommand() {
        for (action in Navigation.entries) {
            for ((prefix, mode) in listOf("guide" to NavigationMode.GUIDE, "preview" to NavigationMode.PREVIEW,
                "dry run" to NavigationMode.PREVIEW, "drive" to NavigationMode.DRIVE)) {
                assertEquals(PhoneCommand.Navigate(action, mode), parsePhoneCommand("Please $prefix ${action.phrase}."))
            }
        }
        assertNull(parsePhoneCommand("don't scroll down"))
        assertNull(parsePhoneCommand("go back then go home"))
        assertNull(parsePhoneCommand("preview drive scroll down"))
        assertEquals(PhoneCommand.NavigationSetup, parsePhoneCommand("Set up phone navigation."))
    }

    @Test fun repeatExpiresAndNeverReplaysSystemActions() {
        val memory = ScrollMemory()
        memory.record("alice", Navigation.UP, 100)
        assertNull(memory.recent("bob", 101))
        assertEquals(Navigation.UP, memory.recent("alice", 15100))
        assertNull(memory.recent("alice", 15101))
        memory.record("alice", Navigation.BACK, 16000)
        assertNull(memory.recent("alice", 16001))
    }
}
