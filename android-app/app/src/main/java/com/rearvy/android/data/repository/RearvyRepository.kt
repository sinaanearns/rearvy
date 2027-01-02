package com.rearvy.android.data.repository

import com.rearvy.android.service.PhoneDecision

import com.rearvy.android.data.model.ActivityResponse
import com.rearvy.android.data.model.AiActivityItem
import com.rearvy.android.data.model.AssistantAlert
import com.rearvy.android.data.model.AssistantAlertsResponse
import com.rearvy.android.data.model.AutomationsDashboardResponse
import com.rearvy.android.data.model.BillingEntitlement
import com.rearvy.android.data.model.ChatDetailResponse
import com.rearvy.android.data.model.ChatMessageUi
import com.rearvy.android.data.model.ChatReplyQuote
import com.rearvy.android.data.model.MarketCandlesResponse
import com.rearvy.android.data.model.decodeChatToolContent
import com.rearvy.android.data.model.ChatSummary
import com.rearvy.android.data.model.ChatsListResponse
import com.rearvy.android.data.model.ClaudeConnection
import com.rearvy.android.data.model.ClipJob
import com.rearvy.android.data.model.ClipJobsResponse
import com.rearvy.android.data.model.CloudComputerSession
import com.rearvy.android.data.model.CloudComputerSessionsResponse
import com.rearvy.android.data.model.ConnectedIntegrationsResponse
import com.rearvy.android.data.model.Coworker
import com.rearvy.android.data.model.CoworkersResponse
import com.rearvy.android.data.model.DailyAiUsage
import com.rearvy.android.data.model.DashboardData
import com.rearvy.android.data.model.DeveloperCreditsResponse
import com.rearvy.android.data.model.DeveloperKeysResponse
import com.rearvy.android.data.model.InsightsOverview
import com.rearvy.android.data.model.ConnectedProviderStatus
import com.rearvy.android.data.model.KnowledgeDocument
import com.rearvy.android.data.model.KnowledgeSearchMatch
import com.rearvy.android.data.model.LibraryMediaItem
import com.rearvy.android.data.model.LibraryMediaResponse
import com.rearvy.android.data.model.CallAttendeeDto
import com.rearvy.android.data.model.CallSessionResponse
import com.rearvy.android.data.model.MissionKillSwitchesResponse
import com.rearvy.android.data.model.MeetingCopilotCard
import com.rearvy.android.data.model.MeetingCopilotResponse
import com.rearvy.android.data.model.MeetingSummaryData
import com.rearvy.android.data.model.MeetingSummaryResponse
import com.rearvy.android.data.model.UpcomingMeetingsResponse
import com.rearvy.android.data.model.PairingStatusResponse
import com.rearvy.android.data.model.ProjectSummary
import com.rearvy.android.data.model.ProjectsListResponse
import com.rearvy.android.data.model.ScreenAnswerResponse
import com.rearvy.android.data.model.StoredMessageDto
import com.rearvy.android.data.model.ToolCallUi
import com.rearvy.android.data.model.TradingMonitor
import com.rearvy.android.data.model.TradingMonitorsResponse
import com.rearvy.android.data.model.TranscriptionResponse
import com.rearvy.android.data.model.UserProfileDto
import com.rearvy.android.data.model.VoiceAgentTokenResponse
import com.rearvy.android.data.model.WebApiSite
import com.rearvy.android.data.model.WebApiSitesResponse
import com.rearvy.android.data.model.WorkMission
import com.rearvy.android.data.model.WorkMissionsResponse
import com.rearvy.android.data.model.WorkRun
import com.rearvy.android.data.model.WorkRunsResponse
import com.rearvy.android.data.model.WorkTask
import com.rearvy.android.data.model.WorkTasksResponse
import com.rearvy.android.data.network.ChatStreamEvent
import com.rearvy.android.data.network.RearvyApiClient
import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.net.URLEncoder

// The Worker persists unsuccessful runs too, so HTTP success alone is insufficient.
internal fun JsonElement.checkedWorkAction(): String {
    val result = this as? JsonObject
    val action = (result?.get("action") as? JsonPrimitive)?.content
    val status = ((result?.get("run") as? JsonObject)?.get("status") as? JsonPrimitive)?.content
    check(action != "failed" && status != "failed") {
        "Task failed. Open Employees → Runs for details."
    }
    return action ?: status ?: "sent"
}

