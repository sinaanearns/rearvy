package com.rearvy.android

import com.rearvy.android.service.VoiceTurnGate
import org.junit.Assert.*
import org.junit.Test

class VoiceTurnGateTest {
    @Test fun delayedPollsDoNotJoinIsolatedClicks() {
        val gate = VoiceTurnGate()
        for (i in 1L..3L) assertFalse(gate.done(i * 500, 0.2f))
        assertFalse(gate.heardSpeech)
    }

    @Test fun wordStartingAtSilenceDeadlineCanFinish() {
        val gate = VoiceTurnGate()
        for (ms in 60L..9900L step 60) assertFalse(gate.done(ms, 0f))
        for (ms in 9960L..10080L step 60) assertFalse(gate.done(ms, 0.1f))
        assertTrue(gate.heardSpeech)
        assertTrue(gate.done(11180, 0f))
    }

    @Test fun isolatedLateNoiseHasBoundedGracePeriod() {
        val gate = VoiceTurnGate()
        assertFalse(gate.done(9990, 0.1f))
        assertTrue(gate.done(10300, 0f))
        assertFalse(gate.heardSpeech)
    }

    @Test fun sustainedSpeechDoesNotBecomeItsOwnNoiseFloor() {
        val gate = VoiceTurnGate()
        // Four seconds of connected words without a quiet gap between syllables.
        val peaks = floatArrayOf(.06f, .08f, .10f, .09f)
        for (i in 1L..68L) {
            assertFalse("cut off at frame $i", gate.done(i * 60, peaks[(i % 4).toInt()]))
        }
        assertTrue(gate.heardSpeech)
        assertTrue(gate.done(5300, 0f))
    }

    @Test fun aSteadyHumAtStartupDoesNotStartATurn() {
        val gate = VoiceTurnGate()
        for (i in 1L..40L) gate.done(i * 60, .03f)
        assertFalse(gate.done(3000, .03f))
        assertFalse(gate.heardSpeech)
    }

    @Test fun orbReturnsToIdleInRoomNoiseBeforeTheVoiceTurnEnds() {
        val gate = VoiceTurnGate()
        for (i in 1L..20L) gate.done(i * 60, 0.03f)
        assertEquals(0f, gate.speechLevel, 0f)
        for (i in 21L..25L) gate.done(i * 60, 0.18f)
        assertEquals(0.18f, gate.speechLevel, 0f)
        assertFalse(gate.done(1560, 0.03f))
        assertEquals(0f, gate.speechLevel, 0f)
        assertFalse(gate.done(1620, 0.15f))
        assertEquals(0.15f, gate.speechLevel, 0f)
        assertFalse(gate.done(1680, 0f))
        assertEquals(0f, gate.speechLevel, 0f)
    }

    @Test fun quietSpeechPassesButSpacedClicksDoNot() {
        val gate = VoiceTurnGate()
        for (i in 1L..3L) {
            gate.done(i * 500, 0.2f)
            gate.done(i * 500 + 360, 0f)
        }
        assertFalse(gate.heardSpeech)
        for (i in 1L..3L) gate.done(2000 + i * 60, 0.02f)
        assertTrue(gate.heardSpeech)
    }
    @Test fun silenceAndSpikesAreNotUploaded() {
        val gate = VoiceTurnGate()
        assertFalse(gate.done(200, 0.5f))
        assertTrue(gate.done(10000, 0f))
        assertFalse(gate.heardSpeech)
    }

    @Test fun roomNoiseDoesNotHoldTheMicrophoneForTwentyFiveSeconds() {
        val gate = VoiceTurnGate()
        for (i in 1L..10L) gate.done(i * 60, 0.20f)
        assertTrue((11L..50L).any { gate.done(it * 60, 0.03f) })
        assertTrue(gate.heardSpeech)
    }

    @Test fun speechEndsAfterPauseOrHardLimit() {
        val gate = VoiceTurnGate()
        for (i in 1L..3L) assertFalse(gate.done(i * 100, 0.2f))
        assertTrue(gate.heardSpeech)
        assertFalse(gate.done(1300, 0f))
        assertTrue(gate.done(1400, 0f))
        assertTrue(gate.done(25000, 1f))
    }
}
