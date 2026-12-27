package com.rearvy.android

import com.rearvy.android.data.model.ChatMessageUi
import com.rearvy.android.data.model.MariaReactionGif
import com.rearvy.android.data.model.mariaTextBubbles
import com.rearvy.android.data.network.giphyResult
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MariaTextMessagesTest {
    @Test
    fun casualGreetingBecomesIndividualBubblesWithStableIds() {
        val live = ChatMessageUi("local", "assistant", "Hi, what are you doing?", savedId = "saved")
        val reopened = live.copy(id = "saved")
        assertEquals(listOf("Hi", "what are you doing?"), live.mariaTextBubbles().map { it.text })
        assertEquals(live.mariaTextBubbles().map { it.savedId }, reopened.mariaTextBubbles().map { it.savedId })
    }

    @Test
    fun explicitBreaksSeparateCasualTextsAndCanAddAnAnimatedReaction() {
        val messages = ChatMessageUi("message", "assistant", "You did it 🎉\n\nHow does it feel?").mariaTextBubbles()
        assertEquals(listOf("You did it 🎉", "How does it feel?", ""), messages.map { it.text })
        assertEquals(MariaReactionGif.CELEBRATE, messages.last().reactionGif)
        assertNotEquals(messages.first().savedId, messages.last().savedId)
    }

    @Test
    fun structuredAnswersAndUserMessagesKeepTheirFormatting() {
        val response = ChatMessageUi("answer", "assistant", "1. Draft the email.\n2. Send it.")
        val user = ChatMessageUi("user", "user", "Hi! What are you doing?")
        assertEquals(listOf(response), response.mariaTextBubbles())
        assertEquals(listOf(user), user.mariaTextBubbles())
    }

    @Test
    fun catalogKeepsProviderMediaUrlsIntactAndRejectsForeignHosts() {
        val item = Json.parseToJsonElement("""
            {"id":"Abc123","title":"Hello","images":{
                "fixed_width_small":{"url":"https://media2.giphy.com/x.gif?cid=123&rid=giphy.gif"},
                "fixed_width":{"url":"https://giphy.com.example.com/x.gif"}
            }}
        """.trimIndent()).jsonObject
        val gif = giphyResult(item)!!
        assertEquals("https://media2.giphy.com/x.gif?cid=123&rid=giphy.gif", gif.preview)
        assertEquals(gif.preview, gif.media)
        assertNull(giphyResult(Json.parseToJsonElement("""{"id":"../"}""").jsonObject))
    }
}
