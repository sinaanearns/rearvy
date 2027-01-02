package com.rearvy.android.viewmodel

import android.content.Context
import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.rearvy.android.AppContainer
import com.rearvy.android.R
import com.rearvy.android.data.config.RearvyConfigStore
import com.rearvy.android.data.model.ChatMessageUi
import com.rearvy.android.data.model.requestsMotion
import com.rearvy.android.util.motionDuration
import com.rearvy.android.util.decodeMotionCards
import com.rearvy.android.util.renderMotion
import com.rearvy.android.data.model.decodeChatToolContent
import com.rearvy.android.data.model.ChatReplyQuote
import com.rearvy.android.data.model.ChatSummary
import com.rearvy.android.data.model.KnowledgeDocument
import com.rearvy.android.data.model.KnowledgeSearchMatch
import com.rearvy.android.data.model.MariaFamiliarity
import com.rearvy.android.data.model.ProjectSummary
import com.rearvy.android.data.model.RearvyModelsCatalog
import com.rearvy.android.data.model.ToolCallUi
import com.rearvy.android.data.model.giphyIdPattern
import com.rearvy.android.data.network.ChatStreamEvent
import com.rearvy.android.service.AudioRecorderHelper
import com.rearvy.android.service.PhoneControls
import com.rearvy.android.service.LocalSpeech
import com.rearvy.android.service.ScreenTaskService
import com.rearvy.android.service.PhoneCommand
import com.rearvy.android.util.chatGifPreview
import com.rearvy.android.service.parsePhoneCommand
import com.rearvy.android.util.ImageUtils
import com.rearvy.android.util.ChatFile
import com.rearvy.android.util.isStaffing
import com.rearvy.android.util.runStaffing
import com.rearvy.android.util.staffingResult
import com.rearvy.android.util.readChatFile
import com.rearvy.android.util.readChatGif
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant
import java.util.UUID

data class GiphyGifDraft(val id: String, val title: String)

enum class ChatDictationState { IDLE, RECORDING, TRANSCRIBING }

private const val MAX_CHAT_DICTATION_MS = 60_000L

data class ChatUiState(
    val chats: List<ChatSummary> = emptyList(),
    val projects: List<ProjectSummary> = emptyList(),
    val sidebarScope: String? = null,
    val activeChatId: String? = null,
    val activeChatTitle: String = "Rearvy AI",
    val activeProjectId: String? = null,
    val messages: List<ChatMessageUi> = emptyList(),
    val inputText: String = "",
    val dictation: ChatDictationState = ChatDictationState.IDLE,
    val attachedFile: ChatFile? = null,
    val attachedImageUri: Uri? = null,
    val attachedGif: String? = null,
    val attachedGiphyGif: GiphyGifDraft? = null,
    val isLoadingAttachment: Boolean = false,
    val isLoadingSidebar: Boolean = false,
    val chatHistoryUnavailable: Boolean = false,
    val projectsUnavailable: Boolean = false,
    val isLoadingChat: Boolean = false,
    val isStreaming: Boolean = false,
    val selectedModel: String = RearvyConfigStore.DEFAULT_MODEL,
    val thinkingMode: Boolean = false,
    val errorMessage: String? = null,
    val statusNotice: String? = null,
    val knowledgeDocs: List<KnowledgeDocument> = emptyList(),
    val knowledgeMatches: List<KnowledgeSearchMatch> = emptyList(),
    val completedKnowledgeQuery: String? = null,
    val isSearchingKnowledge: Boolean = false,
    val showMariaWelcome: Boolean = true,
    val replyQuote: ChatReplyQuote? = null,
    val mariaWelcome: ChatMessageUi? = null,
    val isMariaWelcomeRevealed: Boolean = false,
    val newChatSequence: Long = 0
) {
    val canPickGif: Boolean
        get() = !isStreaming && !isLoadingChat && !isLoadingAttachment && dictation == ChatDictationState.IDLE
}

// A failed request already has an error banner. Never feed a synthetic error
// back into model history or offer it as a document for export.
internal fun ChatMessageUi.afterStreamFailure(): ChatMessageUi? =
    if (text.isBlank() && tools.isEmpty()) null
    else copy(isStreaming = false, paceMariaReply = false)

internal fun List<ChatSummary>.afterSavedReply(chatId: String, updated: String): List<ChatSummary> {
    val chat = firstOrNull { it.id == chatId } ?: return this
    val rest = filterNot { it.id == chatId }.toMutableList()
    val index = if (chat.is_pinned) 0 else rest.indexOfFirst { !it.is_pinned }.let { if (it < 0) rest.size else it }
    rest.add(index, chat.copy(updated_at = updated))
    return rest
}

class ChatViewModel(private val container: AppContainer) : ViewModel() {

    private data class PendingCall(val id: String, val scope: String, val command: String)

    private var pendingCall: PendingCall? = null
    private val repository = container.repository
    private val recentChats = RecentChatCache()
    private val configStore = container.configStore
    private var streamJob: Job? = null
    private var backgroundAnswer: String? = null
    private var knowledgeJob: Job? = null
    private var sidebarJob: Job? = null
    private var chatLoadJob: Job? = null
    private var attachmentDraftJob: Job? = null
    private val dictationRecorder = AudioRecorderHelper()
    private var stopDictationSignal: CompletableDeferred<Unit>? = null
    private var dictationJob: Job? = null
    private var conversationScope = currentSidebarScope()

    private val _uiState = MutableStateFlow(
        ChatUiState(
            selectedModel = configStore.selectedModel.value,
            thinkingMode = configStore.thinkingMode.value
        )
    )
    val uiState: StateFlow<ChatUiState> = _uiState.asStateFlow()

    private var checkedHistoryScope: String? = null