class RearvyRepository(private val api: RearvyApiClient) {

    // --- Core Dashboard & Account ---

    suspend fun getDashboardData(): Result<DashboardData> = runCatching {
        api.get("/api/dashboard/data")
    }

    suspend fun getDailyAiUsage(): Result<DailyAiUsage> = runCatching {
        api.get("/api/ai/usage")
    }

    suspend fun getBillingEntitlement(): Result<BillingEntitlement> = runCatching {
        api.get("/api/billing/entitlement")
    }

    suspend fun getProfile(): Result<UserProfileDto> = runCatching {
        api.get("/api/dashboard/profile")
    }

    suspend fun updateProfile(fullName: String, businessName: String?, businessType: String?): Result<UserProfileDto> =
        runCatching {
            api.patchJson(
                "/api/dashboard/profile",
                buildJsonObject {
                    put("full_name", fullName)
                    if (!businessName.isNullOrBlank()) put("business_name", businessName)
                    if (!businessType.isNullOrBlank()) put("business_type", businessType)
                }
            )
        }

    suspend fun registerPushToken(token: String, label: String): Result<Unit> = runCatching {
        api.postJson<JsonElement>(
            "/api/notifications/tokens",
            buildJsonObject {
                put("token", token)
                put("platform", "android")
                put("label", label)
            }
        )
        Unit
    }

    // --- Chats & Projects ---

    suspend fun getClaudeConnection(): ClaudeConnection =
        api.get("/api/integrations/claude")

    suspend fun getChats(): Result<List<ChatSummary>> = runCatching {
        api.get<ChatsListResponse>("/api/dashboard/chats").chats
    }

    suspend fun getChatMessages(chatId: String): Result<Pair<ChatSummary?, List<ChatMessageUi>>> =
        runCatching {
            val detail = api.get<ChatDetailResponse>("/api/dashboard/chats/${encode(chatId)}")
            detail.chat to detail.messages.map { it.toUi() }
        }

    suspend fun updateChat(chatId: String, title: String? = null, isPinned: Boolean? = null): Result<Unit> =
        runCatching {
            api.patchJson<JsonElement>(
                "/api/dashboard/chats/${encode(chatId)}",
                buildJsonObject {
                    if (title != null) put("title", title)
                    if (isPinned != null) put("is_pinned", isPinned)
                }
            )
            Unit
        }

    suspend fun deleteChat(chatId: String): Result<Unit> = runCatching {
        api.delete<JsonElement>("/api/dashboard/chats/${encode(chatId)}")
        Unit
    }

    suspend fun reactToMessage(chatId: String, messageId: String, reaction: String?): Result<Unit> = runCatching {
        api.patchJson<JsonElement>(
            "/api/dashboard/chats/${encode(chatId)}",
            buildJsonObject {
                put("action", "react")
                put("messageId", messageId)
                if (reaction != null) put("reaction", reaction)
                else put("reaction", kotlinx.serialization.json.JsonNull)
            }
        )
        Unit
    }

    suspend fun getProjects(): Result<List<ProjectSummary>> = runCatching {
        val response = api.get<ProjectsListResponse>("/api/dashboard/projects")
        check(!response.fallback) { "Projects are temporarily unavailable" }
        response.projects
    }

    suspend fun createProject(name: String, description: String? = null): Result<ProjectSummary> =
        runCatching {
            val res = api.postJson<JsonObject>(
                "/api/dashboard/projects",
                buildJsonObject {
                    put("name", name)
                    if (!description.isNullOrBlank()) put("description", description)
                }
            )
            val projectEl = res["project"] ?: res
            api.json.decodeFromJsonElement(ProjectSummary.serializer(), projectEl)
        }

