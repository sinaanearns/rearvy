package com.rearvy.android.viewmodel

import android.content.Context
import android.content.res.Resources
import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.rearvy.android.AppContainer
import com.rearvy.android.R
import com.rearvy.android.data.config.RearvyConfigStore
import com.rearvy.android.data.model.ChatMessageUi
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
import com.rearvy.android.service.ScreenTaskService
import com.rearvy.android.service.PhoneCommand
import com.rearvy.android.util.chatGifPreview
import com.rearvy.android.service.parsePhoneCommand
import com.rearvy.android.util.ImageUtils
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
    val attachedImageUri: Uri? = null,
    val attachedGif: String? = null,
    val attachedGiphyGif: GiphyGifDraft? = null,
    val isLoadingGif: Boolean = false,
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
        get() = !isStreaming && !isLoadingChat && !isLoadingGif && dictation == ChatDictationState.IDLE
}

class ChatViewModel(private val container: AppContainer) : ViewModel() {

    private data class PendingCall(val id: String, val scope: String, val command: String)

    private var pendingCall: PendingCall? = null
    private val repository = container.repository
    private val configStore = container.configStore
    private var streamJob: Job? = null
    private var knowledgeJob: Job? = null
    private var sidebarJob: Job? = null
    private var chatLoadJob: Job? = null
    private var gifDraftJob: Job? = null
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
                    pendingCall = null
                    checkedHistoryScope = null
                    streamJob?.cancel()
                    sidebarJob?.cancel()
                    knowledgeJob?.cancel()
                    chatLoadJob?.cancel()
                    gifDraftJob?.cancel()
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
        stopStreaming()
        knowledgeJob?.cancel()
        chatLoadJob?.cancel()
        gifDraftJob?.cancel()
        val scope = currentSidebarScope()
        chatLoadJob = viewModelScope.launch {
            _uiState.update {
                it.copy(
                    knowledgeMatches = emptyList(),
                    completedKnowledgeQuery = null,
                    isSearchingKnowledge = false,
                    activeChatId = chatId,
                    showMariaWelcome = false,
                    mariaWelcome = null,
                    isMariaWelcomeRevealed = false,
                    replyQuote = null,
                    isLoadingChat = true,
                    attachedGif = null,
                    attachedGiphyGif = null,
                    isLoadingGif = false,
                    errorMessage = null
                )
            }
            repository.getChatMessages(chatId)
                .onSuccess { (chat, msgs) ->
                    if (currentSidebarScope() != scope || _uiState.value.activeChatId != chatId) return@onSuccess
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
                    _uiState.update {
                        it.copy(
                            isLoadingChat = false,
                            errorMessage = err.message ?: "Failed to load conversation."
                        )
                    }
                }
        }
    }

    fun startNewChat(projectId: String? = null) {
        cancelDictation()
        stopStreaming()
        knowledgeJob?.cancel()
        chatLoadJob?.cancel()
        gifDraftJob?.cancel()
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
                attachedGif = null,
                attachedGiphyGif = null,
                isLoadingGif = false,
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

    suspend fun chatEmployees() = repository.getCoworkers().getOrThrow().coworkers

    fun startDictation(resources: Resources) {
        val scope = currentSidebarScope()?.takeIf { it == conversationScope } ?: return
        if (stopDictationSignal != null || _uiState.value.isLoadingChat) return
        if (!dictationRecorder.start(viewModelScope, maxDurationMs = MAX_CHAT_DICTATION_MS)) {
            _uiState.update { it.copy(errorMessage = resources.getString(R.string.dictation_mic_error)) }
            return
        }

        val stopSignal = CompletableDeferred<Unit>()
        stopDictationSignal = stopSignal
        _uiState.update { it.copy(dictation = ChatDictationState.RECORDING, errorMessage = null) }
        dictationJob = viewModelScope.launch {
            try {
                withTimeoutOrNull(MAX_CHAT_DICTATION_MS) { stopSignal.await() }
                _uiState.update { it.copy(dictation = ChatDictationState.TRANSCRIBING) }
                val wav = dictationRecorder.stopAndGetWav()
                ensureActive()
                if (currentSidebarScope() != scope) return@launch

                val transcript = wav?.let { repository.transcribeAudio(it).getOrThrow().text.trim() }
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
            } catch (_: Exception) {
                if (currentSidebarScope() == scope) {
                    _uiState.update { it.copy(errorMessage = resources.getString(R.string.dictation_network_error)) }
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
        gifDraftJob?.cancel()
        _uiState.update { it.copy(attachedImageUri = uri, attachedGif = null, attachedGiphyGif = null, isLoadingGif = false) }
    }

    fun sendPickedGiphyGif(context: Context, id: String, title: String, onTurnFinished: () -> Unit) {
        if (!giphyIdPattern.matches(id) || !_uiState.value.canPickGif) return
        if (currentSidebarScope()?.takeIf { it == conversationScope } == null) return
        _uiState.update {
            it.copy(attachedGiphyGif = GiphyGifDraft(id, title), attachedGif = null, attachedImageUri = null)
        }
        sendMessage(context, onTurnFinished = onTurnFinished)
    }

    fun attachGif(context: Context, uri: Uri) {
        val scope = currentSidebarScope() ?: return
        gifDraftJob?.cancel()
        _uiState.update { it.copy(isLoadingGif = true, errorMessage = null) }
        gifDraftJob = viewModelScope.launch {
            try {
                val gif = readChatGif(context.applicationContext, uri)
                ensureActive()
                if (currentSidebarScope() == scope) {
                    _uiState.update { it.copy(attachedGif = gif, attachedGiphyGif = null, attachedImageUri = null, isLoadingGif = false) }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                if (currentSidebarScope() == scope) {
                    val message = (error as? IllegalArgumentException)?.message ?: "Couldn’t open this GIF."
                    _uiState.update { it.copy(isLoadingGif = false, errorMessage = message) }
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
            (overrideText == null && state.isLoadingGif)
        ) return

        val promptText = (overrideText ?: state.inputText).trim()
        val imageUri = if (overrideText == null) state.attachedImageUri else null
        val gif = if (overrideText == null) state.attachedGif else null
        val giphyGif = if (overrideText == null) state.attachedGiphyGif else null
        val giphyGifId = giphyGif?.id
        val replyQuote = if (overrideText == null) state.replyQuote else null
        if (promptText.isEmpty() && imageUri == null && gif == null && giphyGifId == null) return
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

        val effectiveText = if (promptText.isEmpty() && imageUri != null) {
            "Analyze this attached image."
        } else {
            promptText
        }

        val userMsg = ChatMessageUi(
            id = "user-${UUID.randomUUID()}",
            role = "user",
            text = effectiveText,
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

        val historyPairs = state.messages
            .filter { (it.text.isNotBlank() || it.replyQuote != null || it.giphyGifId != null || it.gifDataUrl != null) &&
                (it.role == "user" || it.role == "assistant") }
            .takeLast(14)
            .map {
                val text = it.text.ifEmpty { if (it.giphyGifId != null || it.gifDataUrl != null) "Sent a GIF." else "" }
                it.role to (it.replyQuote?.withReply(text) ?: text)
            }

        _uiState.update {
            it.copy(
                messages = it.messages + userMsg + placeholderAssistant,
                inputText = if (overrideText == null) "" else it.inputText,
                attachedImageUri = if (overrideText == null) null else it.attachedImageUri,
                attachedGif = if (overrideText == null) null else it.attachedGif,
                attachedGiphyGif = if (overrideText == null) null else it.attachedGiphyGif,
                replyQuote = if (overrideText == null) null else it.replyQuote,
                isStreaming = true,
                errorMessage = null
            )
        }

        streamJob = viewModelScope.launch {
            val phoneCommand = if (imageUri == null && gif == null && giphyGifId == null) {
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
            } else if (imageUri == null && gif == null && giphyGifId == null && overrideText == null) {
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
            val imageDataUrl = if (hostedGif && gif != null) chatGifPreview(gif) else gif ?: imageUri?.let {
                ImageUtils.encodeUriToJpegDataUrl(context, it)?.dataUrl
            }

            var receivedStart = false
            repository.streamChat(
                chatId = state.activeChatId,
                projectId = state.activeProjectId,
                history = historyPairs,
                userMessage = (replyQuote?.withReply(effectiveText) ?: effectiveText).ifEmpty {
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
                mariaFamiliarity = familiarity.wireValue
            ).collect { event ->
                when (event) {
                    is ChatStreamEvent.Started -> {
                        receivedStart = true
                        val resolvedChatId = event.chatId
                        _uiState.update { current ->
                            current.copy(
                                activeChatId = resolvedChatId ?: current.activeChatId,
                                messages = current.messages.map { message ->
                                    if (message.id == assistantMsgId && !event.messageId.isNullOrBlank()) {
                                        message.copy(savedId = event.messageId)
                                    } else message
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
                        val restoreGifDraft = (gif != null || giphyGifId != null) && !receivedStart
                        _uiState.update { cur ->
                            val canRestoreAttachment = restoreGifDraft &&
                                cur.attachedGif == null && cur.attachedGiphyGif == null &&
                                cur.attachedImageUri == null && !cur.isLoadingGif
                            cur.copy(
                                isStreaming = false,
                                errorMessage = event.message,
                                attachedGif = if (canRestoreAttachment) gif else cur.attachedGif,
                                attachedGiphyGif = if (canRestoreAttachment) giphyGif else cur.attachedGiphyGif,
                                inputText = if (canRestoreAttachment && cur.inputText.isEmpty()) promptText else cur.inputText,
                                replyQuote = cur.replyQuote ?: replyQuote.takeIf { canRestoreAttachment },
                                messages = if (canRestoreAttachment) {
                                    cur.messages.filterNot { it.id == userMsg.id || it.id == assistantMsgId }
                                } else cur.messages.map { m ->
                                    if (m.id == assistantMsgId) {
                                        m.copy(
                                            text = m.text.ifBlank { "Error: ${event.message}" },
                                            isStreaming = false,
                                            paceMariaReply = false
                                        )
                                    } else m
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
                        _uiState.update { cur ->
                            cur.copy(
                                activeChatId = resolvedChatId,
                                isStreaming = false,
                                messages = cur.messages.mapNotNull { m ->
                                    when {
                                        m.id != assistantMsgId -> m
                                        m.text.isBlank() && m.tools.isEmpty() -> null
                                        else -> m.copy(isStreaming = false)
                                    }
                                }
                            )
                        }
                        loadSidebarData()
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