    init {
        viewModelScope.launch {
            combine(container.authManager.currentUser, configStore.baseUrl) { user, baseUrl ->
                user?.let { "$baseUrl|${it.uid}" }
            }.distinctUntilChanged().collect { scope ->
                if (scope != conversationScope) {
                    conversationScope = scope
                    recentChats.clear()
                    pendingCall = null
                    checkedHistoryScope = null
                    streamJob?.cancel()
                    sidebarJob?.cancel()
                    knowledgeJob?.cancel()
                    chatLoadJob?.cancel()
                    attachmentDraftJob?.cancel()
                    cancelDictation()
                    _uiState.update {
                        ChatUiState(
                            selectedModel = configStore.selectedModel.value,
                            thinkingMode = it.thinkingMode
                        )
                    }
                }
                if (scope != null) {
                    prepareMariaWelcome(scope)
                    loadSidebarData()
                }
            }
        }
        viewModelScope.launch {
            configStore.selectedModel.collect { model ->
                _uiState.update {
                    if (it.selectedModel == RearvyModelsCatalog.LINKED_CLAUDE) it else it.copy(selectedModel = model)
                }
            }
        }
        viewModelScope.launch {
            configStore.thinkingMode.collect { thinking ->
                _uiState.update { it.copy(thinkingMode = thinking) }
            }
        }
    }

    private fun currentSidebarScope(): String? =
        container.authManager.currentUser.value?.uid?.let { "${configStore.baseUrl.value}|$it" }

    fun loadSidebarData() {
        val scope = currentSidebarScope()
        sidebarJob?.cancel()
        if (scope == null) return
        sidebarJob = viewModelScope.launch {
            _uiState.update { state ->
                if (state.sidebarScope == scope) state.copy(
                    isLoadingSidebar = true,
                    chatHistoryUnavailable = false,
                    projectsUnavailable = false
                )
                else state.copy(
                    sidebarScope = scope,
                    chats = emptyList(),
                    projects = emptyList(),
                    knowledgeDocs = emptyList(),
                    knowledgeMatches = emptyList(),
                    isLoadingSidebar = true
                )
            }
            val chatsJob = launch chats@{
                val result = repository.getChats()
                ensureActive()
                if (currentSidebarScope() != scope) return@chats
                result.onSuccess { chats ->
                    _uiState.update { it.copy(chats = chats) }
                    if (configStore.mariaProgress(scope) == MariaFamiliarity.UNINTRODUCED &&
                        chats.any { it.is_owner == true && !it.is_group }) {
                        configStore.advanceMariaProgress(scope, completedTurn = true)
                    }
                    checkedHistoryScope = scope
                    prepareMariaWelcome(scope)
                }.onFailure {
                    _uiState.update { it.copy(chatHistoryUnavailable = true) }
                }
            }
            val projectsJob = launch projects@{
                val result = repository.getProjects()
                ensureActive()
                if (currentSidebarScope() != scope) return@projects
                result.onSuccess { list ->
                    _uiState.update { it.copy(projects = list) }
                }.onFailure {
                    _uiState.update { it.copy(projectsUnavailable = true) }
                }
            }
            launch {
                repository.getKnowledgeDocuments().onSuccess { docs ->
                    if (currentSidebarScope() == scope) _uiState.update { it.copy(knowledgeDocs = docs) }
                }
            }
            chatsJob.join()
            projectsJob.join()
            if (currentSidebarScope() == scope) _uiState.update { it.copy(isLoadingSidebar = false) }
        }
    }

    fun openChat(chatId: String) {
        cancelDictation()
        detachStream()
        knowledgeJob?.cancel()
        chatLoadJob?.cancel()
        attachmentDraftJob?.cancel()
        val scope = currentSidebarScope()?.takeIf { it == conversationScope } ?: return
        val cached = recentChats.get(scope, chatId)
        chatLoadJob = viewModelScope.launch {
            _uiState.update {
                it.copy(
                    knowledgeMatches = emptyList(),
                    completedKnowledgeQuery = null,
                    isSearchingKnowledge = false,
                    activeChatId = chatId,
                    messages = cached?.messages.orEmpty(),
                    activeChatTitle = cached?.summary?.title ?: "Chat",
                    activeProjectId = cached?.summary?.project_id,
                    showMariaWelcome = false,
                    mariaWelcome = null,
                    isMariaWelcomeRevealed = false,
                    replyQuote = null,
                    isLoadingChat = true,
                    attachedFile = null,
                    attachedImageUri = null,
                    attachedGif = null,
                    attachedGiphyGif = null,
                    isLoadingAttachment = false,
                    errorMessage = null
                )
            }
            repository.getChatMessages(chatId)
                .onSuccess { (chat, msgs) ->
                    if (currentSidebarScope() != scope || _uiState.value.activeChatId != chatId) return@onSuccess
                    recentChats.put(scope, chatId, chat, msgs)
                    _uiState.update {
                        it.copy(
                            activeChatId = chatId,
                            activeChatTitle = chat?.title?.takeIf { t -> t.isNotBlank() } ?: "Chat",
                            activeProjectId = chat?.project_id,
                            messages = msgs,
                            isLoadingChat = false
                        )
                    }
                }
                .onFailure { err ->
                    if (err is CancellationException || currentSidebarScope() != scope || _uiState.value.activeChatId != chatId) return@onFailure
                    val denied = (err as? com.rearvy.android.data.network.RearvyApiException)?.statusCode in setOf(401, 403, 404)
                    if (denied) recentChats.invalidate(chatId)
                    _uiState.update {
                        it.copy(
                            messages = if (denied) emptyList() else it.messages,
                            isLoadingChat = false,
                            errorMessage = err.message ?: "Failed to load conversation."
                        )
                    }
                }
        }
    }

