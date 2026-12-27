package com.rearvy.android.service

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MariaVoiceProtocolTest {
    @Test
    fun usesTheDesktopVoice() {
        val update = Json.parseToJsonElement(mariaVoiceSessionUpdate).jsonObject
        assertEquals(
            "anna",
            update.getValue("session").jsonObject.getValue("output")
                .jsonObject.getValue("voice").jsonPrimitive.content
        )
    }

    @Test
    fun speculativeReplyInSameSpeechSegmentIsPreserved() {
        val tracker = MariaTurnTracker()
        val segOnSpeechStart = tracker.onSpeechStarted()
        val segAtToolCall = tracker.speechSegment
        tracker.onReplyStarted("reply-1")
        val kind = tracker.onUserTranscript("How is business today?")

        assertEquals(MariaTurnTracker.TranscriptKind.REAL, kind)
        assertEquals(segOnSpeechStart, segAtToolCall)
        assertEquals(segOnSpeechStart, tracker.speechSegment)
        assertTrue(tracker.acceptsAudio())
        assertTrue(tracker.acceptsAgentTranscript("reply-1", interrupted = false))
    }

    @Test
    fun newQuestionSupersedesPreviousSegmentAndToolCalls() {
        val tracker = MariaTurnTracker()

        // Question 1 starts and fires a reply/tool call in segment 1
        val seg1 = tracker.onSpeechStarted()
        assertEquals(MariaTurnTracker.TranscriptKind.REAL, tracker.onUserTranscript("First question"))
        val turn1 = tracker.currentTurnId
        tracker.onReplyStarted("fc-c1")
        tracker.onReplyDone("fc-c1", interrupted = false)
        assertFalse(tracker.awaitingReplyDone)

        // User asks Question 2 in segment 2 before Question 1 finishes
        val seg2 = tracker.onSpeechStarted()
        assertEquals(MariaTurnTracker.TranscriptKind.REAL, tracker.onUserTranscript("Second question"))
        val turn2 = tracker.currentTurnId

        assertTrue(turn2 > turn1)
        assertTrue(tracker.isStaleSegment(seg1))
        assertFalse(tracker.isStaleSegment(seg2))
        assertFalse(tracker.acceptsAgentTranscript("fc-c1", interrupted = false))
    }

    @Test
    fun replyDoneWithoutFcPrefixUnblocksToolFlushing() {
        val tracker = MariaTurnTracker()
        tracker.onSpeechStarted()
        tracker.onUserTranscript("Check my calendar")
        tracker.onReplyStarted("ordinary-reply-id")
        assertTrue(tracker.awaitingReplyDone)

        tracker.onReplyDone("ordinary-reply-id", interrupted = false)
        assertFalse(tracker.awaitingReplyDone)
    }

    @Test
    fun fillerUtterancesAreIgnoredAndGoodbyesDetected() {
        assertTrue(isFillerUtterance("Mm."))
        assertTrue(isFillerUtterance("uh-huh, okay"))
        assertFalse(isFillerUtterance("Tell me about my orders"))

        assertTrue(isMariaGoodbyePhrase("Bye Maria!"))
        assertTrue(isMariaGoodbyePhrase("goodbye maria"))
        assertFalse(isMariaGoodbyePhrase("say bye to John"))
    }

    @Test
    fun prepareMariaSpeechTextStripsMarkdown() {
        val cleaned = prepareMariaSpeechText("## Hello **world**\n- Check [Rearvy](https://rearvy.com)")
        assertEquals("Hello world Check Rearvy", cleaned)
    }
}
