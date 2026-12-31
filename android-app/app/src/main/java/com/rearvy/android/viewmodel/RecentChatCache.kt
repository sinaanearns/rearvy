package com.rearvy.android.viewmodel

import com.rearvy.android.data.model.ChatMessageUi
import com.rearvy.android.data.model.ChatSummary

/** In-memory only, owned by the signed-in chat ViewModel. */
internal class RecentChatCache(private val now: () -> Long = android.os.SystemClock::elapsedRealtime) {
    data class Entry(val summary: ChatSummary?, val messages: List<ChatMessageUi>, val at: Long)
    private val items = object : LinkedHashMap<Pair<String, String>, Entry>(8, .75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Pair<String, String>, Entry>?) = size > 6
    }
    fun put(scope: String, id: String, summary: ChatSummary?, messages: List<ChatMessageUi>) {
        val key = scope to id
        items.remove(key)
        if (messages.size > 200 || messages.any { it.isStreaming || it.tools.isNotEmpty() || it.gifDataUrl != null || it.localVideo != null }) return
        if (messages.sumOf { it.text.length } <= 100_000) items[key] = Entry(summary, messages, now())
    }
    fun get(scope: String, id: String) = items[scope to id]?.takeIf { now() - it.at in 0..300_000L }
    fun invalidate(id: String) { items.keys.removeAll { it.second == id } }
    fun clear() = items.clear()
}
