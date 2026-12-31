package com.rearvy.android.viewmodel

import android.content.Context
import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import com.rearvy.android.AppContainer
import com.rearvy.android.data.model.AiActivityItem
import com.rearvy.android.data.model.AssistantAlert
import com.rearvy.android.data.model.Coworker
import com.rearvy.android.data.model.DailyAiUsage
import com.rearvy.android.data.model.IslandActivityDto
import com.rearvy.android.data.model.MeetingCopilotCard
import com.rearvy.android.data.model.MissionActionRequest
import com.rearvy.android.data.model.WorkMission
import com.rearvy.android.data.model.WorkRun
import com.rearvy.android.service.NotchStage
import com.rearvy.android.service.NotchToast
import kotlinx.coroutines.flow.StateFlow
import java.util.UUID

enum class MariaTimelineKind {
    APPROVAL, ISLAND_ACTIVITY, HISTORY, MISSION, RUN, MEETING
}

data class MariaTimelineEntry(
    val id: String,
    val sourceId: String,
    val kind: MariaTimelineKind,
    val title: String,
    val detail: String?,
    val status: String
)

data class MariaTurn(
    val id: String = UUID.randomUUID().toString(),
    val role: String,
    val text: String
)

internal const val MARIA_WELCOME_MESSAGE = "Hey! Tap the orb anytime to talk, share a screenshot, or check what I've been handling."

data class MariaUiState(
    val isVoiceSessionActive: Boolean = false,
    val isVoiceConnecting: Boolean = false,
    val isListening: Boolean = false,
    val micAmplitude: Float = 0f,
    val isThinking: Boolean = false,
    val isSpeaking: Boolean = false,
    val ttsEnabled: Boolean = true,
    val isOffline: Boolean = false,
    val isSignedIn: Boolean = false,
    val notchStage: NotchStage = NotchStage.COLLAPSED,
    val notchToast: NotchToast? = null,
    val lastTranscript: String = "",
    val currentReply: String = MARIA_WELCOME_MESSAGE,
    val turns: List<MariaTurn> = emptyList(),
    val selectedScreenUri: Uri? = null,
    val screenQuestion: String = "What is on this screen and what should I do next?",
    val screenMode: String = "answer",
    val screenAnswer: String? = null,
    val isAnalyzingScreen: Boolean = false,
    val activityItems: List<AiActivityItem> = emptyList(),
    val activityQuery: String = "",
    val isLoadingActivity: Boolean = false,
    val dailyUsage: DailyAiUsage? = null,
    val islandActivities: List<IslandActivityDto> = emptyList(),
    val hasIslandSnapshot: Boolean = false,
    val pendingApprovals: List<MissionActionRequest> = emptyList(),
    val activeMissions: List<WorkMission> = emptyList(),
    val activeRuns: List<WorkRun> = emptyList(),
    val pausedMissionIds: Set<String> = emptySet(),
    val unreadAlerts: List<AssistantAlert> = emptyList(),
    val coworkers: List<Coworker> = emptyList(),
    val isMeetingRecording: Boolean = false,
    val isSavingMeetingNote: Boolean = false,
    val meetingNotice: String? = null,
    val meetingElapsedSec: Int = 0,
    val meetingCards: List<MeetingCopilotCard> = emptyList(),
    val batteryPercent: Int? = null,
    val isCharging: Boolean = true,
    val errorMessage: String? = null
) {
    /** Total live items across Island, pending approvals, and active background runs. */
    val totalLiveCount: Int
        get() = islandActivities.size + pendingApprovals.size + activeRuns.count {
            it.status.equals("running", true) || it.status.equals("queued", true)
        }

    val workTimeline: List<MariaTimelineEntry>
        get() = buildList {
            pendingApprovals.forEach {
                add(MariaTimelineEntry("approval:${it.id}", it.id, MariaTimelineKind.APPROVAL, it.title, it.summary, "Needs approval"))
            }
            islandActivities.forEach {
                add(MariaTimelineEntry("island:${it.id}", it.id, MariaTimelineKind.ISLAND_ACTIVITY, it.title, it.detail, it.status))
            }
            activityItems.forEach {
                add(MariaTimelineEntry("history:${it.id}", it.id, MariaTimelineKind.HISTORY, it.title.ifBlank { it.kind }, it.detail, it.status))
            }
            activeMissions.forEach {
                add(MariaTimelineEntry("mission:${it.id}", it.id, MariaTimelineKind.MISSION, it.title.ifBlank { "Mission" }, it.goal, if (it.id in pausedMissionIds) "Paused" else it.status))
            }
            activeRuns.forEach {
                add(MariaTimelineEntry("run:${it.id}", it.id, MariaTimelineKind.RUN, it.task?.ifBlank { it.source } ?: it.source.ifBlank { "Worker run" }, it.summary, it.status))
            }
            meetingCards.forEach {
                add(MariaTimelineEntry("meeting:${it.id}", it.id, MariaTimelineKind.MEETING, it.title.ifBlank { "Meeting Copilot" }, it.body, it.kind))
            }
        }
}

class MariaViewModel(
    private val container: AppContainer,
    private val appContext: Context
) : ViewModel() {

    private val engine = container.mariaEngine

    val uiState: StateFlow<MariaUiState> = engine.uiState

    fun startListening(onTurnFinished: (() -> Unit)? = null) =
        engine.startListening(onTurnFinished)

    fun cancelListening() = engine.cancelListening()

    fun sendTextToMaria(prompt: String, onTurnFinished: (() -> Unit)? = null) =
        engine.sendTextToMaria(prompt, onTurnFinished = onTurnFinished)

    fun askVision(question: String) = engine.sendTextToMaria(question, includeVision = true)

    fun setScreenUri(uri: Uri?) = engine.setScreenUri(uri)

    fun setScreenQuestion(q: String) = engine.setScreenQuestion(q)

    fun setScreenMode(mode: String) = engine.setScreenMode(mode)

    fun analyzeScreen(context: Context) = engine.analyzeScreen(context)

    fun setTtsEnabled(enabled: Boolean) = engine.setTtsEnabled(enabled)


    fun loadActivity(query: String = uiState.value.activityQuery) = engine.loadActivity(query)

    fun deleteActivity(id: String) = engine.deleteActivity(id)

    fun refreshBackgroundState() = engine.refreshBackgroundState()

    fun handleIslandAction(activity: IslandActivityDto, actionId: String) =
        engine.handleIslandAction(activity, actionId)

    fun runMissionCycle(mission: WorkMission) = engine.runMissionCycle(mission)

    fun setMissionPaused(mission: WorkMission, paused: Boolean) =
        engine.setMissionPaused(mission, paused)

    fun reviewApproval(req: MissionActionRequest, approve: Boolean) =
        engine.reviewApproval(req, approve)

    fun dispatchWorkerTask(goal: String, coworkerId: String? = null) =
        engine.dispatchWorkerTask(goal, coworkerId)

    fun startMeetingRecording() = engine.startMeetingRecording()

    fun stopMeetingRecordingAndAnalyze() = engine.stopMeetingRecordingAndAnalyze()

    fun clearError() = engine.clearError()

    class Factory(
        private val container: AppContainer,
        private val appContext: Context
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return MariaViewModel(container, appContext.applicationContext) as T
        }
    }
}
