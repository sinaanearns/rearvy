package com.rearvy.android

import com.rearvy.android.data.network.RearvyApiClient
import org.junit.Assert.assertEquals
import org.junit.Test

class ChatEndpointTest {
    @Test
    fun productionChatAndHistoryUseTheWorker() {
        val client = RearvyApiClient({ null }, { "https://www.rearvy.com/" })
        for (path in listOf("/api/chat", "/api/ai/usage", "/api/chat/voice-notes/abc/message", "/api/dashboard/chats", "/api/dashboard/chats?limit=10", "/api/dashboard/chats/abc")) {
            assertEquals("https://rearvy-chat.sinaan030.workers.dev$path", client.endpoint(path))
        }
        for (path in listOf("dashboard/projects", "integrations/connected", "integrations/claude",
            "assistant/alerts", "assistant/alerts/a", "audio/transcribe", "knowledge", "knowledge/search", "memories",
            "work/coworkers", "work/missions?view=full", "work/missions/id/run", "work/coworkers/id/instruct",
            "work/missions/kill-switch", "work/runs?limit=25", "work/tasks", "work/pairing",
            "cloud-computer/sessions", "insights/overview", "automations", "automations/id/run")) {
            assertEquals("https://rearvy-chat.sinaan030.workers.dev/api/$path", client.endpoint("/api/$path"))
        }
        assertEquals("https://www.rearvy.com/api/billing/entitlement", client.endpoint("/api/billing/entitlement"))
    }

    @Test
    fun customBackendKeepsItsChatRequests() {
        val client = RearvyApiClient({ null }, { "https://example.invalid" })
        assertEquals("https://example.invalid/api/chat", client.endpoint("/api/chat"))
    }
}
