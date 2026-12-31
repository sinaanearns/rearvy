package com.rearvy.android

import com.rearvy.android.data.model.requestsMotion
import com.rearvy.android.data.model.showPdfFor
import com.rearvy.android.util.decodeMotionCards
import com.rearvy.android.util.motionDuration
import org.junit.Assert.*
import org.junit.Test

class ChatOutputIntentTest {
    @Test fun pdfIsOptInOutsideFinishedDocuments() {
        val body = "A long paragraph with examples and details.\n\n".repeat(18)
        for (prompt in listOf("Hi", "What can you do?", "Generate me a video for my SaaS", "Write a video script",
            "Write an essay, no PDF", "Summarize this PDF", "How do I create a PDF?", "Give me project ideas",
            "Write a report in DOCX", "Prepare a project website")) {
            assertFalse(prompt, showPdfFor(prompt, body))
        }
        for (prompt in listOf("/pdf launch", "Make a PDF", "Give me this as a PDF", "PDF please")) {
            assertTrue(prompt, showPdfFor(prompt, "Short answer"))
        }
        for (prompt in listOf("Write an essay on tides", "Create a project report", "Prepare a school project on ecology")) {
            assertTrue(prompt, showPdfFor(prompt, body))
            assertFalse(prompt, showPdfFor(prompt, "Which topic?"))
        }
    }

    @Test fun onlyGenerationRequestsStartRendering() {
        for (text in listOf("generate me a video for my SaaS", "Can you make a product reel?", "/motion launch",
            "Create a 10-second video about my SaaS", "I want you to create a promo")) assertTrue(text, requestsMotion(text))
        for (text in listOf("write a video script", "generate video ideas", "make a video call", "Create a video player",
            "How do I make a video?", "Create a script for a video")) assertFalse(text, requestsMotion(text))
        assertEquals(10, motionDuration("Create a 10-second video"))
        assertEquals(120, motionDuration("2 minute reel"))
        assertTrue(runCatching { decodeMotionCards("Here is a script") }.isFailure)
        assertTrue(runCatching { decodeMotionCards("[]") }.isFailure)
    }
}
