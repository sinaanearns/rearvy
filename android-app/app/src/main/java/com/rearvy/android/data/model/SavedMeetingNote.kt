package com.rearvy.android.data.model

import kotlinx.serialization.Serializable
import java.time.Instant

data class MeetingNotesOwner(val userId: String, val baseUrl: String)

@Serializable
data class MeetingTurn(val speaker: String, val text: String)

@Serializable
data class SavedMeetingNote(
    val id: String,
    val title: String,
    val createdAt: Long,
    val turns: List<MeetingTurn>,
    val summary: MeetingSummaryData? = null
)

internal fun MeetingCallSessionDto.asSavedCallNote(): SavedMeetingNote? {
    if (id.isBlank() || isLive()) return null
    val turns = publicTurns.filter { it.text.isNotBlank() }.sortedBy { it.order }
        .map { MeetingTurn(it.speaker.ifBlank { "Participant" }, it.text) }
    if (turns.isEmpty() && summary == null) return null
    val date = runCatching { Instant.parse(startedAt).toEpochMilli() }.getOrDefault(0L)
    return SavedMeetingNote("call:$id", title.ifBlank { "Meeting" }, date, turns, summary)
}