    fun startNewChat(projectId: String? = null) {
        cancelDictation()
        detachStream()
        knowledgeJob?.cancel()
        chatLoadJob?.cancel()
        attachmentDraftJob?.cancel()
        _uiState.update {
            it.copy(
                activeChatId = null,
                knowledgeMatches = emptyList(),
                completedKnowledgeQuery = null,
                isSearchingKnowledge = false,
                activeProjectId = projectId,
                activeChatTitle = if (projectId != null) {
                    it.projects.firstOrNull { p -> p.id == projectId }?.name ?: "Project Chat"
                } else {
                    "New Chat"
                },
                messages = emptyList(),
                showMariaWelcome = true,
                mariaWelcome = null,
                isMariaWelcomeRevealed = false,
                newChatSequence = it.newChatSequence + 1,
                replyQuote = null,
                isLoadingChat = false,
                attachedFile = null,
                attachedImageUri = null,
                attachedGif = null,
                attachedGiphyGif = null,
                isLoadingAttachment = false,
                errorMessage = null
            )
        }
        currentSidebarScope()?.let(::prepareMariaWelcome)
    }

    private fun prepareMariaWelcome(scope: String) {
        if (scope != conversationScope) return
        val progress = configStore.mariaProgress(scope)
        if (progress == MariaFamiliarity.UNINTRODUCED && checkedHistoryScope != scope) return
        _uiState.update { state ->
            if (!state.showMariaWelcome || state.activeChatId != null ||
                state.messages.isNotEmpty() || state.mariaWelcome != null) return@update state

            state.copy(mariaWelcome = ChatMessageUi(
                id = "maria-welcome-${UUID.randomUUID()}",
                role = "assistant",
                text = MariaFamiliarity.fromProgress(progress).welcomeText,
                paceMariaReply = true
            ))
        }
    }

    fun revealMariaWelcome(newChatSequence: Long) {
        _uiState.update { state ->
            if (state.newChatSequence != newChatSequence || !state.showMariaWelcome ||
                state.isLoadingChat || state.messages.any { it.role == "user" }
            ) state else state.copy(isMariaWelcomeRevealed = true)
        }
    }

    fun finishMariaWelcome(messageId: String) {
        val scope = currentSidebarScope()?.takeIf { it == conversationScope } ?: return
        val welcome = _uiState.value.mariaWelcome ?: return
        if (welcome.id != messageId || !welcome.paceMariaReply) return
        configStore.advanceMariaProgress(scope)
        _uiState.update { it.copy(mariaWelcome = welcome.copy(paceMariaReply = false)) }
    }

    fun setReplyQuote(quote: ChatReplyQuote?) {
        _uiState.update { it.copy(replyQuote = quote) }
    }

    fun updateInputText(text: String) {
        _uiState.update { it.copy(inputText = text) }
    }


