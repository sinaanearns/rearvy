package com.rearvy.android.data.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive

@Serializable
data class DashboardData(
    val userName: String? = null,
    val userEmail: String? = null,
    val recentChats: List<ChatSummary> = emptyList(),
    val projects: List<ProjectSummary> = emptyList()
)

@Serializable
data class ChatSummary(
    val id: String,
    val user_id: String? = null,
    val is_owner: Boolean? = null,
    val project_id: String? = null,
    val title: String? = null,
    val updated_at: String? = null,
    val is_pinned: Boolean = false,
    val is_group: Boolean = false
)

@Serializable
data class ProjectSummary(
    val id: String,
    val name: String = "Untitled Project",
    val description: String? = null
)

@Serializable
data class ChatsListResponse(
    val chats: List<ChatSummary>
)

@Serializable
data class ProjectsListResponse(
    val projects: List<ProjectSummary>,
    @SerialName("_fallback") val fallback: Boolean = false
)

@Serializable
data class ChatDetailResponse(
    val chat: ChatSummary? = null,
    val messages: List<StoredMessageDto> = emptyList()
)

@Serializable
data class StoredMessageDto(
    val id: String = "",
    val role: String = "assistant",
    val content: JsonElement? = null,
    val parts: List<JsonElement>? = null,
    val tool_invocations: List<JsonElement>? = null,
    val metadata: JsonElement? = null,
    val created_at: JsonElement? = null
)

data class ChatMessageUi(
    val id: String,
    val role: String,
    val text: String,
    val tools: List<ToolCallUi> = emptyList(),
    val isStreaming: Boolean = false,
    val createdAt: java.time.Instant? = null,
    val gifDataUrl: String? = null,
    val savedId: String = id,
    val replyQuote: ChatReplyQuote? = null,
    val paceMariaReply: Boolean = false,
    val giphyGifId: String? = null,
    val reactionGif: MariaReactionGif? = null,
    val voiceNote: Boolean = false,
    val userReaction: String? = null,
    val assistantReaction: String? = null,
    val localVideo: java.io.File? = null,
    val staffingReviewSaved: Boolean = false
)

data class ToolCallUi(
    val toolCallId: String,
    val toolName: String,
    val inputSummary: String = "",
    val outputSummary: String? = null,
    val isPendingApproval: Boolean = false,
    val question: String? = null,
    val options: List<String> = emptyList(),
    val status: String = "running",
    val content: ChatToolContent? = null
)

@Serializable
data class DailyAiUsage(
    val enabled: Boolean = true,
    val remaining: Long? = null,
    val limit: Long? = null,
    val used: Long? = null,
    val percentRemaining: Double? = null,
    val resetAt: JsonPrimitive? = null,
    val exhausted: Boolean = false,
    val plan: String? = null,
    val note: String? = null,
    val status: String? = null,
    val unit: String? = null,
    val measuredAt: Long? = null
) {
    val remainingFraction: Float?
        get() = when {
            !enabled || status == "unmetered" -> null
            exhausted -> 0f
            remaining != null && limit != null && limit > 0 ->
                (remaining.toDouble() / limit).coerceIn(0.0, 1.0).toFloat()
            percentRemaining != null && percentRemaining.isFinite() ->
                (percentRemaining / 100).coerceIn(0.0, 1.0).toFloat()
            else -> null
        }
}

@Serializable
data class BillingEntitlement(
    val plan: String = "free",
    val isPro: Boolean = false,
    val status: String? = null
)

@Serializable
data class AssistantAlertsResponse(
    val alerts: List<AssistantAlert> = emptyList()
)

@Serializable
data class AssistantAlert(
    val id: String,
    val title: String = "",
    val summary: String = "",
    val severity: String = "info",
    val source: String? = null,
    val chat_id: String? = null,
    val is_read: Boolean = false,
    val created_at: String? = null
)

@Serializable
data class ActivityResponse(
    val activity: List<AiActivityItem> = emptyList()
)

@Serializable
data class AiActivityItem(
    val id: String,
    val kind: String = "task",
    val title: String = "",
    val detail: String? = null,
    val status: String = "done",
    val source: String = "maria",
    val created_at: String? = null
)

@Serializable
data class TranscriptionResponse(
    val text: String = "",
    val provider: String? = null
)

@Serializable
data class ScreenAnswerResponse(
    val text: String = ""
)

@Serializable
data class VoiceAgentTokenResponse(
    val token: String = ""
)

// --- Autonomous Workers ("Slaves"), Missions, Runs & Cloud Computer ---

