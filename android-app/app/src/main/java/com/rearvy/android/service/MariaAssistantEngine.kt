package com.rearvy.android.service

import android.Manifest
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.BatteryManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.rearvy.android.MainActivity
import com.rearvy.android.R
import com.rearvy.android.RearvyApplication
import com.rearvy.android.data.auth.AuthManager
import com.rearvy.android.data.config.RearvyConfigStore
import com.rearvy.android.data.model.AiActivityItem
import com.rearvy.android.data.model.AssistantAlert
import com.rearvy.android.data.model.Coworker
import com.rearvy.android.data.model.DailyAiUsage
import com.rearvy.android.data.model.IslandActionDto
import com.rearvy.android.data.model.IslandActivityDto
import com.rearvy.android.data.model.IslandEvidenceDto
import com.rearvy.android.data.model.MeetingNotesOwner
import com.rearvy.android.data.model.MeetingTurn
import com.rearvy.android.data.model.MissionActionRequest
import com.rearvy.android.data.model.WorkMission
import com.rearvy.android.data.model.WorkRun
import com.rearvy.android.data.model.SavedMeetingNote
import com.rearvy.android.data.network.ChatStreamEvent
import com.rearvy.android.data.repository.RearvyRepository
import com.rearvy.android.data.repository.SavedMeetingNotesStore
import com.rearvy.android.util.ImageUtils
import com.rearvy.android.viewmodel.MariaTurn
import com.rearvy.android.viewmodel.MariaUiState
import com.rearvy.android.viewmodel.MARIA_WELCOME_MESSAGE
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.Locale
import java.util.UUID

enum class NotchStage {
    COLLAPSED,
    COMPACT,
    EXPANDED
}

data class NotchToast(
    val id: Long = System.currentTimeMillis(),
    val label: String,
    val isError: Boolean = false
)

/**
 * Application-scoped engine for Maria and background autonomous operations.
 * Runs independently of MainActivity so Maria's Notch overlay, Quick Settings tile,
 * Android Assist trigger, voice listening, live voice replies, Meeting Copilot, and
 * background worker/alert monitoring work across the entire device even when
 * the user is on the home screen, in another app, or on the Rearvy start page.
 */
