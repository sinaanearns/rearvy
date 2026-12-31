package com.rearvy.android

import com.rearvy.android.data.model.ChatMessageUi
import com.rearvy.android.service.LocalIntent
import com.rearvy.android.service.PhoneCommand
import com.rearvy.android.service.parsePhoneCommand
import com.rearvy.android.viewmodel.RecentChatCache
import org.junit.Assert.*
import org.junit.Test

class LightweightFeaturesTest {
    @Test fun classifierAbstainsOnUnrelatedMessages() {
        val examples = mapOf("How much battery do I have?" to LocalIntent.BATTERY,
            "what time is it" to LocalIntent.TIME, "Today's date" to LocalIntent.DATE,
            "free disk space" to LocalIntent.STORAGE, "is my phone charging" to LocalIntent.CHARGING)
        for ((prompt, intent) in examples) assertEquals(PhoneCommand.DeviceFact(intent), parsePhoneCommand(prompt))
        for (prompt in listOf("how much is left", "fix battery drain", "plan a date", "time travel", "battery or storage", "hello"))
            assertNull(prompt, LocalIntent.predict(prompt))
        assertTrue(parsePhoneCommand("open clock") is PhoneCommand.OpenApp)
    }

    @Test fun recentChatsAreBoundedAndIsolated() {
        var clock = 0L
        val cache = RecentChatCache { clock }
        val messages = listOf(ChatMessageUi("a", "assistant", "Hello"))
        repeat(7) { cache.put("one", it.toString(), null, messages) }
        assertNull(cache.get("one", "0"))
        assertNull(cache.get("two", "1"))
        assertEquals(messages, cache.get("one", "1")?.messages)
        cache.invalidate("1")
        assertNull(cache.get("one", "1"))
        cache.put("one", "2", null, listOf(messages.first().copy(isStreaming = true)))
        assertNull(cache.get("one", "2"))
        clock = 300001
        assertNull(cache.get("one", "3"))
        cache.put("one", "4", null, messages)
        cache.clear()
        assertNull(cache.get("one", "4"))
    }
}
