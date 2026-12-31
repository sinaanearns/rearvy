package com.rearvy.android

import com.rearvy.android.data.network.ChatStreamEvent
import com.rearvy.android.data.network.RearvyApiClient
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class ChatStreamParserTest {
    private lateinit var server: MockWebServer

    @Before
    fun setup() {
        server = MockWebServer()
        server.start()
    }

    @After
    fun teardown() {
        server.shutdown()
    }

    @Test
    fun `streamChat parses start, text deltas, tool calls, and finish events`() = runTest {
        val sseBody = listOf(
            """data: {"type":"start","messageId":"msg_1","messageMetadata":{"chatId":"chat_99"}}""",
            """data: {"type":"text-delta","delta":"Hello "}""",
            """data: {"type":"text-delta","delta":"from Rearvy!"}""",
            """data: {"type":"tool-input-available","toolCallId":"tc_1","toolName":"searchKnowledge","input":{"query":"Q4"}}""",
            """data: {"type":"tool-output-available","toolCallId":"tc_1","output":{"hits":3}}""",
            """data: {"type":"finish"}""",
            """data: [DONE]"""
        ).joinToString("\n\n") + "\n\n"

        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "text/event-stream")
                .setBody(sseBody)
        )

        val apiClient = RearvyApiClient(
            tokenProvider = { "test-firebase-jwt" },
            baseUrlProvider = { server.url("").toString().trimEnd('/') }
        )

        val payload = apiClient.buildUserMessagesPayload(emptyList(), "Hi")
        val events = apiClient.streamChat(
            chatId = null,
            projectId = null,
            messagesPayload = payload,
            aiModel = "auto",
            permissionMode = "ask",
            thinkingMode = false
        ).toList()

        val recorded = server.takeRequest()
        assertEquals("Bearer test-firebase-jwt", recorded.getHeader("Authorization"))
        assertEquals("/api/chat", recorded.path)

        assertTrue(events.any { it is ChatStreamEvent.Started && it.chatId == "chat_99" })
        val deltas = events.filterIsInstance<ChatStreamEvent.TextDelta>().joinToString("") { it.delta }
        assertEquals("Hello from Rearvy!", deltas)
        assertTrue(events.any { it is ChatStreamEvent.ToolInput && it.toolName == "searchKnowledge" })
        assertTrue(events.any { it is ChatStreamEvent.ToolOutput && it.toolCallId == "tc_1" })
        assertTrue(events.any { it is ChatStreamEvent.Finished && it.chatId == "chat_99" })
    }

    @Test
    fun `streamChat emits Finished on EOF even without explicit finish or DONE frame`() = runTest {
        val sseBody = listOf(
            """data: {"type":"start","messageId":"msg_2","messageMetadata":{"chatId":"chat_100"}}""",
            """data: {"type":"text-delta","delta":"Partial or complete text"}"""
        ).joinToString("\n\n") + "\n\n"

        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setHeader("Content-Type", "text/event-stream")
                .setBody(sseBody)
        )

        val apiClient = RearvyApiClient(
            tokenProvider = { "test-firebase-jwt" },
            baseUrlProvider = { server.url("").toString().trimEnd('/') }
        )

        val payload = apiClient.buildUserMessagesPayload(emptyList(), "Hi")
        val events = apiClient.streamChat(
            chatId = null,
            projectId = null,
            messagesPayload = payload,
            aiModel = "auto",
            permissionMode = "full-access",
            thinkingMode = false
        ).toList()

        val finished = events.filterIsInstance<ChatStreamEvent.Finished>()
        assertEquals(1, finished.size)
        assertEquals("chat_100", finished.first().chatId)
    }

    @Test
    fun `streamChat emits UserReaction and buildUserMessagesPayload preserves userReaction metadata`() = runTest {
        val server = MockWebServer()
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .addHeader("Content-Type", "text/event-stream")
                .setBody(
                    """
                    data: {"type":"start","messageId":"msg_react_1","messageMetadata":{"chatId":"chat_react","userMessageId":"user_1","userMessageReaction":"😡"}}

                    data: {"type":"text-delta","delta":"Watch your tone."}

                    data: {"type":"finish"}

                    data: [DONE]
                    """.trimIndent()
                )
        )
        server.start()
        try {
            val apiClient = RearvyApiClient(
                tokenProvider = { "test-token" },
                baseUrlProvider = { server.url("/").toString().trimEnd('/') }
            )
            val payload = apiClient.buildUserMessagesPayload(
                history = listOf("assistant" to "Previous reply"),
                latestUserText = "Why?",
                historyReactions = listOf("🔥")
            )
            val firstMsgMeta = payload.first().let {
                kotlinx.serialization.json.Json.decodeFromString<kotlinx.serialization.json.JsonObject>(it.toString())
            }["metadata"]?.let { it as? kotlinx.serialization.json.JsonObject }
            assertEquals("🔥", firstMsgMeta?.get("userReaction")?.toString()?.trim('"'))

            val events = apiClient.streamChat(
                chatId = "chat_react",
                projectId = null,
                messagesPayload = payload,
                aiModel = "auto",
                permissionMode = "auto",
                thinkingMode = false
            ).toList()

            val reactionEvents = events.filterIsInstance<ChatStreamEvent.UserReaction>()
            assertEquals(1, reactionEvents.size)
            assertEquals("user_1", reactionEvents.first().userMessageId)
            assertEquals("😡", reactionEvents.first().reaction)
        } finally {
            server.shutdown()
        }
    }
}