@Serializable
data class CoworkersResponse(
    val coworkers: List<Coworker> = emptyList(),
    val limit: Int = 20,
    val abilities: List<AbilityTemplate> = emptyList()
)

@Serializable
data class Coworker(
    val id: String,
    val name: String = "Worker",
    val role: String? = null,
    val instructions: String? = null,
    val status: String = "idle",
    val abilities: List<String> = emptyList(),
    val model: String? = null,
    val updated_at: String? = null
)

@Serializable
data class AbilityTemplate(
    val id: String,
    val name: String = "",
    val description: String = "",
    val category: String = "",
    val availability: String = "ready"
)

@Serializable
data class WorkMissionsResponse(
    val paused: Boolean = false,
    val missions: List<WorkMission> = emptyList(),
    val actionRequests: List<MissionActionRequest> = emptyList()
)

@Serializable
data class WorkMission(
    val id: String,
    val title: String = "",
    val goal: String = "",
    val status: String = "active",
    val version: Int = 1,
    val schedule_mode: String? = null,
    val coworker_id: String? = null,
    val updated_at: String? = null
)

@Serializable
data class MissionKillSwitchesResponse(
    val killSwitches: List<MissionKillSwitch> = emptyList()
)

@Serializable
data class MissionKillSwitch(
    val id: String = "",
    val scope: String = "",
    val target_id: String? = null,
    val active: Boolean = false,
    val reason: String = ""
)

@Serializable
data class MissionActionRequest(
    val id: String,
    val mission_id: String? = null,
    val title: String = "Approval needed",
    val summary: String = "",
    val tool_name: String? = null,
    val status: String = "pending",
    val created_at: String? = null
)

@Serializable
data class WorkRunsResponse(
    val runs: List<WorkRun> = emptyList()
)

@Serializable
data class WorkRun(
    val id: String,
    val source: String = "",
    val status: String = "queued",
    val task: String? = null,
    val summary: String? = null,
    val created_at: String = "",
    val finished_at: String? = null
)

@Serializable
data class WorkTasksResponse(
    val tasks: List<WorkTask> = emptyList()
)

@Serializable
data class WorkTask(
    val id: String,
    val title: String = "",
    val status: String = "pending",
    val detail: String? = null,
    val created_at: String? = null
)

@Serializable
data class CloudComputerSessionsResponse(
    val sessions: List<CloudComputerSession> = emptyList()
)

@Serializable
data class CloudComputerSession(
    val id: String,
    val status: String = "idle",
    val task: String? = null,
    val provider: String? = null,
    val liveUrl: String? = null,
    val created_at: String? = null
)

@Serializable
data class PairingStatusResponse(
    val pairingAvailable: Boolean = true,
    val cloudAvailable: Boolean = true,
    val localRuntime: Boolean = false,
    val devices: List<PairedDevice> = emptyList()
)

@Serializable
data class PairedDevice(
    val id: String = "",
    val label: String = "Desktop",
    val status: String = "offline",
    val platform: String? = null,
    val last_seen_at: String? = null
)

// --- Automations, Apps, Knowledge, Meetings, Trading, Insights, Clips, Developer ---

@Serializable
data class AutomationsDashboardResponse(
    val automations: List<AutomationItem> = emptyList(),
    val flows: List<AutomationItem> = emptyList()
)

@Serializable
data class AutomationItem(
    val result: String? = null,
    val id: String,
    val name: String = "Automation",
    val description: String? = null,
    val instruction: String? = null,
    val status: String = "active",
    val schedule: String? = null,
    val updated_at: String? = null
)

@Serializable
data class ConnectedIntegrationsResponse(
    val integrations: List<ConnectedIntegration> = emptyList(),
    val websites: List<ConnectedWebsite> = emptyList()
)

@Serializable
data class ConnectedIntegration(
    val id: String,
    val provider: String? = null,
    val accountName: String? = null,
    val status: String = "connected",
    val lastSyncedAt: String? = null
)

@Serializable
data class ConnectedWebsite(
    val id: String,
    val name: String? = null,
    val domain: String? = null,
    val isActive: Boolean = true
)

@Serializable
data class WebApiSitesResponse(
    val sites: List<WebApiSite> = emptyList()
)

@Serializable
data class WebApiSite(
    val site: String = "",
    val name: String = "",
    val baseUrl: String? = null,
    val learned: Boolean = false,
    val operations: Int? = null,
    val signedIn: Boolean = false
)