class MariaAssistantEngine internal constructor(
    private val appContext: Context,
    private val authManager: AuthManager,
    private val configStore: RearvyConfigStore,
    private val repository: RearvyRepository,
    private val meetingNotes: SavedMeetingNotesStore
) {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val meetingRecorder = AudioRecorderHelper()

    private var pollJob: Job? = null
    private var backgroundRefreshJob: Job? = null
    private val islandActionsInFlight = mutableSetOf<String>()
    private var meetingClockJob: Job? = null
    private var meetingProcessingJob: Job? = null
    private var recordingOwner: MeetingNotesOwner? = null
    private var recordingStartedAt = 0L
    private var toastJob: Job? = null
    private var voiceSession: MariaVoiceSession? = null
    private var workerJob: Job? = null
    private var voiceJob: Job? = null
    private var voiceUserId: String? = null
    private var voiceActivityOwnsSession = false
    private var mariaChatId: String? = null
    private var currentVoiceTurnId: Int = 0
    private var lastToolResultTurnId: Int = 0
    private var lastToolResultAtMs: Long = 0L
    private var lastPhoneCommandTurnId: Int = 0
    private var lastPhoneCommandResult: String? = null
    private val phoneCommandMutex = Mutex()
    private var textReplyJob: Job? = null
    private var textTurnToken: Long = 0L
    private var conversationUserId = authManager.currentUser.value?.uid
    private var conversationBaseUrl = configStore.baseUrl.value
    private var pendingVoicePermissionUserId: String? = null

    private val notifPrefs by lazy {
        appContext.getSharedPreferences("rearvy_maria_notif_state", Context.MODE_PRIVATE)
    }
    private val notifiedAlertIds = mutableSetOf<String>()
    private val notifiedApprovalIds = mutableSetOf<String>()

    private val _uiState = MutableStateFlow(
        MariaUiState(isSignedIn = authManager.currentUser.value != null)
    )
    val uiState: StateFlow<MariaUiState> = _uiState.asStateFlow()

    private val connectivityManager =
        appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
            updateConnectivity(isOffline = !networkCapabilities.hasValidatedInternet())
        }

        override fun onLost(network: Network) {
            updateConnectivity(isOffline = true)
        }
    }

    init {
        _uiState.update { it.copy(isOffline = !checkConnected()) }

        // Defer non-critical init off initial frame to keep app startup jank-free
        scope.launch {
            delay(350L)
            val savedAlerts = notifPrefs.getStringSet("alerts", emptySet()).orEmpty()
            val savedApprovals = notifPrefs.getStringSet("approvals", emptySet()).orEmpty()
            notifiedAlertIds.addAll(savedAlerts)
            notifiedApprovalIds.addAll(savedApprovals)
        }
        runCatching { connectivityManager?.registerDefaultNetworkCallback(networkCallback) }
        scope.launch {
            combine(authManager.currentUser, configStore.baseUrl) { user, baseUrl ->
                user?.uid to baseUrl
            }.collect { (userId, baseUrl) ->
                if (conversationUserId != userId || conversationBaseUrl != baseUrl) {
                    MariaVision.stop()
                    workerJob?.cancel()
                    backgroundRefreshJob?.cancel()
                    meetingProcessingJob?.cancel()
                    if (recordingOwner != null) {
                        recordingOwner = null
                        meetingClockJob?.cancel()
                        meetingRecorder.cancel()
                        appContext.stopService(Intent(appContext, MeetingRecorderService::class.java))
                    }
                    if (conversationUserId != userId) PhoneControls(appContext).cancelAll()
                    cancelListening()
                    textReplyJob?.cancel()
                    mariaChatId = null
                    currentVoiceTurnId = 0
                    lastToolResultAtMs = 0L
                    conversationUserId = userId
                    conversationBaseUrl = baseUrl
                    _uiState.update {
                        it.copy(
                            turns = emptyList(), lastTranscript = "", currentReply = MARIA_WELCOME_MESSAGE,
                            isThinking = false, errorMessage = null, notchToast = null,
                            isMeetingRecording = false, meetingNotice = null,
                            islandActivities = buildDeviceActivities(),
                            hasIslandSnapshot = false,
                            pendingApprovals = emptyList(), activeMissions = emptyList(),
                            activeRuns = emptyList(), pausedMissionIds = emptySet(), unreadAlerts = emptyList(),
                            dailyUsage = null, coworkers = emptyList()
                        )
                    }
                }
                _uiState.update { it.copy(isSignedIn = userId != null) }
                if (userId != null) {
                    delay(300L)
                    if (userId == authManager.currentUser.value?.uid && baseUrl == configStore.baseUrl.value) {
                        refreshBackgroundState()
                    }
                } else {
                    cancelListening()
                    _uiState.update {
                        it.copy(
                            islandActivities = buildDeviceActivities(),
                            pendingApprovals = emptyList(),
                            activeMissions = emptyList(),
                            activeRuns = emptyList(),
                            unreadAlerts = emptyList(),
                            dailyUsage = null
                        )
                    }
                }
            }
        }

        startBackgroundLoop()
    }

    private fun checkConnected(): Boolean {
        val cm = connectivityManager ?: return true
        val active = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(active) ?: return false
        return caps.hasValidatedInternet()
    }

    private fun NetworkCapabilities.hasValidatedInternet(): Boolean =
        hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
            hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)

    private fun updateConnectivity(isOffline: Boolean) {
        scope.launch {
            if (_uiState.value.isOffline == isOffline) return@launch
            _uiState.update { it.copy(isOffline = isOffline) }
            if (isOffline) cancelListening() else refreshBackgroundState()
        }
    }

    private fun startBackgroundLoop() {
        pollJob?.cancel()
        pollJob = scope.launch {
            delay(600L)
            while (isActive) {
                if (authManager.currentUser.value != null && !_uiState.value.isOffline) {
                    refreshBackgroundState()
                } else {
                    refreshDeviceTelemetry()
                }
                val hasActiveWork = _uiState.value.activeRuns.any {
                    it.status.equals("running", true) || it.status.equals("queued", true)
                }
                delay(if (hasActiveWork) 25_000L else 45_000L)
            }
        }
    }

    fun refreshDeviceTelemetry() {
        scope.launch(Dispatchers.IO) {
            val intent = runCatching {
                appContext.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            }.getOrNull()
            val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
            val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
            val status = intent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
            val isCharging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
                status == BatteryManager.BATTERY_STATUS_FULL
            val pct = if (level >= 0 && scale > 0) (level * 100) / scale else null

            _uiState.update { current ->
                val next = current.copy(
                    batteryPercent = pct,
                    isCharging = isCharging
                )
                next.copy(islandActivities = next.islandActivities.filterNot { it.source == "power" } +
                    buildDeviceActivities(next).filter { it.source == "power" })
            }
        }
    }

    private fun buildDeviceActivities(state: MariaUiState = _uiState.value): List<IslandActivityDto> {
        val list = mutableListOf<IslandActivityDto>()

        if (state.isMeetingRecording) {
            val mins = (state.meetingElapsedSec / 60).toString().padStart(2, '0')
            val secs = (state.meetingElapsedSec % 60).toString().padStart(2, '0')
            list.add(
                IslandActivityDto(
                    id = "meeting:live",
                    kind = "meeting-notes",
                    source = "meeting",
                    status = "active",
                    title = "Meeting notes · $mins:$secs",
                    detail = "Capturing live audio for Meeting Copilot.",
                    actions = listOf(
                        IslandActionDto(id = "stop-save", label = "Stop & Analyze", primary = true)
                    )
                )
            )
        }

        val battery = state.batteryPercent
        val threshold = if (state.islandActivities.any { it.id == "power:low" }) 25 else 20
        if (battery != null && battery <= threshold && !state.isCharging) {
            list.add(
                IslandActivityDto(
                    id = "power:low",
                    kind = "device",
                    source = "power",
                    status = "waiting",
                    title = "Battery low · $battery%",
                    detail = "Connect your charger to keep background workers and voice active."
                )
            )
        }
        return list
    }

    fun refreshBackgroundState() {
        refreshDeviceTelemetry()
        scope.launch {
            val userId = authManager.currentUser.value?.uid ?: return@launch
            val baseUrl = configStore.baseUrl.value
            fun canPublish() = authManager.currentUser.value?.uid == userId && configStore.baseUrl.value == baseUrl
            if (backgroundRefreshJob?.isActive == true) return@launch
            backgroundRefreshJob = launch {
                launch {
                    repository.getDailyAiUsage().onSuccess { usage ->
                        if (!isActive || !canPublish()) return@onSuccess
                        _uiState.update { it.copy(dailyUsage = usage) }
                    }
                }
                launch {
                    repository.getIslandSnapshot().onSuccess { snap ->
                        if (!isActive || !canPublish() || snap.userId != userId) return@onSuccess
                        val device = buildDeviceActivities()
                        _uiState.update { it.copy(islandActivities = device + snap.activities, hasIslandSnapshot = true) }
                    }.onFailure {
                        if (!isActive || !canPublish()) return@onFailure
                        _uiState.update { cur ->
                            val nonDevice = cur.islandActivities.filterNot {
                                it.source == "meeting" || it.source == "power"
                            }
                            cur.copy(islandActivities = buildDeviceActivities() + nonDevice)
                        }
                    }
                }
                launch {
                    repository.getAlerts().onSuccess { alerts ->
                        if (!isActive || !canPublish()) return@onSuccess
                        val unread = alerts.filter { !it.is_read }
                        _uiState.update { it.copy(unreadAlerts = unread) }
                        unread.firstOrNull { it.id !in notifiedAlertIds }?.let { fresh ->
                            notifiedAlertIds.add(fresh.id)
                            notifyProactiveEvent(
                                title = fresh.title.ifBlank { "Maria · Proactive Alert" },
                                body = fresh.summary.ifBlank { "Tap the Maria Notch to review." },
                                isWorker = false
                            )
                        }
                        unread.forEach { notifiedAlertIds.add(it.id) }
                        persistNotifiedIds()
                    }
                }
                launch {
                    repository.getMissions().onSuccess { res ->
                        if (!isActive || !canPublish()) return@onSuccess
                        val activeMissions = res.missions.filter {
                            it.status.equals("active", true) || it.status.equals("running", true)
                        }
                        val pending = res.actionRequests.filter {
                            it.status.equals("pending", true)
                        }
                        val pausedMissionIds = mutableSetOf<String>()
                        var switchError: String? = null
                        activeMissions.forEach { mission ->
                            repository.getMissionKillSwitches(mission.id)
                                .onSuccess { switches ->
                                    if (switches.any {
                                            it.active && it.scope == "mission" && it.target_id == mission.id
                                        }
                                    ) {
                                        pausedMissionIds.add(mission.id)
                                    }
                                }
                                .onFailure { error ->
                                    switchError = error.message ?: "Mission pause status is unavailable."
                                }
                        }
                        if (!isActive || !canPublish()) return@onSuccess
                        _uiState.update {
                            it.copy(
                                activeMissions = activeMissions,
                                pendingApprovals = pending,
                                pausedMissionIds = pausedMissionIds,
                                errorMessage = switchError ?: it.errorMessage
                            )
                        }
                        pending.firstOrNull { it.id !in notifiedApprovalIds }?.let { req ->
                            notifiedApprovalIds.add(req.id)
                            notifyProactiveEvent(
                                title = "Approval Needed · ${req.title}",
                                body = req.summary.ifBlank { "A worker is waiting for your approval in the Maria Notch." },
                                isWorker = true
                            )
                        }
                        pending.forEach { notifiedApprovalIds.add(it.id) }
                        persistNotifiedIds()
                    }
                }
                launch {
                    repository.getWorkRuns().onSuccess { runs ->
                        if (!isActive || !canPublish()) return@onSuccess
                        _uiState.update { it.copy(activeRuns = runs.take(8)) }
                    }
                }
                launch {
                    repository.getCoworkers().onSuccess { res ->
                        if (!isActive || !canPublish()) return@onSuccess
                        _uiState.update { it.copy(coworkers = res.coworkers) }
                    }
                }
            }
        }
    }

    private fun notifyProactiveEvent(title: String, body: String, isWorker: Boolean) {
        runCatching {
            val manager = appContext.getSystemService(NotificationManager::class.java) ?: return
            val openNotchIntent = PendingIntent.getService(
                appContext,
                (System.currentTimeMillis() and 0x7fff).toInt(),
                Intent(appContext, MariaOverlayService::class.java).apply {
                    action = MariaOverlayService.ACTION_EXPAND
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val openAppIntent = PendingIntent.getActivity(
                appContext,
                ((System.currentTimeMillis() + 1) and 0x7fff).toInt(),
                Intent(appContext, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                    putExtra(MainActivity.EXTRA_ROUTE, if (isWorker) "workers" else "maria")
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val channel = if (isWorker) RearvyApplication.CHANNEL_WORKERS else RearvyApplication.CHANNEL_MARIA
            val notification = NotificationCompat.Builder(appContext, channel)
                .setSmallIcon(R.drawable.rearvy_logo)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setAutoCancel(true)
                .setSilent(true)
                .setContentIntent(openAppIntent)
                .addAction(0, "Open in Notch", openNotchIntent)
                .build()
            manager.notify((System.currentTimeMillis() and 0x7fffffff).toInt(), notification)
        }
    }

    fun setNotchStage(stage: NotchStage) {
        _uiState.update { it.copy(notchStage = stage) }
        if (stage == NotchStage.EXPANDED) {
            refreshBackgroundState()
        }
    }

    fun toggleNotchCompactOrExpanded() {
        val next = when (_uiState.value.notchStage) {
            NotchStage.COLLAPSED -> NotchStage.COMPACT
            NotchStage.COMPACT -> NotchStage.EXPANDED
            NotchStage.EXPANDED -> NotchStage.COMPACT
        }
        setNotchStage(next)
    }

    fun showToast(label: String, isError: Boolean = false) {
        toastJob?.cancel()
        _uiState.update { it.copy(notchToast = NotchToast(label = label, isError = isError)) }
        toastJob = scope.launch {
            delay(3800L)
            _uiState.update { it.copy(notchToast = null) }
        }
    }

    internal fun transcribeClipboardDictation(audio: ByteArray, uid: String, origin: String) {
        scope.launch {
            try {
                val text = repository.transcribeAudio(audio).getOrNull()?.text?.trim()
                if (authManager.currentUser.value?.uid != uid || configStore.baseUrl.value != origin) return@launch
                when {
                    text.isNullOrBlank() -> showToast("Could not transcribe dictation.", isError = true)
                    appContext.copyTranscript(text) -> showToast("Dictation copied. Paste it into a text field.")
                    else -> showToast("Could not copy dictation.", isError = true)
                }
            } finally {
                NotchDictation.cleared()
            }
        }
    }

    fun startListening(
        onTurnFinished: (() -> Unit)? = null,
        fromVoiceActivity: Boolean = false,
        onCaptureFinished: (() -> Unit)? = null
    ) {
        val state = _uiState.value
        if (NotchDictation.activity.value != null || voiceSession != null || textReplyJob?.isActive == true || state.isThinking || state.isMeetingRecording) return
        if (state.isOffline && !LocalSpeech.available(appContext)) {
            showToast("Offline speech is unavailable. Type a local command in chat.", isError = true)
            return
        }
        val userId = authManager.currentUser.value?.uid
        if (userId == null) {
            _uiState.update {
                it.copy(
                    errorMessage = "Sign in to Rearvy first to talk with Maria.",
                    currentReply = "Sign in on the Rearvy start page to talk with Maria."
                )
            }
            return
        }
        val hasMic = ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasMic) {
            _uiState.update {
                it.copy(errorMessage = "Microphone permission is required. Tap to grant in Rearvy.")
            }
            showToast("Grant Microphone permission", isError = true)
            pendingVoicePermissionUserId = userId
            runCatching {
                appContext.startActivity(
                    Intent(appContext, MainActivity::class.java).apply {
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                        putExtra(MainActivity.EXTRA_ROUTE, "maria")
                        putExtra(MainActivity.EXTRA_REQUEST_MIC, true)
                    }
                )
            }.onFailure { pendingVoicePermissionUserId = null }
            return
        }
        val session = MariaVoiceSession(
            onPhase = { phase ->
                _uiState.update {
                    it.copy(
                        isVoiceConnecting = false,
                        isListening = phase == MariaVoiceSession.Phase.LISTENING,
                        isThinking = phase == MariaVoiceSession.Phase.THINKING,
                        isSpeaking = phase == MariaVoiceSession.Phase.SPEAKING,
                        micAmplitude = if (phase == MariaVoiceSession.Phase.LISTENING) it.micAmplitude else 0f
                    )
                }
            },
            onLevel = { level ->
                _uiState.update { if (it.isListening) it.copy(micAmplitude = level) else it }
            },
            onUserText = { turnId, text ->
                currentVoiceTurnId = turnId
                _uiState.update {
                    it.copy(
                        lastTranscript = text,
                        currentReply = if (lastToolResultTurnId == turnId) it.currentReply else "",
                        turns = it.turns + MariaTurn(role = "user", text = text)
                    )
                }
            },
            onReplyText = { turnId, text ->
                if (turnId >= currentVoiceTurnId) {
                    currentVoiceTurnId = turnId
                    val toolJustAnswered =
                        System.currentTimeMillis() - lastToolResultAtMs < 15_000L &&
                            _uiState.value.currentReply.isNotBlank()
                    if (!toolJustAnswered) {
                        val clean = prepareMariaSpeechText(text)
                        _uiState.update {
                            it.copy(
                                currentReply = clean,
                                turns = it.turns + MariaTurn(role = "assistant", text = clean)
                            )
                        }
                    }
                    onTurnFinished?.invoke()
                }
            },
            askRearvy = ::askRearvyFromVoice
        )
        voiceSession = session
        voiceUserId = userId
        voiceActivityOwnsSession = fromVoiceActivity
        currentVoiceTurnId = 0
        lastPhoneCommandTurnId = 0
        lastPhoneCommandResult = null
        lastToolResultTurnId = 0
        lastToolResultAtMs = 0L
        session.setMuted(!state.ttsEnabled)
        _uiState.update {
            it.copy(
                isVoiceSessionActive = true,
                isVoiceConnecting = true,
                errorMessage = null,
                currentReply = "",
                lastTranscript = ""
            )
        }
        voiceJob = scope.launch {
            try {
                if (state.isOffline || LocalSpeech.enabled(appContext) || MariaVision.source.value != null ||
                    configStore.baseUrl.value.trimEnd('/') == RearvyConfigStore.PROD_URL) {
                    session.runHosted(appContext, repository, onTurnFinished, onCaptureFinished)
                    return@launch
                }
                val token = repository.getVoiceAgentToken().getOrThrow()
                if (!isActive || voiceSession !== session || authManager.currentUser.value?.uid != userId) return@launch
                session.run(token)
            } catch (_: TimeoutCancellationException) {
                showVoiceError("Maria took too long to connect. Tap to try again.")
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                if (voiceSession === session) showVoiceError(error.message ?: "Maria’s live voice is unavailable.")
            } finally {
                if (voiceSession === session) clearVoiceSession()
            }
        }
    }

    private fun showVoiceError(message: String) {
        _uiState.update { it.copy(errorMessage = message) }
        showToast(message, isError = true)
    }

    private suspend fun askRearvyFromVoice(turnId: Int, request: String): String {
        check(voiceUserId != null && voiceUserId == authManager.currentUser.value?.uid)
        // Execute only the actual latest user transcript, never a model-rewritten tool argument.
        if (turnId == currentVoiceTurnId) {
            val localResult = phoneCommandMutex.withLock {
                if (turnId != currentVoiceTurnId) return@withLock null
                if (lastPhoneCommandTurnId == turnId) return@withLock lastPhoneCommandResult
                val transcript = _uiState.value.lastTranscript
                val uid = authManager.currentUser.value?.uid ?: return@withLock null
                (PhoneControls(appContext).handle(transcript)
                    ?: ScreenTaskService.handleGoal(uid, transcript) {
                        turnId == currentVoiceTurnId && voiceUserId == uid
                    })?.also { result ->
                    lastPhoneCommandTurnId = turnId
                    lastPhoneCommandResult = result
                }
            }
            localResult?.let { result ->
                lastToolResultTurnId = turnId
                lastToolResultAtMs = System.currentTimeMillis()
                _uiState.update { it.copy(currentReply = result, turns = it.turns + MariaTurn(role = "assistant", text = result)) }
                return result
            }
        }
        if (_uiState.value.isOffline) return "Offline. Try a timer, calculation, or battery check."
        val prompt = request.trim().ifBlank { _uiState.value.lastTranscript }
        val frame = MariaVision.snapshot(appContext)
        val history = _uiState.value.turns.dropLastWhile { it.role == "user" }.takeLast(10)
            .map { it.role to it.text }
        val reply = StringBuilder()
        var failure: String? = null
        repository.streamChat(
            chatId = mariaChatId,
            projectId = null,
            history = history,
            userMessage = prompt,
            imageBase64DataUrl = frame,
            aiModel = configStore.selectedModel.value,
            permissionMode = "approval",
            thinkingMode = false,
            surface = "maria"
        ).collect { event ->
            when (event) {
                is ChatStreamEvent.Started -> {
                    if (!event.chatId.isNullOrBlank()) mariaChatId = event.chatId
                }
                is ChatStreamEvent.TextDelta -> {
                    reply.append(event.delta)
                    if (turnId >= currentVoiceTurnId) {
                        _uiState.update { it.copy(currentReply = prepareMariaSpeechText(reply.toString())) }
                    }
                }
                is ChatStreamEvent.Error -> failure = event.message
                is ChatStreamEvent.Finished -> {
                    if (!event.chatId.isNullOrBlank()) mariaChatId = event.chatId
                }
                else -> Unit
            }
        }
        val finalAnswer = (failure ?: reply.toString().trim())
            .ifBlank { "Rearvy couldn’t get an answer for that." }
        val cleanAnswer = prepareMariaSpeechText(finalAnswer)
        if (turnId >= currentVoiceTurnId) {
            lastToolResultTurnId = turnId
            lastToolResultAtMs = System.currentTimeMillis()
            _uiState.update { cur ->
                cur.copy(
                    currentReply = cleanAnswer,
                    turns = cur.turns + MariaTurn(role = "assistant", text = cleanAnswer)
                )
            }
        }
        refreshBackgroundState()
        return cleanAnswer
    }

    fun cancelListening() {
        pendingVoicePermissionUserId = null
        if (voiceSession == null) return
        val job = voiceJob
        clearVoiceSession()
        job?.cancel()
    }

    fun onWorkspaceHidden() {
        if (!voiceActivityOwnsSession && pendingVoicePermissionUserId == null) cancelListening()
    }

    private fun clearVoiceSession() {
        voiceSession = null
        voiceJob = null
        voiceUserId = null
        voiceActivityOwnsSession = false
        _uiState.update {
            it.copy(
                isVoiceSessionActive = false, isVoiceConnecting = false,
                isListening = false, isThinking = false, isSpeaking = false, micAmplitude = 0f,
                notchStage = NotchStage.COLLAPSED
            )
        }
    }

    fun onMicrophonePermissionResult(granted: Boolean) {
        val pendingUserId = pendingVoicePermissionUserId
        pendingVoicePermissionUserId = null
        when {
            !granted -> showToast("Microphone permission denied", isError = true)
            pendingUserId != null && pendingUserId == authManager.currentUser.value?.uid -> startListening()
            else -> showToast("Microphone ready ✓")
        }
    }

    fun sendTextToMaria(prompt: String, includeVision: Boolean = false, onTurnFinished: (() -> Unit)? = null) {
        val clean = prompt.trim()
        if (clean.isEmpty()) return
        textReplyJob?.cancel()
        if (voiceSession != null) cancelListening()
        val myToken = ++textTurnToken

        val userId = authManager.currentUser.value?.uid
        if (userId == null) {
            _uiState.update {
                it.copy(
                    errorMessage = "Sign in to Rearvy to connect Maria to your workspace.",
                    currentReply = "Sign in on the Rearvy start page so I can access your workspace, memory, and workers."
                )
            }
            return
        }

        val lower = clean.lowercase(Locale.US).trimEnd('.', '!', '?')
        if (!includeVision && parsePhoneCommand(clean) != null) {
            textReplyJob = scope.launch {
                val result = PhoneControls(appContext).handle(clean) ?: return@launch
                if (authManager.currentUser.value?.uid != userId || myToken != textTurnToken) return@launch
                _uiState.update { it.copy(isThinking = false, lastTranscript = clean, currentReply = result,
                    turns = it.turns + MariaTurn(role = "user", text = clean) + MariaTurn(role = "assistant", text = result)) }
                onTurnFinished?.invoke()
            }
            return
        }
        if (lower == "how much ai usage do i have left" || lower == "when is my daily reset") {
            textReplyJob = scope.launch {
                repository.getDailyAiUsage().onSuccess { usage ->
                    if (!isActive || myToken != textTurnToken || authManager.currentUser.value?.uid != userId) return@onSuccess
                    val remainingFraction = usage.remainingFraction
                    val msg = if (usage.remaining != null && usage.limit != null && remainingFraction != null) {
                        val unit = if (usage.unit == "tokens") "tokens" else "requests"
                        val percentage = if (remainingFraction > 0f && remainingFraction < 0.01f) {
                            "less than 1%"
                        } else {
                            "${(remainingFraction * 100).toInt()}%"
                        }
                        "You have ${usage.remaining} of ${usage.limit} daily AI $unit remaining ($percentage). Resets at midnight UTC."
                    } else if (usage.status == "tracked" && usage.used != null) {
                        "Rearvy AI has handled ${usage.used} model requests for you today. The count resets at midnight UTC."
                    } else {
                        "There is no daily AI allowance in this mode."
                    }
                    _uiState.update {
                        it.copy(
                            dailyUsage = usage,
                            isThinking = false,
                            lastTranscript = clean,
                            currentReply = msg,
                            turns = it.turns + MariaTurn(role = "user", text = clean) + MariaTurn(role = "assistant", text = msg)
                        )
                    }
                }
            }
            return
        }

        val userTurn = MariaTurn(role = "user", text = clean)
        val history = _uiState.value.turns.dropLastWhile { it.role == "user" }.takeLast(10).map { it.role to it.text }
        _uiState.update {
            it.copy(
                turns = it.turns + userTurn,
                lastTranscript = clean,
                isThinking = true,
                currentReply = "",
                errorMessage = null
            )
        }

        textReplyJob = scope.launch {
            val replyBuilder = StringBuilder()
            var finalized = false
            fun finalizeReply() {
                if (finalized || myToken != textTurnToken) return
                finalized = true
                val finalText = replyBuilder.toString().trim()
                _uiState.update { cur ->
                    cur.copy(
                        isThinking = false,
                        currentReply = finalText.ifBlank { "Done." },
                        turns = if (finalText.isNotBlank()) {
                            cur.turns + MariaTurn(role = "assistant", text = finalText)
                        } else cur.turns
                    )
                }
                if (!includeVision) {
                    loadActivity()
                    refreshBackgroundState()
                }
                onTurnFinished?.invoke()
            }

            val phoneResult = if (includeVision) null else ScreenTaskService.handleGoal(userId, clean) { isActive && myToken == textTurnToken }
            if (phoneResult != null) {
                replyBuilder.append(phoneResult)
                finalizeReply()
                return@launch
            }
            val frame = if (includeVision) try {
                checkNotNull(MariaVision.snapshot(appContext)) { "Start the camera or screen sharing first." }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                _uiState.update { it.copy(isThinking = false, errorMessage = "No frame available. Check sharing and try again.") }
                return@launch
            } else null
            repository.streamChat(
                chatId = mariaChatId,
                projectId = null,
                history = history,
                userMessage = clean,
                imageBase64DataUrl = frame,
                aiModel = configStore.selectedModel.value,
                permissionMode = if (includeVision) "approval" else "full-access",
                thinkingMode = false,
                surface = "maria"
            ).collect { event ->
                if (!isActive || myToken != textTurnToken || authManager.currentUser.value?.uid != userId) return@collect
                when (event) {
                    is ChatStreamEvent.Started -> {
                        if (!event.chatId.isNullOrBlank()) mariaChatId = event.chatId
                    }
                    is ChatStreamEvent.TextDelta -> {
                        replyBuilder.append(event.delta)
                        _uiState.update { it.copy(currentReply = replyBuilder.toString()) }
                    }
                    is ChatStreamEvent.Error -> {
                        finalized = true
                        _uiState.update {
                            it.copy(
                                isThinking = false,
                                errorMessage = event.message,
                                currentReply = replyBuilder.toString().ifBlank { event.message }
                            )
                        }
                    }
                    is ChatStreamEvent.Finished -> {
                        if (!event.chatId.isNullOrBlank()) mariaChatId = event.chatId
                        finalizeReply()
                    }
                    else -> Unit
                }
            }
            if (!finalized && myToken == textTurnToken && authManager.currentUser.value?.uid == userId) {
                finalizeReply()
            }
        }
    }

    // --- Island, Approvals, Workers & Background Meeting Copilot Actions ---

    fun handleIslandAction(activity: IslandActivityDto, actionId: String) {
        if (activity.actions.none { it.id == actionId }) return
        if (activity.id == "meeting:live" && actionId == "stop-save") {
            stopMeetingRecordingAndAnalyze()
            return
        }
        if (actionId == "review") {
            if (activity.source == "work") {
                appContext.startActivity(Intent(appContext, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                    putExtra(MainActivity.EXTRA_ROUTE, "automations")
                })
            } else {
                activity.evidence.firstOrNull { !it.href.isNullOrBlank() }?.let { openNotchEvidence(activity, it) }
            }
            return
        }
        if (actionId !in setOf("start", "dismiss", "later")) return
        scope.launch {
            val userId = authManager.currentUser.value?.uid ?: return@launch
            val baseUrl = configStore.baseUrl.value
            val requestKey = "$baseUrl\n$userId\n${activity.id}"
            if (!islandActionsInFlight.add(requestKey)) return@launch
            fun currentAccount() = authManager.currentUser.value?.uid == userId && configStore.baseUrl.value == baseUrl
            try {
                repository.runIslandAction(activity.id, actionId)
                    .onSuccess { result ->
                        if (!currentAccount()) return@onSuccess
                        if (!result.ok) {
                            showToast(result.error ?: "Could not update activity", isError = true)
                            return@onSuccess
                        }
                        backgroundRefreshJob?.cancel()
                        _uiState.update { state -> state.copy(islandActivities = state.islandActivities.filterNot { it.id == activity.id }) }
                        val label = when (actionId) {
                            "start" -> "Task added ✓"
                            "later" -> "Snoozed for later ✓"
                            else -> "Updated ✓"
                        }
                        showToast(label)
                        refreshBackgroundState()
                    }
                    .onFailure { err ->
                        if (currentAccount()) showToast(err.message ?: "Action failed", isError = true)
                    }
            } finally {
                islandActionsInFlight.remove(requestKey)
            }
        }
    }

    internal fun openNotchEvidence(activity: IslandActivityDto, evidence: IslandEvidenceDto) {
        if (activity.evidence.none { it == evidence }) return
        scope.launch {
            val userId = authManager.currentUser.value?.uid ?: return@launch
            val baseUrl = configStore.baseUrl.value
            val href = if (activity.source == "calendar") {
                evidence.href?.takeIf {
                    val calendar = Uri.parse(it)
                    calendar.host == "calendar.google.com" ||
                        (calendar.host == "www.google.com" && calendar.pathSegments.firstOrNull() == "calendar")
                }
            } else {
                repository.runIslandAction(activity.id, "open-evidence", evidence.id)
                    .getOrNull()?.takeIf { it.ok }?.href
            }
            if (userId != authManager.currentUser.value?.uid || baseUrl != configStore.baseUrl.value) return@launch
            val target = href?.let(Uri::parse)
            val segments = target?.takeIf { it.isRelative && it.authority == null }?.pathSegments.orEmpty()
            val chatId = when {
                segments.size == 2 && segments.first() == "chat" -> segments[1]
                segments.size == 4 && segments[0] == "projects" && segments[2] == "chat" -> segments[3]
                else -> null
            }
            val intent = when {
                !chatId.isNullOrBlank() -> Intent(appContext, MainActivity::class.java)
                    .putExtra(MainActivity.EXTRA_CHAT_ID, chatId)
                href == "/insights" -> Intent(appContext, MainActivity::class.java)
                    .putExtra(MainActivity.EXTRA_ROUTE, "insights")
                target?.scheme == "https" && !target.host.isNullOrBlank() && target.userInfo == null ->
                    Intent(Intent.ACTION_VIEW, target)
                else -> null
            }
            val opened = intent != null && runCatching {
                appContext.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }.isSuccess
            if (!opened) showToast("Could not open this source", isError = true)
        }
    }

    fun reviewApproval(req: MissionActionRequest, approve: Boolean) {
        val missionId = req.mission_id ?: return
        val decision = if (approve) "approve" else "reject"
        scope.launch {
            repository.reviewMissionAction(missionId, req.id, decision)
                .onSuccess {
                    showToast(if (approve) "Approved ✓" else "Declined")
                    refreshBackgroundState()
                }
                .onFailure { err ->
                    showToast(err.message ?: "Could not review approval", isError = true)
                }
        }
    }

    fun runMissionCycle(mission: WorkMission) {
        scope.launch {
            repository.runMissionCycle(mission.id, mission.version.coerceAtLeast(1))
                .onSuccess {
                    showToast("Mission cycle started.")
                    refreshBackgroundState()
                }
                .onFailure { err ->
                    showToast(err.message ?: "Could not start mission cycle.", isError = true)
                }
        }
    }

    fun setMissionPaused(mission: WorkMission, paused: Boolean) {
        scope.launch {
            repository.setMissionKillSwitch(mission.id, paused)
                .onSuccess {
                    _uiState.update { state ->
                        state.copy(
                            pausedMissionIds = if (paused) state.pausedMissionIds + mission.id
                            else state.pausedMissionIds - mission.id
                        )
                    }
                    showToast(if (paused) "Mission paused." else "Mission resumed.")
                    refreshBackgroundState()
                }
                .onFailure { err ->
                    showToast(err.message ?: "Could not update mission pause.", isError = true)
                }
        }
    }

    fun researchNote(topic: String): String {
        if (workerJob?.isActive == true) return "A task is already running."
        val uid = authManager.currentUser.value?.uid ?: return "Sign in first."
        val origin = configStore.baseUrl.value
        fun current() = authManager.currentUser.value?.uid == uid && configStore.baseUrl.value == origin
        workerJob = scope.launch {
            val result = try {
                val research = repository.researchForNote(topic, ::current)
                check(current()) { "Account changed." }
                repository.ingestKnowledge(topic.take(120), research).getOrThrow()
                "Research saved to Rearvy Knowledge."
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                "Research or saving failed. Check Workers and Knowledge before retrying."
            }
            if (current()) {
                _uiState.update { it.copy(currentReply = result, turns = it.turns + MariaTurn(role = "assistant", text = result)) }
                showToast(result)
            }
        }
        return "Research started."
    }

    fun dispatchWorkerTask(goal: String, coworkerId: String? = null): String {
        val clean = goal.trim()
        if (clean.isEmpty()) return "Specify a task."
        if (workerJob?.isActive == true) return "A task is already running. Try again when it finishes."
        val uid = authManager.currentUser.value?.uid ?: return "Sign in to start a task."
        val origin = configStore.baseUrl.value
        fun stillCurrent() = authManager.currentUser.value?.uid == uid && configStore.baseUrl.value == origin
        val worker = coworkerId ?: _uiState.value.coworkers.firstOrNull()?.id
        workerJob = scope.launch {
            val result = try {
                repository.executeWorkerGoal(clean, worker, ::stillCurrent)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                "Task execution could not be confirmed. ${error.message.orEmpty()} Check Workers before retrying."
            }
            if (!isActive || !stillCurrent()) return@launch
            _uiState.update { it.copy(currentReply = result, turns = it.turns + MariaTurn(role = "assistant", text = result)) }
            refreshBackgroundState()
        }
        return "Starting task…"
    }

    private fun meetingOwner(): MeetingNotesOwner? = authManager.currentUser.value?.let {
        MeetingNotesOwner(it.uid, configStore.baseUrl.value)
    }

    private fun meetingNotice(text: String, isError: Boolean = false) {
        _uiState.update { it.copy(meetingNotice = text) }
        showToast(text, isError)
    }

    fun startMeetingRecording() {
        val state = _uiState.value
        if (state.isMeetingRecording || state.isSavingMeetingNote) return
        val owner = meetingOwner()
        if (owner == null) {
            meetingNotice("Sign in to Rearvy to take meeting notes.", isError = true)
            return
        }
        if (state.isVoiceSessionActive) {
            meetingNotice("End the Maria call before recording a meeting.", isError = true)
            return
        }
        val hasMic = ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasMic) {
            meetingNotice("Allow microphone access to take meeting notes.", isError = true)
            return
        }
        runCatching {
            ContextCompat.startForegroundService(
                appContext,
                Intent(appContext, MeetingRecorderService::class.java)
            )
        }.onFailure {
            meetingNotice("Open Rearvy to start the meeting recorder.", isError = true)
            return
        }
        val started = meetingRecorder.start(scope, maxDurationMs = 120_000L)
        if (!started) {
            runCatching {
                appContext.stopService(Intent(appContext, MeetingRecorderService::class.java))
            }
            meetingNotice("Could not access the microphone.", isError = true)
            return
        }
        recordingOwner = owner
        recordingStartedAt = System.currentTimeMillis()
        meetingClockJob?.cancel()
        _uiState.update { it.copy(isMeetingRecording = true, meetingElapsedSec = 0) }
        _uiState.update { it.copy(islandActivities = buildDeviceActivities() + it.islandActivities.filterNot { a -> a.source == "meeting" || a.source == "power" }) }
        meetingClockJob = scope.launch {
            while (isActive && _uiState.value.isMeetingRecording) {
                delay(1000L)
                _uiState.update { cur ->
                    val nextSec = cur.meetingElapsedSec + 1
                    cur.copy(meetingElapsedSec = nextSec)
                }
                if (_uiState.value.meetingElapsedSec % 5 == 0) {
                    _uiState.update { cur ->
                        cur.copy(
                            islandActivities = buildDeviceActivities() + cur.islandActivities.filterNot { a ->
                                a.source == "meeting" || a.source == "power"
                            }
                        )
                    }
                }
                if (_uiState.value.meetingElapsedSec >= 120) {
                    stopMeetingRecordingAndAnalyze()
                    break
                }
            }
        }
        meetingNotice("Recording meeting…")
    }

    fun stopMeetingRecordingAndAnalyze() {
        val owner = recordingOwner ?: return
        val createdAt = recordingStartedAt
        recordingOwner = null
        val clock = meetingClockJob
        meetingClockJob = null
        _uiState.update {
            it.copy(
                isMeetingRecording = false,
                isSavingMeetingNote = true,
                islandActivities = it.islandActivities.filterNot { a -> a.id == "meeting:live" }
            )
        }
        meetingProcessingJob = scope.launch {
            clock?.cancel()
            try {
                val wav = try {
                    meetingRecorder.stopAndGetWav()
                } finally {
                    appContext.stopService(Intent(appContext, MeetingRecorderService::class.java))
                }
                if (meetingOwner() != owner) return@launch
                if (wav == null) {
                    meetingNotice("Meeting audio was too short.", isError = true)
                    return@launch
                }
                meetingNotice("Transcribing meeting…")
                val transcript = repository.transcribeAudio(wav).getOrThrow().text.trim()
                if (meetingOwner() != owner) return@launch
                if (transcript.isEmpty()) {
                    meetingNotice("No speech detected in the meeting.", isError = true)
                    return@launch
                }
                val note = SavedMeetingNote(UUID.randomUUID().toString(), "Meeting recording", createdAt,
                    listOf(MeetingTurn("Meeting", transcript)))
                meetingNotes.save(owner, note)
                if (meetingOwner() == owner) {
                    meetingNotice("Meeting notes saved.")
                    launch {
                        val summary = repository.summarizeMeeting(listOf("Meeting" to transcript)).getOrNull()
                        if (summary != null && meetingOwner() == owner) {
                            runCatching { meetingNotes.save(owner, note.copy(summary = summary)) }
                        }
                    }
                }
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                if (meetingOwner() == owner) meetingNotice("Could not save the meeting note.", isError = true)
            } finally {
                _uiState.update { it.copy(isSavingMeetingNote = false) }
            }
        }
    }

    // --- Screen & Image Copilot ---

    fun setScreenUri(uri: Uri?) {
        _uiState.update { it.copy(selectedScreenUri = uri, screenAnswer = null) }
    }

    fun setScreenQuestion(q: String) {
        _uiState.update { it.copy(screenQuestion = q) }
    }

    fun setScreenMode(mode: String) {
        _uiState.update { it.copy(screenMode = if (mode == "teach") "teach" else "answer") }
    }

    fun analyzeScreen(context: Context) {
        val uri = _uiState.value.selectedScreenUri
        if (uri == null) {
            _uiState.update { it.copy(errorMessage = "Select a screenshot or image first.") }
            return
        }
        val question = _uiState.value.screenQuestion.ifBlank {
            "Explain what is on this screen."
        }
        scope.launch {
            _uiState.update { it.copy(isAnalyzingScreen = true, errorMessage = null) }
            val encoded = ImageUtils.encodeUriToJpegDataUrl(context, uri)
            if (encoded == null) {
                _uiState.update {
                    it.copy(isAnalyzingScreen = false, errorMessage = "Unable to decode selected image.")
                }
                return@launch
            }
            repository.askAboutScreen(
                question = question,
                imageDataUrl = encoded.dataUrl,
                width = encoded.width,
                height = encoded.height,
                mode = _uiState.value.screenMode
            ).onSuccess { answer ->
                _uiState.update {
                    it.copy(
                        isAnalyzingScreen = false,
                        screenAnswer = answer,
                        currentReply = answer
                    )
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isAnalyzingScreen = false,
                        errorMessage = err.message ?: "Screen analysis failed."
                    )
                }
            }
        }
    }

    fun setTtsEnabled(enabled: Boolean) {
        _uiState.update { it.copy(ttsEnabled = enabled) }
        voiceSession?.setMuted(!enabled)
    }

    private fun persistNotifiedIds() {
        runCatching {
            notifPrefs.edit()
                .putStringSet("alerts", notifiedAlertIds.toList().takeLast(60).toSet())
                .putStringSet("approvals", notifiedApprovalIds.toList().takeLast(60).toSet())
                .apply()
        }
    }

    fun loadActivity(query: String = _uiState.value.activityQuery) {
        scope.launch {
            _uiState.update { it.copy(isLoadingActivity = true, activityQuery = query) }
            repository.getActivity(query)
                .onSuccess { items ->
                    _uiState.update { it.copy(activityItems = items, isLoadingActivity = false) }
                }
                .onFailure { err ->
                    _uiState.update { it.copy(isLoadingActivity = false, errorMessage = err.message) }
                }
        }
    }

    fun deleteActivity(id: String) {
        scope.launch {
            repository.deleteActivity(id).onSuccess {
                _uiState.update { cur ->
                    cur.copy(activityItems = cur.activityItems.filterNot { it.id == id })
                }
            }
        }
    }

    fun clearError() {
        _uiState.update { it.copy(errorMessage = null) }
    }
}