    fun streamChat(
        chatId: String?,
        projectId: String?,
        history: List<Pair<String, String>>,
        userMessage: String,
        aiModel: String,
        permissionMode: String,
        thinkingMode: Boolean,
        imageBase64DataUrl: String? = null,
        surface: String? = null,
        latestUserMessageId: String? = null,
        giphyGifId: String? = null,
        giphyGifOnly: Boolean = false,
        giphyGifTitle: String? = null,
        mariaFamiliarity: String? = null,
        historyReactions: List<String?> = emptyList(),
        onBackgroundAnswer: (String) -> Unit = {}
    ): Flow<ChatStreamEvent> {
        val payload = api.buildUserMessagesPayload(history, userMessage, imageBase64DataUrl, latestUserMessageId, historyReactions)
        return api.streamChat(
            chatId = chatId,
            projectId = projectId,
            messagesPayload = payload,
            aiModel = aiModel,
            permissionMode = permissionMode,
            thinkingMode = thinkingMode,
            surface = surface,
            giphyGifId = giphyGifId,
            giphyGifOnly = giphyGifOnly,
            giphyGifTitle = giphyGifTitle,
            mariaFamiliarity = mariaFamiliarity,
            onBackgroundAnswer = onBackgroundAnswer
        )
    }

    // --- Alerts, Live Activity Island & Activity (Maria + Assistant) ---

    suspend fun getAlerts(): Result<List<AssistantAlert>> = runCatching {
        api.get<AssistantAlertsResponse>("/api/assistant/alerts").alerts
    }

    suspend fun getIslandSnapshot(): Result<com.rearvy.android.data.model.IslandSnapshotResponse> = runCatching {
        api.get("/api/assistant/island")
    }

    suspend fun runIslandAction(
        activityId: String,
        action: String,
        evidenceId: String? = null
    ): Result<com.rearvy.android.data.model.IslandActionResultResponse> = runCatching {
        api.postJson(
            "/api/assistant/island",
            buildJsonObject {
                put("activityId", activityId)
                put("action", action)
                if (!evidenceId.isNullOrBlank()) put("evidenceId", evidenceId)
            }
        )
    }

    suspend fun markAlertRead(alertId: String): Result<Unit> = runCatching {
        api.patchJson<JsonElement>(
            "/api/assistant/alerts/${encode(alertId)}",
            buildJsonObject { put("is_read", true) }
        )
        Unit
    }

    suspend fun getActivity(query: String = ""): Result<List<AiActivityItem>> = runCatching {
        val q = if (query.isBlank()) "" else "&q=${encode(query)}"
        api.get<ActivityResponse>("/api/activity?limit=60$q").activity
    }

    suspend fun deleteActivity(id: String): Result<Unit> = runCatching {
        api.delete<JsonElement>("/api/activity?id=${encode(id)}")
        Unit
    }

    // --- Maria Voice & Screen Answer ---

    suspend fun transcribeAudio(wavBytes: ByteArray): Result<TranscriptionResponse> = runCatching {
        val raw = api.postMultipartAudio("/api/audio/transcribe", wavBytes)
        api.json.decodeFromString(TranscriptionResponse.serializer(), raw)
    }

    suspend fun getVoiceAgentToken(): Result<String> = runCatching {
        api.postJson<VoiceAgentTokenResponse>("/api/audio/voice-agent-token", buildJsonObject {}).token
    }

    internal suspend fun planPhoneAction(goal: String, state: String, history: String): PhoneDecision =
        api.postJson("/api/phone-plan", buildJsonObject {
            put("goal", goal)
            put("state", state)
            put("history", history)
        })

    suspend fun askAboutScreen(
        question: String,
        imageDataUrl: String,
        width: Int,
        height: Int,
        mode: String = "answer"
    ): Result<String> = runCatching {
        api.postJson<ScreenAnswerResponse>(
            "/api/voice/screen-answer",
            buildJsonObject {
                put("question", question)
                put("image", imageDataUrl)
                put("imageSize", buildJsonObject {
                    put("width", width)
                    put("height", height)
                })
                put("mode", mode)
            }
        ).text
    }

    // --- Knowledge & Memory ---

    suspend fun getKnowledgeDocuments(): Result<List<KnowledgeDocument>> = runCatching {
        api.get("/api/knowledge")
    }