@Serializable
data class KnowledgeDocument(
    val id: String = "",
    val title: String = "Untitled",
    val sourceType: String? = null,
    val created_at: String? = null
)

@Serializable
data class KnowledgeSearchMatch(
    val id: String = "",
    val title: String? = null,
    val content: String = "",
    val score: Double? = null
)

@Serializable
data class MeetingCopilotResponse(
    val cards: List<MeetingCopilotCard> = emptyList()
)

@Serializable
data class MeetingCopilotCard(
    val id: String = "",
    val title: String = "",
    val body: String = "",
    val kind: String = "insight"
)

@Serializable
data class MeetingSummaryResponse(
    val summary: MeetingSummaryData? = null
)

@Serializable
data class MeetingSummaryData(
    val overview: String = "",
    val keyPoints: List<String> = emptyList(),
    val decisions: List<String> = emptyList(),
    val actionItems: List<String> = emptyList()
)

@Serializable
data class InsightsOverview(
    val profile: InsightsProfile? = null,
    val connected: List<ConnectedProviderStatus> = emptyList(),
    val ownDomain: String? = null,
    val competitorsAvailable: Boolean = false,
    val summary: String? = null,
    val revenueDisplay: String? = null,
    val ordersCount: Int? = null
)

@Serializable
data class InsightsProfile(
    val name: String = "",
    val type: String = ""
)

@Serializable
data class ConnectedProviderStatus(
    val provider: String = "",
    val status: String = ""
)

@Serializable
data class TradingMonitorsResponse(
    val monitors: List<TradingMonitor> = emptyList()
)

@Serializable
data class TradingMonitor(
    val id: String = "",
    val symbol: String = "",
    val timeframe: String = "H1",
    val action: String = "Buy",
    val entry: Double = 0.0,
    val stopLoss: Double = 0.0,
    val takeProfit: Double = 0.0,
    val confidence: Double = 0.0,
    val reason: String = "",
    val isActive: Boolean = true
)

@Serializable
data class LibraryMediaResponse(
    val items: List<LibraryMediaItem> = emptyList()
)

@Serializable
data class LibraryMediaItem(
    val id: String = "",
    val title: String? = null,
    val url: String? = null,
    val mimeType: String? = null,
    val createdAt: String? = null
)

@Serializable
data class ClipJobsResponse(
    val jobs: List<ClipJob> = emptyList()
)

@Serializable
data class ClipJob(
    val id: String = "",
    val title: String? = null,
    val status: String = "queued",
    val sourceUrl: String? = null,
    val createdAt: String? = null
)

@Serializable
data class DeveloperKeysResponse(
    val keys: List<DeveloperKey> = emptyList()
)

@Serializable
data class DeveloperKey(
    val id: String = "",
    val label: String = "",
    val prefix: String? = null,
    val createdAt: String? = null
)

@Serializable
data class DeveloperCreditsResponse(
    val credit_balance: CreditBalance? = null
)

@Serializable
data class CreditBalance(
    val available_display: String = "$0.00",
    val status: String = "healthy"
)

@Serializable
data class UserProfileDto(
    val id: String = "",
    val email: String = "",
    val full_name: String = "",
    val username: String = "",
    val plan: String = "free",
    val business_name: String? = null,
    val business_type: String? = null
)

data class ChatModelOption(
    val id: String,
    val label: String,
    val description: String
)

@Serializable
data class ClaudeConnection(
    val available: Boolean,
    val linked: Boolean = false,
    val canManage: Boolean = false
)

// --- Maria Notch & Live Activity Island Models ---

@Serializable
data class IslandSnapshotResponse(
    val userId: String? = null,
    val generatedAt: JsonElement? = null,
    val activities: List<IslandActivityDto> = emptyList()
)

@Serializable
data class IslandActivityDto(
    val id: String = "",
    val kind: String = "suggestion",
    val source: String = "alert",
    val status: String = "active",
    val title: String = "",
    val detail: String? = null,
    val dueAt: Long? = null,
    val updatedAt: Long? = null,
    val staleAfterMs: Long? = null,
    val urgent: Boolean = false,
    val clock: IslandClockDto? = null,
    val progress: IslandProgressDto? = null,
    val actions: List<IslandActionDto> = emptyList(),
    val steps: List<IslandStepDto> = emptyList(),
    val evidence: List<IslandEvidenceDto> = emptyList(),
    val suggestion: IslandSuggestionDto? = null
)

@Serializable
data class IslandClockDto(
    val elapsedMs: Long = 0,
    val asOf: Long = 0,
    val running: Boolean = false
)

