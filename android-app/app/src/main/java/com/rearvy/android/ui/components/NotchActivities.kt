package com.rearvy.android.ui.components

import com.google.android.play.core.install.model.InstallStatus
import com.rearvy.android.data.model.IslandActivityDto
import com.rearvy.android.data.model.MissionActionRequest
import com.rearvy.android.service.NotchDictation
import com.rearvy.android.service.NotchMedia
import com.rearvy.android.service.NotchPlayUpdate
import com.rearvy.android.viewmodel.MariaUiState
import java.util.Locale

internal enum class NotchActivityKind { VOICE, REPLY, DICTATION, MEDIA, APPROVAL, CLOUD, WORK, ALERT, UPDATE }

internal data class NotchActivity(
    val id: String,
    val title: String,
    val subtitle: String?,
    val kind: NotchActivityKind,
    val priority: Int,
    val cloud: IslandActivityDto? = null,
    val approval: MissionActionRequest? = null
)

internal fun notchActivities(
    state: MariaUiState,
    media: NotchMedia?,
    dictation: NotchDictation.Activity?,
    update: NotchPlayUpdate.Activity?,
    replyId: String?,
    now: Long,
    elapsedNow: Long
): List<NotchActivity> = buildList {
    val voiceTitle = when {
        state.isVoiceConnecting -> "Connecting…"
        state.isListening -> "Listening…"
        state.isSpeaking -> "Maria is speaking"
        state.isThinking -> "Maria is thinking"
        state.isVoiceSessionActive -> "Maria is ready"
        else -> null
    }
    if (voiceTitle != null) {
        add(NotchActivity("voice", voiceTitle, state.lastTranscript.takeIf { it.isNotBlank() }, NotchActivityKind.VOICE, 30))
    } else if (replyId != null && state.turns.lastOrNull()?.id == replyId) {
        add(NotchActivity("reply", "Maria replied", state.currentReply, NotchActivityKind.REPLY, 35))
    }
    if (dictation != null) {
        val title = if (dictation.isTranscribing) "Transcribing" else "Dictation · ${notchElapsed((elapsedNow - dictation.startedAt) / 1000)}"
        add(NotchActivity("dictation", title, null, NotchActivityKind.DICTATION, 40))
    }
    state.pendingApprovals.filter { !it.mission_id.isNullOrBlank() }.forEach {
        add(NotchActivity("approval:${it.id}", it.title, "Approval needed", NotchActivityKind.APPROVAL, 10, approval = it))
    }
    val currentCloud = state.islandActivities.filter { activity ->
        activity.id.isNotBlank() && activity.title.isNotBlank() &&
            (activity.staleAfterMs == null || activity.updatedAt == null || now - activity.updatedAt <= activity.staleAfterMs) &&
            (activity.dueAt == null || activity.kind != "reminder" || now - activity.dueAt <= 60_000)
    }
    currentCloud.forEach { activity ->
        val priority = when {
            activity.status == "failed" || activity.urgent -> 0
            activity.kind == "approval" -> 10
            activity.kind == "reminder" && activity.dueAt != null && activity.dueAt <= now -> 20
            activity.kind == "meeting-notes" -> 45
            activity.source == "power" -> 65
            activity.kind == "reminder" -> 75
            activity.kind == "suggestion" -> 85
            else -> 50
        }
        val subtitle = when {
            activity.kind == "reminder" && activity.dueAt != null -> {
                val waitMs = activity.dueAt - now
                when {
                    waitMs <= 0 -> "Starting now"
                    waitMs < 60_000 -> "In less than a minute"
                    else -> "In ${(waitMs + 59_999) / 60_000} min"
                }
            }
            activity.status == "failed" -> "Needs attention"
            else -> listOfNotNull(activity.detail, notchReportedProgress(activity, now)).joinToString(" · ")
        }
        add(NotchActivity(activity.id, activity.title, subtitle, NotchActivityKind.CLOUD, priority, cloud = activity))
    }
    // Older servers can provide alerts and runs even when the Island endpoint is unavailable.
    val cloudTitles = currentCloud.mapTo(hashSetOf()) { it.title }
    state.unreadAlerts.takeIf { !state.hasIslandSnapshot }.orEmpty().take(8)
        .filter { it.title.isNotBlank() && it.title !in cloudTitles }.forEach {
        val warning = it.severity.equals("warning", ignoreCase = true)
        add(NotchActivity("alert:${it.id}", it.title, it.summary, NotchActivityKind.ALERT, if (warning) 0 else 85))
    }
    state.activeRuns.filter { it.status == "running" || it.status == "queued" }.forEach {
        val title = it.task.orEmpty().ifBlank { it.source.ifBlank { "Background work" } }
        if (title !in cloudTitles) add(NotchActivity("run:${it.id}", title, it.summary ?: it.status, NotchActivityKind.WORK, 50))
    }
    if (media != null) {
        val subtitle = listOfNotNull(media.artist, if (!media.isPlaying) "Paused" else null)
            .joinToString(" · ").ifBlank { "Now playing" }
        add(NotchActivity("media", media.title, subtitle, NotchActivityKind.MEDIA, 60))
    }
    if (update != null) {
        val title = when (update.status) {
            InstallStatus.DOWNLOADING -> "Downloading Rearvy update"
            InstallStatus.DOWNLOADED -> "Rearvy update ready"
            InstallStatus.INSTALLING -> "Installing Rearvy update"
            InstallStatus.FAILED -> "Rearvy update failed"
            else -> if (update.available) "Rearvy update available" else "Rearvy update queued"
        }
        val priority = if (update.status == InstallStatus.FAILED) 0 else 62
        add(NotchActivity("update", title, update.percent?.let { "$it%" }, NotchActivityKind.UPDATE, priority))
    }
}.distinctBy { it.id }.sortedBy { it.priority }

internal fun selectNotchActivity(activities: List<NotchActivity>, pinnedId: String?): NotchActivity? {
    val first = activities.firstOrNull() ?: return null
    val pinned = activities.firstOrNull { it.id == pinnedId }
    return if (pinned == null || first.priority <= 20 && first.priority < pinned.priority) first else pinned
}

internal fun notchReportedProgress(activity: IslandActivityDto, now: Long): String? {
    val progress = activity.progress
    when (progress?.kind) {
        "percent" -> progress.percent?.takeIf { it in 0..100 }?.let { return "$it%" }
        "steps" -> if (progress.total != null && progress.total > 0 && progress.current != null &&
            progress.current in 0..progress.total) return "${progress.current} of ${progress.total} steps"
    }
    val clock = activity.clock ?: return null
    if (clock.elapsedMs < 0 || clock.asOf !in 1..now) return null
    val extra = if (clock.running) now - clock.asOf else 0L
    return notchElapsed(clock.elapsedMs / 1000 + extra / 1000)
}

private fun notchElapsed(seconds: Long): String {
    val elapsed = seconds.coerceAtLeast(0)
    return String.format(Locale.ROOT, "%d:%02d", elapsed / 60, elapsed % 60)
}