    suspend fun ingestKnowledge(title: String, text: String, projectId: String? = null): Result<Unit> =
        runCatching {
            api.postJson<JsonElement>(
                "/api/knowledge",
                buildJsonObject {
                    put("title", title)
                    put("text", text)
                    if (!projectId.isNullOrBlank()) put("projectId", projectId)
                }
            )
            Unit
        }

    suspend fun searchKnowledge(query: String, projectId: String? = null): Result<List<KnowledgeSearchMatch>> =
        runCatching {
            api.postJson(
                "/api/knowledge/search",
                buildJsonObject {
                    put("query", query)
                    put("limit", 5)
                    if (!projectId.isNullOrBlank()) put("projectId", projectId)
                }
            )
        }

    suspend fun saveMemory(content: String, projectId: String? = null): Result<Unit> = runCatching {
        api.postJson<JsonElement>(
            "/api/memories",
            buildJsonObject {
                put("content", content)
                if (!projectId.isNullOrBlank()) put("projectId", projectId)
            }
        )
        Unit
    }

    // --- Autonomous Workers ("Slaves"), Missions, Runs & Cloud Computer ---

    suspend fun getCoworkers(): Result<CoworkersResponse> = runCatching {
        api.get("/api/work/coworkers")
    }

    suspend fun createCoworker(name: String, role: String, instructions: String, abilities: List<String>): Result<Coworker> =
        runCatching {
            val res = api.postJson<JsonObject>(
                "/api/work/coworkers",
                buildJsonObject {
                    put("name", name)
                    put("role", role)
                    put("instructions", instructions)
                    put("abilities", buildJsonArray { abilities.forEach { add(JsonPrimitive(it)) } })
                }
            )
            val item = res["coworker"] ?: res
            api.json.decodeFromJsonElement(Coworker.serializer(), item)
        }

    suspend fun getMissions(): Result<WorkMissionsResponse> = runCatching {
        api.get("/api/work/missions?view=full")
    }

    suspend fun createMission(title: String, goal: String, coworkerId: String?): Result<Unit> = runCatching {
        postMission(title, goal, coworkerId)
        Unit
    }

    private suspend fun postMission(title: String, goal: String, coworkerId: String?) =
        api.postJson<JsonObject>(
            "/api/work/missions",
            buildJsonObject {
                put("title", title)
                put("goal", goal)
                if (!coworkerId.isNullOrBlank()) put("coworkerId", coworkerId)
            }
        )

    suspend fun startCoworkerWork(coworkerId: String, goal: String): Result<Unit> = runCatching {
        postCoworkerWork(coworkerId, goal)
        Unit
    }

    private suspend fun postCoworkerWork(coworkerId: String, goal: String) =
        api.postJson<JsonObject>(
            "/api/work/coworkers/${encode(coworkerId)}/start",
            buildJsonObject {
                put("goal", goal)
                put("title", goal.take(72))
            }
        )

    internal suspend fun executeWorkerGoal(goal: String, coworkerId: String?, stillCurrent: () -> Boolean): String {
        require(goal.length in 1..4000) { "Use a task between 1 and 4,000 characters." }
        val response = if (!coworkerId.isNullOrBlank()) {
            postCoworkerWork(coworkerId, goal)
        } else {
            val created = postMission(goal.take(72), goal, null)
            val mission = api.json.decodeFromJsonElement(WorkMission.serializer(), created["mission"] ?: created)
            check(stillCurrent()) { "Account changed." }
            postMissionCycle(mission.id, mission.version)
        }
        val run = response["run"]?.let { api.json.decodeFromJsonElement(WorkRun.serializer(), it) }
        return when (run?.status) {
            "completed" -> run.summary?.takeIf { it.isNotBlank() } ?: "Task completed. Check Workers for details."
            "queued", "running" -> "Task ${run.status}. Check Workers for progress."
            "failed" -> "Task failed. Check Workers for details."
            else -> "No execution status returned. Check Workers before retrying."
        }
    }

    internal suspend fun researchForNote(topic: String, stillCurrent: () -> Boolean): String {
        val goal = "Research $topic using current public sources. Cite source links and flag unverified claims."
        require(goal.length <= 4000)
        val created = postMission(goal.take(72), goal, null)
        val mission = api.json.decodeFromJsonElement(WorkMission.serializer(), created["mission"] ?: created)
        check(stillCurrent()) { "Account changed." }
        val response = postMissionCycle(mission.id, mission.version)
        val run = response["run"]?.let { api.json.decodeFromJsonElement(WorkRun.serializer(), it) }
        check(run?.status == "completed" && !run.summary.isNullOrBlank()) {
            "Research did not return a completed result. Check Workers."
        }
        return run!!.summary!!
    }

