package com.rearvy.android

import com.rearvy.android.data.network.RearvyApiClient
import com.rearvy.android.data.network.GifRequestFailure
import com.rearvy.android.data.repository.RearvyRepository
import com.rearvy.android.util.MAX_CHAT_GIF_BYTES
import com.rearvy.android.util.isChatGif
import com.rearvy.android.util.readBoundedGif
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64
import java.time.Instant

class ChatGifTest {
    @org.junit.Test fun gifFailureDistinguishesAccessQuotaAndConnectivity() {
        assertEquals("GIF access unavailable.", GifRequestFailure(403).message)
        assertEquals("GIF limit reached. Try later.", GifRequestFailure(429).message)
        assertEquals("Check your connection and retry.", GifRequestFailure(null).message)
        assertEquals("Couldn’t load GIFs. Retry", GifRequestFailure(503).message)
    }

    @Test
    fun `validates the GIF container and bounds the file read`() {
        val data = Base64.getDecoder().decode(GIF_PAYLOAD)
        assertTrue(isChatGif(data))
        assertFalse(isChatGif(data.copyOf(data.size - 1)))
        val oversizedCanvas = data.copyOf().apply { this[7] = 9 }
        assertFalse(isChatGif(oversizedCanvas))
        assertEquals(MAX_CHAT_GIF_BYTES, readBoundedGif(ByteArray(MAX_CHAT_GIF_BYTES).inputStream()).size)
        assertThrows(IllegalArgumentException::class.java) {
            readBoundedGif(ByteArray(MAX_CHAT_GIF_BYTES + 1).inputStream())
        }
    }

    @Test
    fun `sends the original GIF part with a stable message ID and no required caption`() {
        val client = RearvyApiClient(tokenProvider = { null }, baseUrlProvider = { "https://rearvy.example" })
        val url = "data:image/gif;base64,$GIF_PAYLOAD"
        val message = client.buildUserMessagesPayload(emptyList(), "", url, "user-123").single().jsonObject
        val file = message.getValue("parts").jsonArray.single().jsonObject
        assertEquals("user-123", message.getValue("id").jsonPrimitive.content)
        assertEquals("image/gif", file.getValue("mediaType").jsonPrimitive.content)
        assertEquals(url, file.getValue("url").jsonPrimitive.content)
    }

    @Test
    fun `opens saved GIFs and captions without duplicating text or replacing legacy messages`() = runTest {
        MockWebServer().use { server ->
            val url = "data:image/gif;base64,$GIF_PAYLOAD"
            server.enqueue(MockResponse().setBody("""
                {"messages":[
                  {"id":"legacy","content":"A legacy reply"},
                  {"id":"gif","role":"user","content":"Uploaded 1 image",
                   "parts":[{"type":"file","mediaType":"image/gif","url":"$url"}]},
                  {"id":"captioned","role":"user","content":"Here you go",
                   "parts":[{"type":"text","text":"Here you go"},{"type":"file","mediaType":"image/gif","url":"$url"}],
                   "created_at":"2026-12-03T10:00:00.000Z"}
                ]}
            """.trimIndent()))
            val api = RearvyApiClient(tokenProvider = { null }, baseUrlProvider = { server.url("").toString().trimEnd('/') })
            val (_, messages) = RearvyRepository(api).getChatMessages("chat").getOrThrow()
            assertEquals(listOf("A legacy reply", "", "Here you go"), messages.map { it.text })
            assertEquals(listOf(null, url, url), messages.map { it.gifDataUrl })
            assertEquals("captioned", messages.last().savedId)
            assertEquals(Instant.parse("2026-12-03T10:00:00Z"), messages.last().createdAt)
        }
    }

    private companion object {
        const val GIF_PAYLOAD = "R0lGODlhAgACAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAFAAAACwAAAAAAgACAAAIBgABCAQQEAAh+QQBFAABACwAAAAAAgACAIEAAP8AAAAAAAAAAAAIBgABCAQQEAA7"
    }
}
