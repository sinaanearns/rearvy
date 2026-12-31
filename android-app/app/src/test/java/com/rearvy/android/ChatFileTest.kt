package com.rearvy.android

import com.rearvy.android.util.ChatFile
import com.rearvy.android.util.readChatText
import org.junit.Assert.*
import org.junit.Test

class ChatFileTest {
    @Test fun preservesUtf8AndSeparatesContentFromTheRequest() {
        val text = readChatText("\uFEFFcafé\n₹25".byteInputStream())
        assertEquals("café\n₹25", text)
        val message = ChatFile("sales.csv", text).withPrompt("Summarize")
        assertTrue(message.startsWith("Summarize\n\nAttached file"))
        assertTrue(message.contains("sales.csv"))
        assertTrue(message.contains("café\\n₹25"))
    }

    @Test fun rejectsBinaryAndOversizedFilesWithoutTruncation() {
        assertEquals(10000, readChatText("a".repeat(10000).byteInputStream()).length)
        for (text in listOf("a".repeat(10001), "abc\u0000def")) {
            assertTrue(runCatching { readChatText(text.byteInputStream()) }.isFailure)
        }
    }
}