    suspend fun instructCoworker(coworkerId: String, text: String): Result<String> = runCatching {
        val res = api.postJson<JsonObject>(
            "/api/work/coworkers/${encode(coworkerId)}/instruct",
            buildJsonObject {
                put("text", text)
            }
        )
        res.checkedWorkAction()
    }

    suspend fun reviewMissionAction(
        missionId: String,
        requestId: String,
        action: String
    ): Result<Unit> = runCatching {
        api.patchJson<JsonElement>(
            "/api/work/missions/${encode(missionId)}/actions/${encode(requestId)}",
            buildJsonObject { put("action", action) }
        )
        Unit
    }

    suspend fun runMissionCycle(missionId: String, expectedVersion: Int): Result<Unit> = runCatching {
        postMissionCycle(missionId, expectedVersion).checkedWorkAction()
        Unit
    }

    private suspend fun postMissionCycle(missionId: String, expectedVersion: Int) =
        api.postJson<JsonObject>(
            "/api/work/missions/${encode(missionId)}/run",
            buildJsonObject { put("expectedVersion", expectedVersion) }
        )

    suspend fun getMissionKillSwitches(missionId: String) = runCatching {
        api.get<MissionKillSwitchesResponse>(
            "/api/work/missions/kill-switch?missionId=${encode(missionId)}"
        ).killSwitches
    }

    suspend fun setMissionKillSwitch(missionId: String, active: Boolean): Result<Unit> = runCatching {
        api.postJson<JsonElement>(
            "/api/work/missions/kill-switch",
            buildJsonObject {
                put("scope", "mission")
                put("targetId", missionId)
                put("active", active)
                put("reason", if (active) "Paused from Rearvy Android app" else "Resumed from Rearvy Android app")
            }
        )
        Unit
    }

    suspend fun setUserKillSwitch(active: Boolean, reason: String): Result<Unit> = runCatching {
        api.postJson<JsonElement>(
            "/api/work/missions/kill-switch",
            buildJsonObject {
                put("scope", "user")
                put("active", active)
                put("reason", reason)
            }
        )
        Unit
    }

    suspend fun getWorkRuns(): Result<List<WorkRun>> = runCatching {
        api.get<WorkRunsResponse>("/api/work/runs?limit=25").runs
    }

    suspend fun getWorkTasks(): Result<List<WorkTask>> = runCatching {
        api.get<WorkTasksResponse>("/api/work/tasks").tasks
    }

    suspend fun createWorkTask(title: String, detail: String): Result<Unit> = runCatching {
        api.postJson<JsonElement>(
            "/api/work/tasks",
            buildJsonObject {
                put("title", title)
                put("detail", detail)
            }
        )
        Unit
    }

    suspend fun getCloudComputerSessions(): Result<List<CloudComputerSession>> = runCatching {
        api.get<CloudComputerSessionsResponse>("/api/cloud-computer/sessions").sessions
    }

    suspend fun startCloudComputerSession(task: String): Result<CloudComputerSession> = runCatching {
        val res = api.postJson<JsonObject>(
            "/api/cloud-computer/sessions",
            buildJsonObject {
                put("task", task)
                put("strategy", "goal-seeking")
            }
        )
        val item = res["session"] ?: res
        api.json.decodeFromJsonElement(CloudComputerSession.serializer(), item)
    }

    suspend fun getPairingStatus(): Result<PairingStatusResponse> = runCatching {
        api.get("/api/work/pairing")
    }

    suspend fun createPairingToken(label: String, research: Boolean = false): Result<JsonObject> = runCatching {
        api.postJson(
            "/api/work/pairing",
            buildJsonObject {
                put("action", if (research) "create-research-token" else "create-token")
                put("label", label)
            }
        )
    }

    // --- Automations, Apps & Rearvy Auth ---

