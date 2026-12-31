package com.rearvy.android

import com.rearvy.android.data.model.ChatMessageUi
import com.rearvy.android.data.model.ChatSummary
import com.rearvy.android.viewmodel.afterSavedReply
import com.rearvy.android.viewmodel.afterStreamFailure
import org.junit.Assert.*
import org.junit.Test

class ChatHistoryRetryTest {
    @Test fun failedPlaceholderIsRemovedButPartialContentIsRetained() {
        val empty = ChatMessageUi("id", "assistant", "", isStreaming = true)
        assertNull(empty.afterStreamFailure())
        val partial = empty.copy(text = "First paragraph").afterStreamFailure()
        assertEquals("First paragraph", partial?.text)
        assertEquals(false, partial?.isStreaming)
    }

    @Test fun savedRepliesStayWithinTheirPinnedGroup() {
        val chats = listOf(ChatSummary("p", is_pinned = true), ChatSummary("a"), ChatSummary("b"))
        val updated = chats.afterSavedReply("b", "now")
        assertEquals(listOf("p", "b", "a"), updated.map { it.id })
        assertEquals("now", updated[1].updated_at)
        assertSame(chats, chats.afterSavedReply("unknown", "now"))
        assertEquals("p", updated.afterSavedReply("p", "later").first().id)
    }
}
