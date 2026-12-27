package com.rearvy.android

import com.rearvy.android.data.network.RearvyApiClient
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.TimeUnit

class AudioUploadTest {
    @Test
    fun sendsAuthenticatedWavAndReturnsTranscription() = runBlocking {
        MockWebServer().use { server ->
            val response = """{"text":"Hello Rearvy."}"""
            server.enqueue(MockResponse().setBody(response))

            assertEquals(response, client(server).postMultipartAudio("/api/audio/transcribe", byteArrayOf(1, 2)))
            val request = requireNotNull(server.takeRequest(5, TimeUnit.SECONDS))
            assertEquals("/api/audio/transcribe", request.path)
            assertEquals("Bearer test-token", request.getHeader("Authorization"))
            assertTrue(request.body.readUtf8().contains("Content-Type: audio/wav"))
        }
    }

    @Test
    fun cancellingDictationDoesNotWaitForAnUnresponsiveServer() = runBlocking {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE))
            val upload = launch(start = CoroutineStart.UNDISPATCHED) {
                client(server).postMultipartAudio("/api/audio/transcribe", byteArrayOf(1, 2))
            }
            try {
                assertNotNull(server.takeRequest(5, TimeUnit.SECONDS))
            } finally {
                withTimeout(5_000) { upload.cancelAndJoin() }
            }
        }
    }

    private fun client(server: MockWebServer) = RearvyApiClient(
        tokenProvider = { "test-token" },
        baseUrlProvider = { server.url("/").toString() }
    )
}