    suspend fun getAutomations(): Result<AutomationsDashboardResponse> = runCatching {
        api.get("/api/automations")
    }

    suspend fun runAutomation(id: String): Result<Unit> = runCatching {
        api.postJson<JsonElement>("/api/automations/${encode(id)}/run", buildJsonObject {}).checkedWorkAction()
        Unit
    }

    suspend fun createAutomation(name: String, instruction: String): Result<Unit> = runCatching {
        api.postJson<JsonElement>(
            "/api/automations",
            buildJsonObject {
                put("name", name)
                put("instruction", instruction)
                put("activate", true)
            }
        )
        Unit
    }

    suspend fun getConnectedIntegrations(): Result<ConnectedIntegrationsResponse> = runCatching {
        api.get("/api/integrations/connected")
    }

    suspend fun getWebApiSites(): Result<List<WebApiSite>> = runCatching {
        api.get<WebApiSitesResponse>("/api/web-apis/sites").sites
    }

    suspend fun deleteWebApiSite(site: String): Result<Unit> = runCatching {
        api.delete<JsonElement>("/api/web-apis/sites?site=${encode(site)}")
        Unit
    }

    // --- Meetings, Insights, Trading, Library, Clips, Developer ---

    suspend fun runMeetingCopilot(turns: List<Pair<String, String>>): Result<List<MeetingCopilotCard>> =
        runCatching {
            val turnsJson = buildJsonArray {
                turns.forEachIndexed { idx, (speaker, text) ->
                    add(buildJsonObject {
                        put("order", idx + 1)
                        put("speaker", speaker)
                        put("text", text)
                    })
                }
            }
            api.postJson<MeetingCopilotResponse>(
                "/api/meetings/copilot",
                buildJsonObject { put("turns", turnsJson) }
            ).cards
        }

    suspend fun summarizeMeeting(turns: List<Pair<String, String>>): Result<MeetingSummaryData?> =
        runCatching {
            val turnsJson = buildJsonArray {
                turns.forEachIndexed { idx, (speaker, text) ->
                    add(buildJsonObject {
                        put("order", idx + 1)
                        put("speaker", speaker)
                        put("text", text)
                    })
                }
            }
            api.postJson<MeetingSummaryResponse>(
                "/api/meetings/summary",
                buildJsonObject { put("turns", turnsJson) }
            ).summary
        }

    // --- Maria (Rearvy) Live Call Presence ---

    suspend fun getUpcomingMeetings(): Result<UpcomingMeetingsResponse> = runCatching {
        api.get("/api/meetings/upcoming")
    }

    suspend fun startMariaCall(
        meetingUrl: String?,
        title: String,
        presenceMode: String = "both",
        calendarEventId: String? = null,
        attendees: List<CallAttendeeDto> = emptyList()
    ): Result<CallSessionResponse> = runCatching {
        val body = buildJsonObject {
            if (!meetingUrl.isNullOrBlank()) put("meetingUrl", meetingUrl.trim())
            put("title", title.trim().ifBlank { "Live Call" })
            put("presenceMode", presenceMode)
            put("botDisplayName", "Maria (Rearvy)")
            if (!calendarEventId.isNullOrBlank()) put("calendarEventId", calendarEventId)
            if (attendees.isNotEmpty()) {
                put("attendees", buildJsonArray {
                    attendees.forEach { a ->
                        add(buildJsonObject {
                            put("name", a.name)
                            if (!a.email.isNullOrBlank()) put("email", a.email)
                            put("initials", a.initials)
                        })
                    }
                })
            }
        }
        api.postJson("/api/meetings/call", body)
    }

    suspend fun getMariaCallSession(sessionId: String): Result<CallSessionResponse> = runCatching {
        api.get("/api/meetings/call/${encode(sessionId)}")
    }

    suspend fun updateMariaCallSession(
        sessionId: String,
        presenceMode: String? = null,
        voiceMode: String? = null
    ): Result<CallSessionResponse> = runCatching {
        val body = buildJsonObject {
            if (!presenceMode.isNullOrBlank()) put("presenceMode", presenceMode)
            if (!voiceMode.isNullOrBlank()) put("voiceMode", voiceMode)
        }
        api.patchJson("/api/meetings/call/${encode(sessionId)}", body)
    }

