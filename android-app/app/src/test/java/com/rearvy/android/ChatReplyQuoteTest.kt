package com.rearvy.android

import com.rearvy.android.data.model.ChatMessageUi
import com.rearvy.android.data.model.ChatReplyAuthor
import com.rearvy.android.data.model.ChatReplyQuote
import com.rearvy.android.data.model.toReplyQuote
import com.rearvy.android.data.network.RearvyApiClient
import com.rearvy.android.data.repository.RearvyRepository
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatReplyQuoteTest {
    @Test
    fun `quoted replies survive the existing message payload and restore as separate text`() = runTest {
        MockWebServer().use { server ->
            val quote = ChatMessageUi("source", "assistant", "Here is your plan.\nStart with the draft.")
                .toReplyQuote()!!
            val api = RearvyApiClient(tokenProvider = { null }, baseUrlProvider = { server.url("").toString().trimEnd('/') })
            val reply = "Can you expand the first step?\nI have 30 minutes."
            val wireText = quote.withReply(reply)
            assertEquals("> Replying to Maria: Here is your plan. Start with the draft.\n\n$reply", wireText)
            val messages = api.buildUserMessagesPayload(emptyList(), wireText, latestUserMessageId = "reply")
            server.enqueue(MockResponse().setBody("""{"messages":$messages}"""))

            val restored = RearvyRepository(api).getChatMessages("chat").getOrThrow().second.single()
            assertEquals(reply, restored.text)
            assertEquals(quote, restored.replyQuote)
        }
    }

    @Test
    fun `quotes only finished text or GIFs and bounds the excerpt without splitting an emoji`() {
        val gif = ChatMessageUi("gif", "user", "", gifDataUrl = "gif-data")
        assertEquals(ChatReplyQuote(ChatReplyAuthor.YOU, "GIF"), gif.toReplyQuote())
        assertEquals(gif.toReplyQuote() to "", ChatReplyQuote.split(gif.toReplyQuote()!!.withReply("")))
        assertNull(gif.copy(isStreaming = true).toReplyQuote())
        assertNull(gif.copy(gifDataUrl = null).toReplyQuote())

        val quote = gif.copy(text = "a".repeat(238) + "😀more").toReplyQuote()!!
        assertEquals("a".repeat(238) + "…", quote.excerpt)
        assertTrue(quote.excerpt.length <= 240)
        val legacy = "> A normal blockquote\n\nAn existing message"
        assertEquals(null to legacy, ChatReplyQuote.split(legacy))
    }
}