@Serializable
data class IslandProgressDto(
    val kind: String = "",
    val current: Int? = null,
    val total: Int? = null,
    val percent: Int? = null
)

@Serializable
data class IslandActionDto(
    val id: String = "",
    val label: String = "",
    val primary: Boolean = false
)

@Serializable
data class IslandStepDto(
    val label: String = "",
    val state: String = "pending"
)

@Serializable
data class IslandEvidenceDto(
    val id: String = "",
    val kind: String = "record",
    val label: String = "",
    val href: String? = null,
    val source: String = ""
)

@Serializable
data class IslandSuggestionDto(
    val key: String = "",
    val fingerprint: String = "",
    val why: String = "",
    val nextStep: String = "",
    val observed: List<String> = emptyList(),
    val hypotheses: List<String> = emptyList(),
    val checked: List<String> = emptyList()
)

@Serializable
data class IslandActionResultResponse(
    val ok: Boolean = false,
    val href: String? = null,
    val taskId: String? = null,
    val error: String? = null
)

// --- Maria (Rearvy) Live Call Presence ---

@Serializable
data class CallAttendeeDto(
    val name: String = "",
    val email: String? = null,
    val initials: String = "?"
)

@Serializable
data class CallTurnDto(
    val order: Int = 0,
    val speaker: String = "",
    val text: String = "",
    val startMs: Long = 0L
)

@Serializable
data class CallBackgroundActionDto(
    val id: String = "",
    val instruction: String = "",
    val answer: String = "",
    val createdAt: String = "",
    val audience: String = "owner_private",
    val promotedToCall: Boolean = false
)

@Serializable
data class CallSpokenUtteranceDto(
    val id: String = "",
    val text: String = "",
    val trigger: String = "manual",
    val deliveredVia: String = "queued",
    val createdAt: String = ""
)

@Serializable
data class CallBotCapabilitiesDto(
    val configured: Boolean = false,
    val activeProvider: String = "background_only",
    val availableProviders: List<String> = emptyList(),
    val ttsConfigured: Boolean = false
)

@Serializable
data class MeetingCallSessionDto(
    val id: String = "",
    val calendarEventId: String? = null,
    val meetingUrl: String? = null,
    val platform: String = "local",
    val title: String = "Meeting",
    val attendees: List<CallAttendeeDto> = emptyList(),
    val botDisplayName: String = "Maria (Rearvy)",
    val presenceMode: String = "both",
    val voiceMode: String = "muted_until_asked",
    val status: String = "background_active",
    val provider: String = "background_only",
    val providerBotId: String? = null,
    val startedAt: String = "",
    val updatedAt: String = "",
    val endedAt: String? = null,
    val publicTurns: List<CallTurnDto> = emptyList(),
    val privateCopilotCards: List<MeetingCopilotCard> = emptyList(),
    val backgroundActions: List<CallBackgroundActionDto> = emptyList(),
    val spokenHistory: List<CallSpokenUtteranceDto> = emptyList(),
    val summary: MeetingSummaryData? = null,
    val lastError: String? = null
) {
    fun isLive(): Boolean = status in setOf(
        "scheduled",
        "joining",
        "in_waiting_room",
        "in_call",
        "speaking",
        "background_active"
    )
}

@Serializable
data class UpcomingMeetingDto(
    val calendarEventId: String = "",
    val title: String = "Meeting",
    val startTime: String = "",
    val endTime: String = "",
    val meetingUrl: String = "",
    val platform: String = "google_meet",
    val attendees: List<CallAttendeeDto> = emptyList(),
    val activeSessionId: String? = null,
    val activePresenceMode: String? = null,
    val activeStatus: String? = null
)

@Serializable
data class UpcomingMeetingsResponse(
    val upcoming: List<UpcomingMeetingDto> = emptyList(),
    val activeSessions: List<MeetingCallSessionDto> = emptyList(),
    val recentSessions: List<MeetingCallSessionDto> = emptyList(),
    val capabilities: CallBotCapabilitiesDto? = null,
    val calendarConnected: Boolean = false
)

@Serializable
data class CallSessionResponse(
    val session: MeetingCallSessionDto? = null,
    val notice: String? = null,
    val capabilities: CallBotCapabilitiesDto? = null
)

object RearvyModelsCatalog {
    const val LINKED_CLAUDE = "claude-linked"

    fun savedModel(id: String?): String = models.firstOrNull { it.id == id }?.id ?: "auto"

    val models = listOf(
        ChatModelOption("auto", "Rearvy Auto", "Frugal intelligent routing")
    )
}