    suspend fun speakInMariaCall(
        sessionId: String,
        prompt: String? = null,
        text: String? = null,
        promoteCardId: String? = null,
        promoteActionId: String? = null,
        deliverVia: String = "audio"
    ): Result<CallSessionResponse> = runCatching {
        val body = buildJsonObject {
            if (!prompt.isNullOrBlank()) put("prompt", prompt.trim())
            if (!text.isNullOrBlank()) put("text", text.trim())
            if (!promoteCardId.isNullOrBlank()) put("promoteCardId", promoteCardId)
            if (!promoteActionId.isNullOrBlank()) put("promoteActionId", promoteActionId)
            put("deliverVia", deliverVia)
        }
        api.postJson("/api/meetings/call/${encode(sessionId)}/speak", body)
    }

    suspend fun runMariaCallBackgroundAction(
        sessionId: String,
        instruction: String
    ): Result<CallSessionResponse> = runCatching {
        val body = buildJsonObject {
            put("action", "ask")
            put("instruction", instruction.trim())
        }
        api.postJson("/api/meetings/call/${encode(sessionId)}/background", body)
    }

    suspend fun ingestMariaCallTurn(
        sessionId: String,
        speaker: String,
        text: String
    ): Result<CallSessionResponse> = runCatching {
        val body = buildJsonObject {
            put("action", "ingest_turn")
            put("speaker", speaker.ifBlank { "Speaker" })
            put("text", text.trim())
        }
        api.postJson("/api/meetings/call/${encode(sessionId)}/background", body)
    }

    suspend fun leaveMariaCall(sessionId: String): Result<CallSessionResponse> = runCatching {
        api.postJson("/api/meetings/call/${encode(sessionId)}/leave", buildJsonObject {})
    }

    suspend fun getInsightsOverview(): Result<InsightsOverview> = runCatching {
        api.get<InsightsOverview>("/api/insights/overview")
    }.recoverCatching { error ->
        if (error !is com.rearvy.android.data.network.RearvyApiException || error.statusCode != 404) throw error
        getConnectedIntegrations().getOrThrow().connectionOverview()
    }

    suspend fun getTradingMonitors(chatId: String? = null): Result<List<TradingMonitor>> = runCatching {
        val q = if (chatId.isNullOrBlank()) "" else "?chatId=${encode(chatId)}"
        api.get<TradingMonitorsResponse>("/api/trading/monitors$q").monitors
    }

    suspend fun getLibraryMedia(): Result<List<LibraryMediaItem>> = runCatching {
        api.get<LibraryMediaResponse>("/api/library/media?limit=60").items
    }

    suspend fun getClipJobs(): Result<List<ClipJob>> = runCatching {
        api.get<ClipJobsResponse>("/api/clips/jobs?limit=30").jobs
    }

    suspend fun getDeveloperKeys(): Result<DeveloperKeysResponse> = runCatching {
        api.get("/api/developer/keys")
    }

    suspend fun createDeveloperKey(label: String): Result<JsonObject> = runCatching {
        api.postJson("/api/developer/keys", buildJsonObject { put("label", label) })
    }

    suspend fun getDeveloperCredits(): Result<DeveloperCreditsResponse> = runCatching {
        api.get("/api/developer/credits")
    }

    suspend fun getMarketCandles(symbol: String, resolution: String): MarketCandlesResponse =
        api.get("/api/trading/market-data?symbol=${encode(symbol)}&resolution=${encode(resolution)}&limit=1000")

    private fun encode(value: String): String = URLEncoder.encode(value, "UTF-8")

    suspend fun loadVoiceNote(chatId: String, messageId: String): ByteArray =
        api.getVoiceNote("/api/chat/voice-notes/${encode(chatId)}/${encode(messageId)}")