    fun startDictation(context: Context) {
        val resources = context.resources
        val scope = currentSidebarScope()?.takeIf { it == conversationScope } ?: return
        if (stopDictationSignal != null || _uiState.value.isLoadingChat) return
        val local = LocalSpeech.enabled(context) || container.mariaEngine.uiState.value.isOffline
        if (!local && !dictationRecorder.start(viewModelScope, maxDurationMs = MAX_CHAT_DICTATION_MS)) {
            _uiState.update { it.copy(errorMessage = resources.getString(R.string.dictation_mic_error)) }
            return
        }

        val stopSignal = CompletableDeferred<Unit>()
        stopDictationSignal = stopSignal
        _uiState.update { it.copy(dictation = ChatDictationState.RECORDING, errorMessage = null) }
        dictationJob = viewModelScope.launch {
            try {
                val transcript = if (local) LocalSpeech.listen(context, stopSignal) else {
                    withTimeoutOrNull(MAX_CHAT_DICTATION_MS) { stopSignal.await() }
                    _uiState.update { it.copy(dictation = ChatDictationState.TRANSCRIBING) }
                    val wav = dictationRecorder.stopAndGetWav()
                    ensureActive()
                    if (currentSidebarScope() != scope) return@launch
                    wav?.let { repository.transcribeAudio(it).getOrThrow().text.trim() }
                }
                ensureActive()
                if (currentSidebarScope() != scope) return@launch
                _uiState.update { state ->
                    if (transcript.isNullOrEmpty()) {
                        state.copy(errorMessage = resources.getString(R.string.dictation_no_audio))
                    } else {
                        state.copy(inputText = appendDictation(state.inputText, transcript))
                    }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                if (currentSidebarScope() == scope) {
                    _uiState.update { it.copy(errorMessage = if (local) failure.message ?: "Offline speech unavailable."
                        else resources.getString(R.string.dictation_network_error)) }
                }
            } finally {
                if (stopDictationSignal === stopSignal) {
                    stopDictationSignal = null
                    dictationJob = null
                    _uiState.update { it.copy(dictation = ChatDictationState.IDLE) }
                }
            }
        }
    }

    fun stopDictation() {
        stopDictationSignal?.complete(Unit)
    }

    fun cancelDictation() {
        stopDictationSignal = null
        dictationJob?.cancel()
        dictationJob = null
        dictationRecorder.cancel()
        _uiState.update { it.copy(dictation = ChatDictationState.IDLE) }
    }

    override fun onCleared() {
        cancelDictation()
        super.onCleared()
    }

    fun setAttachedImage(uri: Uri?) {
        attachmentDraftJob?.cancel()
        _uiState.update { it.copy(attachedImageUri = uri, attachedFile = null, attachedGif = null, attachedGiphyGif = null, isLoadingAttachment = false) }
    }

    fun sendPickedGiphyGif(context: Context, id: String, title: String, onTurnFinished: () -> Unit) {
        if (!giphyIdPattern.matches(id) || !_uiState.value.canPickGif) return
        if (currentSidebarScope()?.takeIf { it == conversationScope } == null) return
        _uiState.update {
            it.copy(attachedGiphyGif = GiphyGifDraft(id, title), attachedGif = null, attachedFile = null, attachedImageUri = null)
        }
        sendMessage(context, onTurnFinished = onTurnFinished)
    }

    fun attachFiles(context: Context, uris: List<Uri>) {
        if (uris.isEmpty()) return
        val office = uris.size == 1 && context.contentResolver.getType(uris.first())?.contains("openxmlformats") == true
        if (uris.size == 1 && !office && !isStaffing(_uiState.value.inputText)) {
            attachFile(context, uris.first())
            return
        }
        loadAttachment("staffing files") {
            require(uris.size <= 400) { "Choose at most 400 staffing files." }
            val draft = ChatFile("${uris.size} staffing files", "", uris)
            return@loadAttachment { state: ChatUiState -> state.copy(attachedFile = draft) }
        }
    }

    fun attachFile(context: Context, uri: Uri) = loadAttachment("file") {
        val file = readChatFile(context.applicationContext, uri).copy(sources = listOf(uri))
        return@loadAttachment { state: ChatUiState -> state.copy(attachedFile = file) }
    }

    fun attachGif(context: Context, uri: Uri) = loadAttachment("GIF") {
        val gif = readChatGif(context.applicationContext, uri)
        return@loadAttachment { state: ChatUiState -> state.copy(attachedGif = gif) }
    }

    private fun loadAttachment(kind: String, load: suspend () -> (ChatUiState) -> ChatUiState) {
        val scope = currentSidebarScope() ?: return
        attachmentDraftJob?.cancel()
        _uiState.update { it.copy(isLoadingAttachment = true, errorMessage = null) }
        attachmentDraftJob = viewModelScope.launch {
            try {
                val applyDraft = load()
                ensureActive()
                if (currentSidebarScope() == scope) {
                    _uiState.update { applyDraft(it.copy(attachedGif = null, attachedGiphyGif = null, attachedFile = null, attachedImageUri = null, isLoadingAttachment = false)) }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                if (currentSidebarScope() == scope) {
                    val message = (error as? IllegalArgumentException)?.message ?: "Couldn’t open this $kind."
                    _uiState.update { it.copy(isLoadingAttachment = false, errorMessage = message) }
                }
            }
        }
    }

    fun setSelectedModel(modelId: String) {
        // Linked Claude supports text chat only. Keep it out of the shared voice preference.
        val selected = if (modelId == RearvyModelsCatalog.LINKED_CLAUDE) modelId else {
            configStore.setSelectedModel(modelId)
            configStore.selectedModel.value
        }
        _uiState.update { it.copy(selectedModel = selected) }
    }

    suspend fun getClaudeConnection() = repository.getClaudeConnection()

    fun restoreRearvyModel() {
        _uiState.update {
            if (it.selectedModel == RearvyModelsCatalog.LINKED_CLAUDE) {
                it.copy(selectedModel = configStore.selectedModel.value)
            } else it
        }
    }


    fun setThinkingMode(enabled: Boolean) {
        configStore.setThinkingMode(enabled)
    }

    fun clearNotices() {
        _uiState.update { it.copy(errorMessage = null, statusNotice = null) }
    }

    fun stopStreaming() {
        val run = backgroundAnswer
        val scope = currentSidebarScope()
        detachStream()
        if (run != null && scope != null) viewModelScope.launch {
            try {
                container.apiClient.cancelAnswer(run)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (currentSidebarScope() == scope) _uiState.update {
                    it.copy(statusNotice = "Could not confirm cancellation. The answer may still appear in history.")
                }
            }
        }
    }

    private fun detachStream() {
        backgroundAnswer = null
        streamJob?.cancel()
        streamJob = null
        _uiState.update { state ->
            state.copy(
                isStreaming = false,
                messages = state.messages.filterNot { it.isStreaming && it.text.isBlank() && it.tools.isEmpty() }
                    .map { if (it.isStreaming) it.copy(isStreaming = false, paceMariaReply = false) else it }
            )
        }
    }

    fun finishMariaReplyPresentation(messageId: String) {
        _uiState.update { state ->
            val latest = state.messages.lastOrNull() ?: return@update state
            if (latest.id != messageId || latest.isStreaming || !latest.paceMariaReply) return@update state
            state.copy(messages = state.messages.dropLast(1) + latest.copy(paceMariaReply = false))
        }
    }

    fun sendMessage(
        context: Context,
        overrideText: String? = null,
        onTurnFinished: (() -> Unit)? = null
    ) {
        val state = _uiState.value
        if (state.isStreaming || state.isLoadingChat || state.dictation != ChatDictationState.IDLE ||
            (overrideText == null && state.isLoadingAttachment)
        ) return

        val promptText = (overrideText ?: state.inputText).trim()
        val fileDraft = if (overrideText == null) state.attachedFile else null
        val imageUri = if (overrideText == null) state.attachedImageUri else null
        val gif = if (overrideText == null) state.attachedGif else null
        val giphyGif = if (overrideText == null) state.attachedGiphyGif else null
        val giphyGifId = giphyGif?.id
        val replyQuote = if (overrideText == null) state.replyQuote else null
        if (promptText.isEmpty() && fileDraft == null && imageUri == null && gif == null && giphyGifId == null) return
        if (state.selectedModel == RearvyModelsCatalog.LINKED_CLAUDE &&
            (imageUri != null || gif != null || giphyGifId != null)
        ) {
            _uiState.update { it.copy(errorMessage = "Claude supports text chat. Choose a Rearvy model to send attachments.") }
            return
        }
        val scope = currentSidebarScope()?.takeIf { it == conversationScope } ?: return
        val progress = configStore.mariaProgress(scope)
        val familiarity = if (progress <= 0) MariaFamiliarity.NEW else MariaFamiliarity.fromProgress(progress)
        if (state.isMariaWelcomeRevealed) state.mariaWelcome?.let { finishMariaWelcome(it.id) }

        val effectiveText = if (promptText.isEmpty() && fileDraft != null) {
            "Summarize the attached file."
        } else if (promptText.isEmpty() && imageUri != null) {
            "Analyze this attached image."
        } else {
            promptText
        }

        val request = replyQuote?.withReply(effectiveText) ?: effectiveText
        val previousResult = state.messages.lastOrNull()?.let { staffingResult(it.text) }
        val staffing = gif == null && giphyGif == null && isStaffing(effectiveText, previousResult)
        if (!staffing && fileDraft?.text == "") {
            _uiState.update { it.copy(errorMessage = "Use /manpower with a staffing file or batch.") }
            return
        }
        var outgoing = if (staffing) "Private workspace request" else fileDraft?.withPrompt(request) ?: request
        if (fileDraft != null && outgoing.length > 12_000) {
            _uiState.update { it.copy(errorMessage = "Shorten the file or message to fit the chat limit.") }
            return
        }
        val userMsg = ChatMessageUi(
            id = "user-${UUID.randomUUID()}",
            role = "user",
            text = if (staffing) "Private workspace request" else if (fileDraft == null) effectiveText else "$effectiveText\n\n📎 ${fileDraft.name}",
            gifDataUrl = gif,
            giphyGifId = giphyGifId,
            createdAt = Instant.now(),
            replyQuote = replyQuote
        )
        val assistantMsgId = "assistant-${UUID.randomUUID()}"
        val placeholderAssistant = ChatMessageUi(
            id = assistantMsgId,
            role = "assistant",
            text = "",
            isStreaming = true,
            paceMariaReply = true
        )

        val historyMessages = state.messages
            .filter { (it.text.isNotBlank() || it.replyQuote != null || it.giphyGifId != null || it.gifDataUrl != null) &&
                (it.role == "user" || it.role == "assistant") }
            .takeLast(14)
        val historyPairs = historyMessages.map {
            val text = it.text.ifEmpty { if (it.giphyGifId != null || it.gifDataUrl != null) "Sent a GIF." else "" }
            it.role to (it.replyQuote?.withReply(text) ?: text)
        }
        val historyReactions = historyMessages.map { it.userReaction }

        _uiState.update {
            it.copy(
                messages = it.messages + userMsg + placeholderAssistant,
                inputText = if (overrideText == null) "" else it.inputText,
                attachedFile = if (overrideText == null) null else it.attachedFile,
                attachedImageUri = if (overrideText == null) null else it.attachedImageUri,
                attachedGif = if (overrideText == null) null else it.attachedGif,
                attachedGiphyGif = if (overrideText == null) null else it.attachedGiphyGif,
                replyQuote = if (overrideText == null) null else it.replyQuote,
                isStreaming = true,
                errorMessage = null
            )
        }

        backgroundAnswer = null
        streamJob = viewModelScope.launch {
            if (staffing) {
                try {
                    outgoing = runStaffing(context.applicationContext, container.apiClient, effectiveText, previousResult,
                        fileDraft?.sources ?: listOfNotNull(imageUri)) { label ->
                        _uiState.update { current -> current.copy(messages = current.messages.map {
                            if (it.id == assistantMsgId) it.copy(text = label) else it
                        }) }
                    }
                    if (currentSidebarScope() != scope) return@launch
                    // The API has committed the review even if the following chat stream fails.
                    val savedReview = Regex("""(?:/(?:manpower|staffing)\s+)?confirm(?:\s+([\w-]+))?""", RegexOption.IGNORE_CASE)
                        .matchEntire(effectiveText.trim())?.let { it.groups[1]?.value ?: previousResult }
                    _uiState.update { current -> current.copy(messages = current.messages.map {
                        when {
                            it.id == assistantMsgId -> it.copy(text = "", paceMariaReply = false)
                            savedReview != null && staffingResult(it.text) == savedReview -> it.copy(staffingReviewSaved = true)
                            else -> it
                        }
                    }) }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    if (currentSidebarScope() == scope) _uiState.update { current ->
                        current.copy(isStreaming = false, errorMessage = e.message ?: "Staffing unavailable.",
                            inputText = promptText, attachedFile = fileDraft, attachedImageUri = imageUri,
                            messages = current.messages.filterNot { it.id == assistantMsgId || it.id == userMsg.id })
                    }
                    onTurnFinished?.invoke()
                    return@launch
                }
            }
            if (!staffing && overrideText == null && fileDraft == null && requestsMotion(effectiveText)) {
                val seconds = motionDuration(effectiveText)
                fun finishMotion(text: String, file: java.io.File? = null) {
                    if (currentSidebarScope() != scope) return
                    _uiState.update { current ->
                        current.copy(isStreaming = false, messages = current.messages.map { message ->
                            if (message.id != assistantMsgId) message else message.copy(
                                text = text, isStreaming = false, paceMariaReply = false, localVideo = file
                            )
                        })
                    }
                    onTurnFinished?.invoke()
                }
                when {
                    imageUri != null || gif != null || giphyGifId != null ->
                        finishMotion("Android can render a silent motion graphic from text. Use the web motion editor to include footage or images.")
                    seconds !in 3..60 ->
                        finishMotion("Choose a length from 3 to 60 seconds for a silent animated MP4 on Android.")
                    else -> try {
                        val cards = withTimeout(45_000) {
                            val raw = StringBuilder()
                            repository.streamChat(
                                chatId = null, projectId = null, history = historyPairs.takeLast(4),
                                userMessage = """
                                    Design a silent kinetic typography clip for the following brief.
                                    Return ONLY a JSON array of ${(seconds / 3).coerceIn(3, 6)} objects.
                                    Each object has exactly three strings: title (1-32 characters), detail (1-60 characters)
                                    and graphic (one of orbit, chart, check, play). Vary graphics. Use short, specific
                                    on-screen copy in the requested language. No stage directions, invented claims,
                                    markdown or dialogue. Brief: ${replyQuote?.withReply(effectiveText) ?: effectiveText}
                                """.trimIndent(),
                                aiModel = state.selectedModel, permissionMode = RearvyConfigStore.DEFAULT_PERMISSION_MODE,
                                thinkingMode = false, surface = "maria-motion"
                            ).collect { event ->
                                when (event) {
                                    is ChatStreamEvent.TextDelta -> {
                                        raw.append(event.delta)
                                        require(raw.length <= 4096)
                                    }
                                    is ChatStreamEvent.Error -> error("Motion planning failed")
                                    else -> Unit
                                }
                            }
                            decodeMotionCards(raw.toString())
                        }
                        val wide = Regex("16:9|landscape|horizontal", RegexOption.IGNORE_CASE).containsMatchIn(effectiveText)
                        val file = renderMotion(context.applicationContext.cacheDir, cards, seconds, wide)
                        finishMotion("Silent motion graphic · ${seconds}s · Save the MP4 to keep it.", file)
                    } catch (_: TimeoutCancellationException) {
                        ensureActive()
                        finishMotion("The video timed out. Try a shorter clip.")
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (failure: Exception) {
                        android.util.Log.w("RearvyMotion", "Video failed: ${failure.javaClass.simpleName}")
                        finishMotion("I couldn’t render an MP4. Try again with a short description and a title.")
                    }
                }
                return@launch
            }
            val phoneCommand = if (!staffing && fileDraft == null && imageUri == null && gif == null && giphyGifId == null) {
                parsePhoneCommand(effectiveText)
            } else null
            if (phoneCommand is PhoneCommand.Call) {
                val previous = pendingCall
                val approvalId = "phone-call-$assistantMsgId"
                pendingCall = PendingCall(approvalId, scope, effectiveText)
                _uiState.update { current ->
                    current.copy(isStreaming = false, messages = current.messages.map { message ->
                        if (message.id == assistantMsgId) {
                            message.copy(isStreaming = false, paceMariaReply = false, tools = listOf(
                                ToolCallUi(
                                    toolCallId = approvalId,
                                    toolName = "Phone call",
                                    inputSummary = phoneCommand.target,
                                    isPendingApproval = true,
                                    question = "Call ${phoneCommand.target}?",
                                    status = "awaiting_user"
                                )
                            ))
                        } else {
                            message.copy(tools = message.tools.map { tool ->
                                if (tool.toolCallId == previous?.id) tool.copy(
                                    isPendingApproval = false, status = "superseded"
                                ) else tool
                            })
                        }
                    })
                }
                onTurnFinished?.invoke()
                return@launch
            }
            val phoneResult = if (phoneCommand != null) {
                PhoneControls(context.applicationContext).handle(effectiveText) ?: "Phone command was not recognized."
            } else if (!staffing && fileDraft == null && imageUri == null && gif == null && giphyGifId == null && overrideText == null) {
                container.authManager.currentUser.value?.uid?.let { uid ->
                    ScreenTaskService.handleGoal(uid, effectiveText) { isActive && currentSidebarScope() == scope }
                }
            } else null
            if (phoneResult != null) {
                _uiState.update { current -> current.copy(isStreaming = false,
                    messages = current.messages.map { message -> if (message.id == assistantMsgId)
                        message.copy(text = phoneResult, isStreaming = false) else message }) }
                onTurnFinished?.invoke()
                return@launch
            }
            val hostedGif = gif != null && configStore.baseUrl.value == RearvyConfigStore.PROD_URL
            val imageDataUrl = if (staffing) null else if (hostedGif) chatGifPreview(gif) else gif ?: imageUri?.let {
                ImageUtils.encodeUriToJpegDataUrl(context, it)?.dataUrl
            }

            var receivedStart = false
            val owner = coroutineContext[Job]
            repository.streamChat(
                chatId = state.activeChatId,
                projectId = state.activeProjectId,
                history = historyPairs,
                userMessage = outgoing.ifEmpty {
                    if (giphyGifId != null || hostedGif) "Sent a GIF." else ""
                },
                aiModel = state.selectedModel,
                permissionMode = RearvyConfigStore.DEFAULT_PERMISSION_MODE,
                thinkingMode = state.thinkingMode,
                imageBase64DataUrl = imageDataUrl,
                surface = "maria-chat",
                latestUserMessageId = userMsg.id,
                giphyGifId = giphyGifId,
                giphyGifOnly = effectiveText.isEmpty() && replyQuote == null,
                giphyGifTitle = giphyGif?.title,
                mariaFamiliarity = familiarity.wireValue,
                historyReactions = historyReactions,
                onBackgroundAnswer = { id ->
                    viewModelScope.launch {
                        if (streamJob === owner && owner?.isActive == true && currentSidebarScope() == scope) {
                            backgroundAnswer = id
                        }
                    }
                }
            ).collect { event ->
                when (event) {
                    is ChatStreamEvent.Started -> {
                        receivedStart = true
                        val resolvedChatId = event.chatId
                        val edgeUserSavedId = if (resolvedChatId?.startsWith("edge_") == true && !event.messageId.isNullOrBlank()) {
                            "${event.messageId}-user"
                        } else null
                        _uiState.update { current ->
                            current.copy(
                                activeChatId = resolvedChatId ?: current.activeChatId,
                                messages = current.messages.map { message ->
                                    when {
                                        message.id == assistantMsgId && !event.messageId.isNullOrBlank() ->
                                            message.copy(savedId = event.messageId)
                                        message.id == userMsg.id && edgeUserSavedId != null ->
                                            message.copy(savedId = edgeUserSavedId)
                                        else -> message
                                    }
                                }
                            )
                        }
                    }
                    is ChatStreamEvent.TextDelta -> {
                        _uiState.update { cur ->
                            cur.copy(
                                messages = cur.messages.map { m ->
                                    if (m.id == assistantMsgId) {
                                        m.copy(text = m.text + event.delta)
                                    } else m
                                }
                            )
                        }
                    }
                    is ChatStreamEvent.UserReaction -> {
                        val targetId = event.userMessageId?.takeIf { it.isNotBlank() } ?: userMsg.id
                        _uiState.update { cur ->
                            cur.copy(
                                messages = cur.messages.map { m ->
                                    if (m.id == targetId || m.savedId == targetId) {
                                        m.copy(assistantReaction = event.reaction)
                                    } else m
                                }
                            )
                        }
                    }
                    is ChatStreamEvent.ToolInput -> {
                        val inputObj = event.input as? JsonObject
                        val question = (inputObj?.get("question") as? JsonPrimitive)?.content
                        val opts = (inputObj?.get("options") as? JsonArray)
                            ?.mapNotNull { (it as? JsonPrimitive)?.content }
                            ?: emptyList()
                        val needsApproval = event.toolName.contains("ask", ignoreCase = true) ||
                            event.toolName.contains("approve", ignoreCase = true) ||
                            question != null
                        val tool = ToolCallUi(
                            toolCallId = event.toolCallId,
                            toolName = event.toolName,
                            inputSummary = event.input?.toString()?.take(200).orEmpty(),
                            isPendingApproval = needsApproval,
                            question = question,
                            options = opts,
                            status = if (needsApproval) "awaiting_user" else "running"
                        )
                        _uiState.update { cur ->
                            cur.copy(
                                messages = cur.messages.map { m ->
                                    if (m.id == assistantMsgId) {
                                        val updated = m.tools.filterNot { it.toolCallId == tool.toolCallId } + tool
                                        m.copy(tools = updated)
                                    } else m
                                }
                            )
                        }
                    }
                    is ChatStreamEvent.ToolOutput -> {
                        val summary = event.output?.toString()?.take(240)
                        _uiState.update { cur ->
                            cur.copy(
                                messages = cur.messages.map { m ->
                                    if (m.id == assistantMsgId) {
                                        m.copy(
                                            tools = m.tools.map { t ->
                                                if (t.toolCallId == event.toolCallId) {
                                                    t.copy(
                                                        outputSummary = summary,
                                                        content = decodeChatToolContent(t.toolName, event.output),
                                                        isPendingApproval = false,
                                                        status = "done"
                                                    )
                                                } else t
                                            }
                                        )
                                    } else m
                                }
                            )
                        }
                    }
                    is ChatStreamEvent.Error -> {
                        val restoreDraft = (fileDraft != null || gif != null || giphyGifId != null) && !receivedStart
                        _uiState.update { cur ->
                            val canRestoreAttachment = restoreDraft &&
                                cur.attachedGif == null && cur.attachedGiphyGif == null &&
                                cur.attachedFile == null && cur.attachedImageUri == null && !cur.isLoadingAttachment
                            cur.copy(
                                isStreaming = false,
                                errorMessage = event.message,
                                attachedFile = if (canRestoreAttachment) fileDraft else cur.attachedFile,
                                attachedGif = if (canRestoreAttachment) gif else cur.attachedGif,
                                attachedGiphyGif = if (canRestoreAttachment) giphyGif else cur.attachedGiphyGif,
                                inputText = if (canRestoreAttachment && cur.inputText.isEmpty()) promptText else cur.inputText,
                                replyQuote = cur.replyQuote ?: replyQuote.takeIf { canRestoreAttachment },
                                messages = if (canRestoreAttachment) {
                                    cur.messages.filterNot { it.id == userMsg.id || it.id == assistantMsgId }
                                } else cur.messages.mapNotNull { m ->
                                    if (m.id == assistantMsgId) m.afterStreamFailure() else m
                                }
                            )
                        }
                    }
                    is ChatStreamEvent.Finished -> {
                        val current = _uiState.value
                        val responded = current.messages.lastOrNull()?.let {
                            it.id == assistantMsgId && (it.text.isNotBlank() || it.tools.isNotEmpty())
                        } == true
                        if (responded && current.isStreaming && currentSidebarScope() == scope) {
                            configStore.advanceMariaProgress(scope, completedTurn = true)
                        }
                        val resolvedChatId = event.chatId ?: _uiState.value.activeChatId
                        resolvedChatId?.let(recentChats::invalidate)
                        // Avoid querying the entire workspace after every follow-up.
                        val knownChat = resolvedChatId != null && current.sidebarScope == scope &&
                            current.chats.any { it.id == resolvedChatId }
                        val updated = java.time.Instant.now().toString()
                        _uiState.update { cur ->
                            cur.copy(
                                activeChatId = resolvedChatId,
                                chats = if (knownChat && cur.sidebarScope == scope)
                                    cur.chats.afterSavedReply(resolvedChatId, updated) else cur.chats,
                                isStreaming = false,
                                messages = cur.messages.mapNotNull { m ->
                                    when {
                                        m.id != assistantMsgId -> m
                                        m.text.isBlank() && m.tools.isEmpty() -> null
                                        else -> m.copy(isStreaming = false, voiceNote = event.voiceNote)
                                    }
                                }
                            )
                        }
                        if (!knownChat || current.chatHistoryUnavailable) loadSidebarData()
                        onTurnFinished?.invoke()
                    }
                }
            }

            // Ensure streaming flag resets even if SSE stream closed quietly without explicit finish frame
            _uiState.update { cur ->
                if (!cur.isStreaming) cur else cur.copy(
                    isStreaming = false,
                    messages = cur.messages.map { it.copy(isStreaming = false) }
                )
            }
        }
    }

    suspend fun getMarketCandles(symbol: String, resolution: String) =
        repository.getMarketCandles(symbol, resolution)

    suspend fun loadVoiceNote(chatId: String, messageId: String) = repository.loadVoiceNote(chatId, messageId)

    fun reactToMessage(messageId: String, reaction: String?) {
        _uiState.value.activeChatId?.let(recentChats::invalidate)
        _uiState.update { cur ->
            cur.copy(
                messages = cur.messages.map { m ->
                    if (m.id == messageId || m.savedId == messageId) {
                        m.copy(userReaction = reaction)
                    } else m
                }
            )
        }
        val chatId = _uiState.value.activeChatId ?: return
        viewModelScope.launch {
            repository.reactToMessage(chatId, messageId, reaction)
        }
    }

    fun respondToToolApproval(
        context: Context,
        toolCallId: String,
        decisionText: String,
        onTurnFinished: (() -> Unit)? = null
    ) {
        if (toolCallId.startsWith("phone-call-")) {
            val call = pendingCall?.takeIf { it.id == toolCallId && it.scope == currentSidebarScope() } ?: return
            val state = _uiState.value
            val messageId = state.messages.firstOrNull { message ->
                message.tools.any { it.toolCallId == call.id && it.isPendingApproval }
            }?.id ?: return
            if (state.isStreaming || state.isLoadingChat) return
            pendingCall = null
            val approved = decisionText == "Approved. Proceed."
            _uiState.update { current ->
                current.copy(messages = current.messages.map { message ->
                    if (message.id == messageId) message.copy(
                        text = if (approved) "Starting call…" else "Call cancelled.",
                        tools = emptyList()
                    ) else message
                })
            }
            if (approved) viewModelScope.launch {
                if (currentSidebarScope() != call.scope) return@launch
                val result = PhoneControls(context.applicationContext).handle(call.command)
                    ?: "Could not start the call."
                _uiState.update { current ->
                    current.copy(messages = current.messages.map { message ->
                        if (message.id == messageId) message.copy(text = result) else message
                    })
                }
                onTurnFinished?.invoke()
            }
            return
        }
        _uiState.update { cur ->
            cur.copy(
                messages = cur.messages.map { m ->
                    m.copy(
                        tools = m.tools.map { t ->
                            if (t.toolCallId == toolCallId) {
                                t.copy(isPendingApproval = false, status = "responded")
                            } else t
                        }
                    )
                }
            )
        }
        sendMessage(context, overrideText = decisionText, onTurnFinished = onTurnFinished)
    }

    fun pinChat(chatId: String, pinned: Boolean) {
        viewModelScope.launch {
            repository.updateChat(chatId, isPinned = pinned).onSuccess {
                _uiState.update { cur ->
                    cur.copy(
                        chats = cur.chats.map { c ->
                            if (c.id == chatId) c.copy(is_pinned = pinned) else c
                        }
                    )
                }
            }
        }
    }

    fun renameChat(chatId: String, title: String) {
        if (title.isBlank()) return
        viewModelScope.launch {
            repository.updateChat(chatId, title = title.trim()).onSuccess {
                recentChats.invalidate(chatId)
                _uiState.update { cur ->
                    cur.copy(
                        activeChatTitle = if (cur.activeChatId == chatId) title.trim() else cur.activeChatTitle,
                        chats = cur.chats.map { c ->
                            if (c.id == chatId) c.copy(title = title.trim()) else c
                        }
                    )
                }
            }
        }
    }

    fun deleteChat(chatId: String) {
        viewModelScope.launch {
            repository.deleteChat(chatId).onSuccess {
                recentChats.invalidate(chatId)
                _uiState.update { cur ->
                    val remaining = cur.chats.filterNot { it.id == chatId }
                    if (cur.activeChatId == chatId) {
                        cur.copy(
                            chats = remaining,
                            activeChatId = null,
                            messages = emptyList(),
                            showMariaWelcome = true,
                            mariaWelcome = null,
                            isMariaWelcomeRevealed = false,
                            newChatSequence = cur.newChatSequence + 1,
                            replyQuote = null
                        )
                    } else {
                        cur.copy(chats = remaining)
                    }
                }
                currentSidebarScope()?.let(::prepareMariaWelcome)
            }
        }
    }

    fun createProject(name: String, description: String?) {
        if (name.isBlank()) return
        val owner = currentSidebarScope() ?: return
        val previous = _uiState.value
        viewModelScope.launch {
            repository.createProject(name.trim(), description?.trim())
                .onSuccess { project ->
                    if (currentSidebarScope() != owner) return@onSuccess
                    _uiState.update {
                        it.copy(
                            projects = listOf(project) + it.projects.filterNot { p -> p.id == project.id },
                            statusNotice = "Project '${project.name}' created."
                        )
                    }
                    val current = _uiState.value
                    if (current.activeChatId == previous.activeChatId &&
                        current.newChatSequence == previous.newChatSequence) {
                        startNewChat(project.id)
                    }
                }
                .onFailure { err ->
                    if (err is CancellationException || currentSidebarScope() != owner) return@onFailure
                    _uiState.update { it.copy(errorMessage = err.message) }
                }
        }
    }

    fun searchKnowledge(query: String) {
        val term = query.trim()
        val owner = currentSidebarScope() ?: return
        val project = _uiState.value.activeProjectId
        if (term.isEmpty()) return
        knowledgeJob?.cancel()
        knowledgeJob = viewModelScope.launch {
            _uiState.update { it.copy(isSearchingKnowledge = true, knowledgeMatches = emptyList(), completedKnowledgeQuery = null) }
            val result = repository.searchKnowledge(term, project)
            if (!isActive || currentSidebarScope() != owner || _uiState.value.activeProjectId != project) return@launch
            _uiState.update {
                it.copy(
                    isSearchingKnowledge = false,
                    knowledgeMatches = result.getOrDefault(emptyList()),
                    completedKnowledgeQuery = term.takeIf { result.isSuccess },
                    errorMessage = result.exceptionOrNull()?.message ?: it.errorMessage
                )
            }
        }
    }

    fun ingestKnowledge(title: String, text: String) {
        if (title.isBlank() || text.isBlank()) return
        viewModelScope.launch {
            repository.ingestKnowledge(title.trim(), text.trim(), _uiState.value.activeProjectId)
                .onSuccess {
                    _uiState.update { it.copy(statusNotice = "Added '$title' to Knowledge Base.") }
                    loadSidebarData()
                }
                .onFailure { err ->
                    _uiState.update { it.copy(errorMessage = err.message) }
                }
        }
    }

    fun saveMemory(content: String) {
        if (content.isBlank()) return
        viewModelScope.launch {
            repository.saveMemory(content.trim(), _uiState.value.activeProjectId)
                .onSuccess {
                    _uiState.update { it.copy(statusNotice = "Saved to Rearvy Memory.") }
                }
                .onFailure { err ->
                    _uiState.update { it.copy(errorMessage = err.message) }
                }
        }
    }

    class Factory(private val container: AppContainer) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return ChatViewModel(container) as T
        }
    }
}

internal fun appendDictation(draft: String, transcript: String): String {
    if (draft.isEmpty() || draft.last().isWhitespace()) return draft + transcript
    return "$draft $transcript"
}