    private fun StoredMessageDto.toUi(): ChatMessageUi {
        val textBuilder = StringBuilder()
        val tools = mutableListOf<ToolCallUi>()

        val messageParts = parts?.takeIf { it.isNotEmpty() } ?: (content as? JsonArray).orEmpty()
        messageParts.forEach { part -> extractPart(part, textBuilder, tools) }
        val gif = messageParts.firstNotNullOfOrNull { part ->
            val obj = part as? JsonObject ?: return@firstNotNullOfOrNull null
            (obj["url"] as? JsonPrimitive)?.content?.takeIf {
                (obj["type"] as? JsonPrimitive)?.content == "file" &&
                    (obj["mediaType"] as? JsonPrimitive)?.content == "image/gif" &&
                    it.startsWith("data:image/gif;base64,")
            }
        }
        val messageMetadata = metadata as? JsonObject
        val giphyId = (messageMetadata?.get("giphyGifId") as? JsonPrimitive)?.content
            ?.takeIf(com.rearvy.android.data.model.giphyIdPattern::matches)
        val userReaction = (messageMetadata?.get("userReaction") as? JsonPrimitive)?.content?.takeIf { it.isNotBlank() }
        val assistantReaction = (messageMetadata?.get("assistantReaction") as? JsonPrimitive)?.content?.takeIf { it.isNotBlank() }
        val plainText = (content as? JsonPrimitive)?.takeIf { it.isString }?.content.orEmpty()
        val storedText = if (giphyId != null && messageMetadata["giphyGifOnly"] == JsonPrimitive(true)) "" else
            textBuilder.toString().trim().ifEmpty { if (gif == null) plainText.trim() else "" }
        val (replyQuote, text) = if (role == "user") ChatReplyQuote.split(storedText) else null to storedText

        return ChatMessageUi(
            id = id.ifBlank { java.util.UUID.randomUUID().toString() },
            role = role,
            text = text,
            tools = tools,
            createdAt = (created_at as? JsonPrimitive)?.content?.let {
                runCatching { java.time.Instant.parse(it) }.getOrNull()
            },
            gifDataUrl = gif,
            giphyGifId = giphyId,
            replyQuote = replyQuote,
            voiceNote = role == "assistant" && messageMetadata?.get("voiceNote") == JsonPrimitive(true),
            userReaction = userReaction,
            assistantReaction = assistantReaction
        )
    }

    private fun extractPart(
        element: JsonElement,
        textBuilder: StringBuilder,
        tools: MutableList<ToolCallUi>
    ) {
        val obj = element as? JsonObject ?: return
        val type = (obj["type"] as? JsonPrimitive)?.content.orEmpty()
        when {
            type == "text" -> {
                val text = (obj["text"] as? JsonPrimitive)?.content.orEmpty()
                if (text.isNotEmpty()) {
                    if (textBuilder.isNotEmpty()) textBuilder.append("\n")
                    textBuilder.append(text)
                }
            }
            type == "tool-call" || type == "dynamic-tool" || type.startsWith("tool-") -> {
                val callId = (obj["toolCallId"] as? JsonPrimitive)?.content
                    ?: java.util.UUID.randomUUID().toString()
                val toolName = (obj["toolName"] as? JsonPrimitive)?.content
                    ?: type.removePrefix("tool-")
                val outputEl = obj["output"] ?: obj["result"]
                val inputEl = obj["input"] ?: obj["args"]
                val existingIdx = tools.indexOfFirst { it.toolCallId == callId }
                val summary = outputEl?.toString()?.take(220)
                val ui = ToolCallUi(
                    toolCallId = callId,
                    toolName = toolName,
                    inputSummary = inputEl?.toString()?.take(180).orEmpty(),
                    outputSummary = summary,
                    status = if (outputEl != null) "done" else "running",
                    content = decodeChatToolContent(toolName, outputEl)
                )
                if (existingIdx >= 0) tools[existingIdx] = ui else tools.add(ui)
            }
        }
    }
}

internal fun ConnectedIntegrationsResponse.connectionOverview(): InsightsOverview {
    val accounts = integrations.map {
        ConnectedProviderStatus(it.provider ?: it.accountName ?: "Connected app", it.status)
    } + websites.map {
        ConnectedProviderStatus(it.name ?: it.domain ?: "Website", if (it.isActive) "connected" else "inactive")
    }
    return InsightsOverview(
        connected = accounts,
        summary = if (accounts.isEmpty()) "No connected apps yet."
                  else "Connected accounts are shown below. Business metrics are currently unavailable."
    )
}
