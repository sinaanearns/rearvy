package com.rearvy.android.ui.screens

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.pm.PackageManager
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Reply
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowDownward
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.GifBox
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import coil.compose.AsyncImage
import com.rearvy.android.R
import com.rearvy.android.data.config.RearvyConfigStore
import com.rearvy.android.data.model.ChatMessageUi
import com.rearvy.android.data.model.ChatToolContent
import com.rearvy.android.data.model.ClaudeConnection
import com.rearvy.android.data.model.MarketCandlesResponse
import com.rearvy.android.data.model.RearvyModelsCatalog
import com.rearvy.android.data.model.ToolCallUi
import com.rearvy.android.data.model.toReplyQuote
import com.rearvy.android.ui.theme.RearvyColors
import com.rearvy.android.viewmodel.AppUiState
import com.rearvy.android.viewmodel.ChatDictationState
import com.rearvy.android.viewmodel.ChatUiState
import com.rearvy.android.viewmodel.ChatViewModel
import com.rearvy.android.viewmodel.MariaUiState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val MariaIncomingBubbleColor = Color(0xFF191919)
private const val MARIA_WELCOME_DELAY_MS = 7_000L

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun ChatScreen(
    appState: AppUiState,
    chatState: ChatUiState,
    chatViewModel: ChatViewModel,
    onOpenKnowledge: () -> Unit,
    onRefreshUsageAndAlerts: () -> Unit,
    employeeWorkspace: (@Composable () -> Unit)? = null,
    mariaState: MariaUiState = MariaUiState(),
    onToggleCall: () -> Unit = {}
) {
    val context = LocalContext.current
    val composerFocus = remember { FocusRequester() }
    val keyboardController = LocalSoftwareKeyboardController.current
    val dictation = chatState.dictation
    val microphonePermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted && !mariaState.isVoiceSessionActive) {
            chatViewModel.startDictation(context.applicationContext.resources)
        } else if (!granted) {
            Toast.makeText(context, R.string.dictation_permission, Toast.LENGTH_SHORT).show()
        }
    }
    LifecycleStartEffect(chatViewModel) {
        onStopOrDispose { chatViewModel.cancelDictation() }
    }
    val replyToMessage: (ChatMessageUi) -> Unit = { message ->
        message.toReplyQuote()?.let { quote ->
            chatViewModel.setReplyQuote(quote)
            if (composerFocus.requestFocus()) keyboardController?.show()
        }
    }
    val listState = rememberLazyListState()
    val uiScope = rememberCoroutineScope()
    val savePdf = rememberChatPdfExporter()
    val openingConversation = chatState.showMariaWelcome && chatState.messages.none { it.role == "user" }
    val atLatest by remember(openingConversation) {
        derivedStateOf {
            if (openingConversation) !listState.canScrollForward else !listState.canScrollBackward
        }
    }

    var showModelSheet by remember { mutableStateOf(false) }
    var showComposerMenu by remember { mutableStateOf(false) }
    var showEmployees by remember { mutableStateOf(false) }
    var manageEmployees by remember { mutableStateOf(false) }
    if (manageEmployees && employeeWorkspace != null) {
        ModalBottomSheet(
            onDismissRequest = { manageEmployees = false },
            sheetState = androidx.compose.material3.rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = RearvyColors.Background
        ) { employeeWorkspace() }
    }

    var showGifPicker by remember { mutableStateOf(false) }
    val waitingForWelcome = openingConversation && !chatState.isLoadingChat && !chatState.isMariaWelcomeRevealed
    LaunchedEffect(waitingForWelcome, chatState.newChatSequence, appState.user?.uid, appState.baseUrl) {
        if (waitingForWelcome) {
            delay(MARIA_WELCOME_DELAY_MS)
            chatViewModel.revealMariaWelcome(chatState.newChatSequence)
        }
    }
    val transcriptMessages = rememberMariaTranscript(chatState.messages, chatViewModel::finishMariaReplyPresentation)
    val welcomeMessages = rememberMariaTranscript(
        listOfNotNull(chatState.mariaWelcome.takeIf { chatState.isMariaWelcomeRevealed }),
        chatViewModel::finishMariaWelcome,
        showFirstImmediately = true
    )

    val composerShape = RoundedCornerShape(20.dp)
    val hasDraft = chatState.inputText.isNotBlank() ||
        chatState.attachedImageUri != null || chatState.attachedGif != null || chatState.attachedGiphyGif != null
    val canSend = hasDraft && !chatState.isLoadingGif && !chatState.isLoadingChat && dictation == ChatDictationState.IDLE
    val reactions = remember(appState.baseUrl, appState.user?.uid) {
        appState.user?.uid?.let { ChatReactions(context, appState.baseUrl, it) }
    }

    val imagePicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetContent()
    ) { uri: Uri? ->
        if (uri != null) {
            if (context.contentResolver.getType(uri) == "image/gif") chatViewModel.attachGif(context, uri)
            else chatViewModel.setAttachedImage(uri)
        }
    }
    val dictationButton: @Composable () -> Unit = {
        val recording = dictation == ChatDictationState.RECORDING
        val transcribing = dictation == ChatDictationState.TRANSCRIBING
        val label = stringResource(
            when (dictation) {
                ChatDictationState.IDLE -> R.string.chat_dictation_start
                ChatDictationState.RECORDING -> R.string.chat_dictation_stop
                ChatDictationState.TRANSCRIBING -> R.string.dictation_processing
            }
        )
        Box(
            modifier = Modifier
                .size(36.dp)
                .clip(RoundedCornerShape(RearvyColors.RadiusMd))
                .background(RearvyColors.Muted.copy(alpha = 0.55f))
                .border(1.dp, RearvyColors.BorderSubtle, RoundedCornerShape(RearvyColors.RadiusMd))
                .semantics { contentDescription = label }
                .clickable(
                    enabled = !transcribing && !chatState.isLoadingChat && !mariaState.isVoiceSessionActive,
                    role = Role.Button
                ) {
                    when {
                        recording -> chatViewModel.stopDictation()
                        ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
                            PackageManager.PERMISSION_GRANTED -> chatViewModel.startDictation(context.applicationContext.resources)
                        else -> microphonePermission.launch(Manifest.permission.RECORD_AUDIO)
                    }
                },
            contentAlignment = Alignment.Center
        ) {
            if (transcribing) {
                CircularProgressIndicator(
                    modifier = Modifier.size(16.dp),
                    color = RearvyColors.TextMuted,
                    strokeWidth = 2.dp
                )
            } else {
                Icon(
                    imageVector = if (recording) Icons.Default.Stop else Icons.Default.Mic,
                    contentDescription = null,
                    tint = if (recording) RearvyColors.RedCritical else RearvyColors.TextPrimary.copy(alpha = 0.85f),
                    modifier = Modifier.size(19.dp)
                )
            }
        }
    }

    val sendButton: @Composable () -> Unit = {
        Box(
            modifier = Modifier
                .size(36.dp)
                .clip(RoundedCornerShape(RearvyColors.RadiusMd))
                .background(
                    if (canSend) RearvyColors.TextPrimary
                    else RearvyColors.TextPrimary.copy(alpha = 0.35f)
                )
                .clickable(enabled = canSend, role = Role.Button) {
                    chatViewModel.sendMessage(
                        context = context,
                        onTurnFinished = onRefreshUsageAndAlerts
                    )
                },
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = Icons.Default.ArrowUpward,
                contentDescription = "Send message",
                tint = RearvyColors.AuthInk,
                modifier = Modifier.size(17.dp)
            )
        }
    }

    LaunchedEffect(openingConversation, transcriptMessages.lastOrNull()?.id) {
        if (!openingConversation || chatState.messages.isEmpty()) {
            listState.scrollToItem(0)
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(RearvyColors.Background)
    ) {
        MariaChatHeader(
            appState = appState,
            mariaState = mariaState,
            onToggleCall = {
                chatViewModel.cancelDictation()
                onToggleCall()
            }
        )

        // Notice / Error banners
        chatState.errorMessage?.let { err ->
            Surface(
                color = RearvyColors.RedCritical.copy(alpha = 0.12f),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 6.dp),
                shape = RoundedCornerShape(RearvyColors.RadiusMd),
                border = BorderStroke(1.dp, RearvyColors.RedCritical.copy(alpha = 0.45f))
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(err, color = Color(0xFFFCA5A5), fontSize = 12.sp, modifier = Modifier.weight(1f))
                    IconButton(onClick = { chatViewModel.clearNotices() }, modifier = Modifier.size(22.dp)) {
                        Icon(Icons.Default.Close, contentDescription = "Dismiss", tint = Color(0xFFFCA5A5), modifier = Modifier.size(15.dp))
                    }
                }
            }
        }

        chatState.statusNotice?.let { note ->
            Surface(
                color = RearvyColors.EmeraldHealthy.copy(alpha = 0.12f),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 6.dp),
                shape = RoundedCornerShape(RearvyColors.RadiusMd),
                border = BorderStroke(1.dp, RearvyColors.EmeraldHealthy.copy(alpha = 0.45f))
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(note, color = RearvyColors.WorkerTeal, fontSize = 12.sp, modifier = Modifier.weight(1f))
                    IconButton(onClick = { chatViewModel.clearNotices() }, modifier = Modifier.size(22.dp)) {
                        Icon(Icons.Default.Close, contentDescription = "Dismiss", tint = RearvyColors.WorkerTeal, modifier = Modifier.size(15.dp))
                    }
                }
            }
        }

        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
        ) {
            if (chatState.isLoadingChat) {
                CircularProgressIndicator(
                    modifier = Modifier.align(Alignment.Center),
                    color = RearvyColors.TextPrimary
                )
            } else {
                val welcome: @Composable LazyItemScope.() -> Unit = {
                    ChatWelcome(
                        welcomeMessages = welcomeMessages,
                        reactions = reactions,
                        onReply = replyToMessage,
                        loadCandles = chatViewModel::getMarketCandles
                    )
                }
                LazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxSize().testTag("chat-transcript"),
                    // Appending a first message from Maria keeps the introduction at the start of the viewport.
                    reverseLayout = !openingConversation,
                    verticalArrangement = if (chatState.showMariaWelcome) Arrangement.Top else Arrangement.Bottom,
                    contentPadding = PaddingValues(14.dp),
                ) {
                    if (openingConversation) item(key = "maria-welcome", content = welcome)
                    val messages = if (openingConversation) transcriptMessages else transcriptMessages.asReversed()
                    itemsIndexed(messages, key = { _, message -> message.id }) { listIndex, msg ->
                        val index = if (openingConversation) listIndex else transcriptMessages.lastIndex - listIndex
                        val previous = transcriptMessages.getOrNull(index - 1)
                        val next = transcriptMessages.getOrNull(index + 1)
                        val date = chatLocalDate(msg.createdAt)
                        val startsDay = date != null && date != chatLocalDate(previous?.createdAt)
                        val startsGroup = startsDay || previous?.role != msg.role
                        val endsGroup = next?.role != msg.role || chatLocalDate(next.createdAt) != date
                        if (startsDay) msg.createdAt?.let { ChatDayDivider(it) }
                        Spacer(Modifier.height(if (startsGroup) 10.dp else 3.dp))
                        ChatMessageBubble(
                            message = msg,
                            onSavePdf = savePdf,
                            startsGroup = startsGroup,
                            endsGroup = endsGroup,
                            reactions = reactions,
                            onReply = replyToMessage,
                            loadCandles = chatViewModel::getMarketCandles,
                            onApproveTool = { callId, decision ->
                                chatViewModel.respondToToolApproval(
                                    context = context,
                                    toolCallId = callId,
                                    decisionText = decision,
                                    onTurnFinished = onRefreshUsageAndAlerts
                                )
                            }
                        )
                    }
                    if (chatState.showMariaWelcome && !openingConversation) {
                        item(key = "maria-welcome", content = welcome)
                    }
                }
                if (!atLatest) {
                    Surface(
                        color = RearvyColors.CardElevated,
                        shape = CircleShape,
                        border = BorderStroke(1.dp, RearvyColors.BorderSubtle),
                        modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 8.dp)
                    ) {
                        IconButton(onClick = {
                            uiScope.launch {
                                val latestIndex = if (openingConversation) transcriptMessages.size else 0
                                listState.animateScrollToItem(latestIndex)
                            }
                        }) {
                            Icon(Icons.Default.ArrowDownward, contentDescription = "Jump to latest message", tint = RearvyColors.TextPrimary)
                        }
                    }
                }
            }
        }

        Column(
            modifier = Modifier
                .align(Alignment.CenterHorizontally)
                .widthIn(max = 680.dp)
                .fillMaxWidth()
                .background(RearvyColors.Background)
                .imePadding()
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            chatState.replyQuote?.let { quote ->
                Surface(shape = RoundedCornerShape(RearvyColors.RadiusMd), color = RearvyColors.Muted) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(start = 12.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        ChatReplyExcerpt(quote, Modifier.weight(1f))
                        IconButton(onClick = { chatViewModel.setReplyQuote(null) }) {
                            Icon(Icons.Default.Close, contentDescription = "Cancel reply", tint = RearvyColors.TextPrimary)
                        }
                    }
                }
            }
            // Attachment preview
            chatState.attachedImageUri?.let { uri ->
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Box {
                        AsyncImage(
                            model = uri,
                            contentDescription = "preview",
                            modifier = Modifier
                                .size(60.dp)
                                .clip(RoundedCornerShape(RearvyColors.RadiusMd))
                                .border(1.dp, RearvyColors.BorderSubtle, RoundedCornerShape(RearvyColors.RadiusMd)),
                            contentScale = ContentScale.Crop
                        )
                        Box(
                            modifier = Modifier
                                .align(Alignment.TopEnd)
                                .size(18.dp)
                                .clip(RoundedCornerShape(RearvyColors.RadiusMd))
                                .background(RearvyColors.RedCritical)
                                .clickable { chatViewModel.setAttachedImage(null) },
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(Icons.Default.Close, contentDescription = "Remove", tint = Color.White, modifier = Modifier.size(12.dp))
                        }
                    }
                }
            }

            if (chatState.attachedGif != null || chatState.attachedGiphyGif != null) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val previewSize = Modifier.size(64.dp)
                    chatState.attachedGif?.let { AnimatedChatGif(it, previewSize) }
                    chatState.attachedGiphyGif?.let { GiphyChatGif(it.id, previewSize) }
                    IconButton(onClick = { chatViewModel.setAttachedImage(null) }) {
                        Icon(Icons.Default.Close, contentDescription = "Remove GIF", tint = RearvyColors.TextSecondary)
                    }
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                AssistChip(
                    onClick = { showModelSheet = true },
                    label = {
                        Text(
                            if (chatState.selectedModel == RearvyModelsCatalog.LINKED_CLAUDE) "Claude" else "Choose model",
                            maxLines = 1
                        )
                    }
                )
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(composerShape)
                    .background(Color.Black)
                    .border(1.dp, RearvyColors.BorderInput, composerShape)
                    .padding(horizontal = 4.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                val closeMenu = { showComposerMenu = false }
                Box {
                    IconButton(onClick = { showComposerMenu = true }, modifier = Modifier.size(44.dp)) {
                        Icon(Icons.Default.Add, contentDescription = "Chat tools", tint = RearvyColors.TextSecondary)
                    }
                    DropdownMenu(
                        expanded = showComposerMenu,
                        onDismissRequest = closeMenu,
                        modifier = Modifier.testTag("composer-menu"),
                        containerColor = RearvyColors.CardElevated
                    ) {
                        ComposerMenuItem("Attach image", onClose = closeMenu) { imagePicker.launch("image/*") }
                        ComposerMenuItem("Employees", onClose = closeMenu) { showEmployees = true }
                        for ((label, prefix) in chatToolShortcuts) {
                            ComposerMenuItem(label, onClose = closeMenu) {
                                chatViewModel.updateInputText(prefix + chatState.inputText)
                                if (composerFocus.requestFocus()) keyboardController?.show()
                            }
                        }
                        ComposerMenuItem("Remember", onClose = closeMenu, onClick = onOpenKnowledge)
                    }
                    if (showEmployees) {
                        var employees by remember { mutableStateOf<List<com.rearvy.android.data.model.Coworker>?>(null) }
                        var unavailable by remember { mutableStateOf(false) }
                        LaunchedEffect(chatViewModel) {
                            try {
                                employees = chatViewModel.chatEmployees()
                            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                                throw cancelled
                            } catch (_: Exception) {
                                unavailable = true
                            }
                        }
                        val close = { showEmployees = false }
                        fun insert(prefix: String) {
                            chatViewModel.updateInputText(prefix + chatState.inputText)
                            if (composerFocus.requestFocus()) keyboardController?.show()
                        }
                        DropdownMenu(expanded = true, onDismissRequest = close, containerColor = RearvyColors.CardElevated) {
                            val roster = employees.orEmpty()
                            if (roster.isEmpty()) {
                                val status = when {
                                    unavailable -> "Roster unavailable"
                                    employees == null -> "Loading…"
                                    else -> "No employees yet"
                                }
                                DropdownMenuItem(text = { Text(status) }, enabled = false, onClick = {})
                            }
                            for (employee in roster) {
                                val name = employee.name
                                val duplicate = roster.count { it.name.equals(name, ignoreCase = true) } > 1
                                val target = if (duplicate || ':' in name || '\n' in name || name.contains(" to ", true)) employee.id else name
                                ComposerMenuItem(if (duplicate) "$name · ${employee.id.take(8)}" else name, onClose = close) {
                                    insert("@$target: ")
                                }
                            }
                            if (employeeWorkspace != null) {
                                ComposerMenuItem("Manage employees", onClose = close) { manageEmployees = true }
                            }
                            ComposerMenuItem("Add employee", onClose = close) { insert("/hire ") }
                        }
                    }
                }

                Box(Modifier.weight(1f).padding(vertical = 8.dp, horizontal = 4.dp)) {
                    if (chatState.inputText.isEmpty()) {
                        Text(
                            text = when (dictation) {
                                ChatDictationState.IDLE -> "Message Maria…"
                                ChatDictationState.RECORDING -> stringResource(R.string.dictation_listening)
                                ChatDictationState.TRANSCRIBING -> stringResource(R.string.dictation_processing)
                            },
                            color = RearvyColors.TextMuted,
                            fontSize = 14.sp,
                            lineHeight = 20.sp
                        )
                    }
                    BasicTextField(
                        value = chatState.inputText,
                        onValueChange = chatViewModel::updateInputText,
                        textStyle = TextStyle(
                            color = RearvyColors.TextPrimary,
                            fontSize = 14.sp,
                            lineHeight = 20.sp
                        ),
                        cursorBrush = SolidColor(RearvyColors.TextPrimary),
                        maxLines = 5,
                        modifier = Modifier.fillMaxWidth().focusRequester(composerFocus)
                    )
                }
                IconButton(
                    onClick = { showGifPicker = true },
                    modifier = Modifier.size(44.dp),
                    enabled = chatState.canPickGif
                ) {
                    if (chatState.isLoadingGif) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(16.dp),
                            color = RearvyColors.TextMuted,
                            strokeWidth = 2.dp
                        )
                    } else {
                        Icon(Icons.Default.GifBox, contentDescription = "Choose GIF", tint = RearvyColors.TextSecondary)
                    }
                }
                dictationButton()
                if (chatState.isStreaming) {
                    IconButton(onClick = chatViewModel::stopStreaming, modifier = Modifier.size(44.dp)) {
                        Icon(Icons.Default.Stop, contentDescription = "Stop response", tint = RearvyColors.TextPrimary)
                    }
                } else if (hasDraft) {
                    sendButton()
                }
            }

            chatState.projects.firstOrNull { it.id == chatState.activeProjectId }?.name?.let { projectName ->
                Text(
                    projectName,
                    color = RearvyColors.TextMuted,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(horizontal = 8.dp)
                )
            }
        }
    }

    if (showGifPicker) {
        ChatGifPicker(
            onDismiss = { showGifPicker = false },
            onSelectGiphy = { gif ->
                showGifPicker = false
                chatViewModel.sendPickedGiphyGif(context, gif.id, gif.title, onRefreshUsageAndAlerts)
            }
        )
    }

    if (showModelSheet) {
        val lifecycle = LocalLifecycleOwner.current.lifecycle
        var claude by remember(appState.user?.uid, appState.baseUrl) { mutableStateOf<ClaudeConnection?>(null) }
        var checkingClaude by remember { mutableStateOf(true) }
        var browserError by remember { mutableStateOf<String?>(null) }
        LaunchedEffect(lifecycle, appState.user?.uid, appState.baseUrl) {
            lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                checkingClaude = true
                try {
                    claude = chatViewModel.getClaudeConnection()
                    if (claude?.linked == false) chatViewModel.restoreRearvyModel()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    claude = null
                } finally {
                    checkingClaude = false
                }
            }
        }
        ModalBottomSheet(
            onDismissRequest = { showModelSheet = false },
            containerColor = RearvyColors.Sidebar,
            contentColor = RearvyColors.TextPrimary
        ) {
            ChatModelPicker(
                selectedModel = chatState.selectedModel,
                freeAllowance = listOfNotNull(appState.dailyUsage, mariaState.dailyUsage)
                    .maxByOrNull { it.measuredAt ?: 0L }?.status == "limited",
                claude = claude,
                checkingClaude = checkingClaude,
                browserError = browserError,
                thinkingMode = chatState.thinkingMode,
                onSelect = { model ->
                    chatViewModel.setSelectedModel(model)
                    showModelSheet = false
                },
                onManageClaude = {
                    browserError = null
                    try {
                        CustomTabsIntent.Builder().build().launchUrl(
                            context,
                            Uri.parse("${RearvyConfigStore.PROD_URL}/connections/claude")
                        )
                    } catch (_: ActivityNotFoundException) {
                        browserError = "Open a browser to manage your Claude connection."
                    }
                },
                onOpenProvider = { url ->
                    browserError = null
                    try {
                        CustomTabsIntent.Builder().build().launchUrl(context, Uri.parse(url))
                    } catch (_: ActivityNotFoundException) {
                        browserError = "Install a browser to open this provider."
                    }
                },
                onToggleThinking = { chatViewModel.setThinkingMode(!chatState.thinkingMode) }
            )
        }
    }


}

/**
 * Verbatim match for website/src/components/chat/chat-templates.tsx.
 */
@Composable
private fun ComposerMenuItem(
    label: String,
    onClose: () -> Unit,
    onClick: () -> Unit
) {
    DropdownMenuItem(
        text = { Text(label) },
        onClick = {
            onClose()
            onClick()
        }
    )
}

@Composable
private fun ChatWelcome(
    welcomeMessages: List<ChatMessageUi>,
    reactions: ChatReactions?,
    onReply: (ChatMessageUi) -> Unit,
    loadCandles: suspend (String, String) -> MarketCandlesResponse
) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(3.dp)) {
        welcomeMessages.forEachIndexed { index, message ->
            key(message.id) {
                ChatMessageBubble(
                    message = message,
                    startsGroup = index == 0,
                    endsGroup = index == welcomeMessages.lastIndex,
                    reactions = reactions,
                    onReply = onReply,
                    loadCandles = loadCandles,
                    onApproveTool = { _, _ -> }
                )
            }
        }
    }
}

@Composable
private fun ChatMessageBubble(
    message: ChatMessageUi,
    onSavePdf: ((String) -> Unit)? = null,
    startsGroup: Boolean,
    endsGroup: Boolean,
    reactions: ChatReactions?,
    onReply: (ChatMessageUi) -> Unit,
    loadCandles: suspend (String, String) -> MarketCandlesResponse,
    onApproveTool: (String, String) -> Unit
) {
    val isUser = message.role == "user"
    val canReact = !message.isStreaming && (message.text.isNotBlank() ||
        message.gifDataUrl != null || message.giphyGifId != null || message.reactionGif != null)
    val canReply = canReact && (isUser || message.role == "assistant")
    val reply by rememberUpdatedState { onReply(message) }
    val haptics = LocalHapticFeedback.current
    var reaction by remember(reactions, message.savedId) { mutableStateOf(reactions?.get(message.savedId)) }
    var showReactions by remember { mutableStateOf(false) }
    var swipeOffset by remember { mutableFloatStateOf(0f) }
    val swipeToReply = if (canReply) Modifier.pointerInput(Unit) {
        val threshold = 48.dp.toPx()
        val limit = 64.dp.toPx()
        detectHorizontalDragGestures(
            onHorizontalDrag = { _, distance -> swipeOffset = (swipeOffset + distance).coerceIn(-limit, 0f) },
            onDragEnd = {
                val shouldReply = swipeOffset <= -threshold
                swipeOffset = 0f
                if (shouldReply) reply()
            },
            onDragCancel = { swipeOffset = 0f }
        )
    } else Modifier
    val holdToReact = if (canReact) Modifier
        .semantics(mergeDescendants = true) {
            onLongClick(label = "Show reactions") {
                showReactions = true
                true
            }
            if (canReply) {
                customActions = listOf(CustomAccessibilityAction("Reply") {
                    reply()
                    true
                })
            }
        }
        .focusable()
        .pointerInput(haptics) {
            detectTapGestures(onLongPress = {
                haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                showReactions = true
            })
        } else Modifier
    val toggleReaction: (ChatReaction) -> Unit = { chosen ->
        val updated = chosen.takeUnless { it == reaction }
        reactions?.set(message.savedId, updated)
        reaction = updated
    }
    val shape = RoundedCornerShape(
        topStart = if (!isUser && !startsGroup) 6.dp else 18.dp,
        topEnd = if (isUser && !startsGroup) 6.dp else 18.dp,
        bottomStart = if (!isUser && !endsGroup) 6.dp else 18.dp,
        bottomEnd = if (isUser && !endsGroup) 6.dp else 18.dp
    )
    Column(
        modifier = Modifier.fillMaxWidth().padding(start = if (isUser) 34.dp else 0.dp, end = if (isUser) 0.dp else 34.dp),
        horizontalAlignment = if (isUser) Alignment.End else Alignment.Start
    ) {
        Box {
            if (swipeOffset < 0f) {
                Icon(
                    Icons.AutoMirrored.Filled.Reply,
                    contentDescription = null,
                    tint = RearvyColors.TextSecondary,
                    modifier = Modifier.align(Alignment.CenterEnd).padding(end = 8.dp).size(18.dp)
                )
            }
            Surface(
                modifier = Modifier.widthIn(max = 360.dp)
                    .graphicsLayer { translationX = swipeOffset }
                    .padding(top = if (reaction == null) 0.dp else ChatReactionBadgeSize - 10.dp),
                shape = shape,
                color = if (isUser) RearvyColors.Muted else MariaIncomingBubbleColor
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    message.tools.forEach { tool ->
                        when (val content = tool.content) {
                            is ChatToolContent.MarketChart -> ChatMarketChart(content, loadCandles)
                            is ChatToolContent.Calendar -> ChatCalendarCard(content)
                            null -> ToolExecutionCard(tool = tool, onApprove = onApproveTool)
                        }
                    }
                    Column(
                        modifier = swipeToReply.then(holdToReact).padding(horizontal = 13.dp, vertical = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        message.replyQuote?.let { ChatReplyExcerpt(it) }
                        val gifModifier = Modifier.size(width = 192.dp, height = 144.dp)
                        message.gifDataUrl?.let { AnimatedChatGif(it, gifModifier) }
                        message.giphyGifId?.let { GiphyChatGif(it, gifModifier) }
                        message.reactionGif?.let { MariaChatReactionGif(it, message.savedId, gifModifier) }
                        if (message.text.isNotBlank()) {
                            Text(message.text, color = RearvyColors.TextPrimary, fontSize = 14.sp, lineHeight = 20.sp)
                            if (message.role == "assistant" && !message.isStreaming && onSavePdf != null) {
                                androidx.compose.material3.TextButton(onClick = { onSavePdf(message.text) }) {
                                    Text("Save PDF", color = RearvyColors.TextSecondary)
                                }
                            }
                        } else if (message.isStreaming) {
                            MariaTypingIndicator()
                        }
                    }
                }
            }
            reaction?.let { selected ->
                ChatReactionBadge(
                    selected,
                    Modifier.align(Alignment.TopEnd).graphicsLayer { translationX = swipeOffset }
                )
            }
            if (showReactions) {
                ChatReactionPicker(
                    reaction = reaction,
                    alignToEnd = isUser,
                    onDismiss = { showReactions = false },
                    onSelect = { choice ->
                        toggleReaction(choice)
                        showReactions = false
                    }
                )
            }
        }
    }
}

@Composable
private fun ToolExecutionCard(
    tool: ToolCallUi,
    onApprove: (String, String) -> Unit
) {
    Surface(
        shape = RoundedCornerShape(RearvyColors.RadiusMd),
        color = RearvyColors.Background,
        border = BorderStroke(
            1.dp,
            if (tool.isPendingApproval) RearvyColors.AmberWarning.copy(alpha = 0.7f) else RearvyColors.BorderSubtle
        )
    ) {
        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = tool.toolName,
                    color = RearvyColors.TextPrimary,
                    fontSize = 12.sp,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.SemiBold
                )
                Text(
                    text = tool.status.uppercase(),
                    color = if (tool.isPendingApproval) RearvyColors.AmberWarning else RearvyColors.TextMuted,
                    fontSize = 10.sp
                )
            }
            tool.question?.let { q ->
                Text(q, color = RearvyColors.TextPrimary, fontSize = 12.sp)
            }
            if (tool.outputSummary != null) {
                Text(
                    text = tool.outputSummary,
                    color = RearvyColors.TextMuted,
                    fontSize = 11.sp,
                    maxLines = 4,
                    overflow = TextOverflow.Ellipsis
                )
            }
            if (tool.isPendingApproval) {
                if (tool.options.isNotEmpty()) {
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        tool.options.forEach { opt ->
                            OutlinedButton(
                                onClick = { onApprove(tool.toolCallId, opt) },
                                shape = RoundedCornerShape(RearvyColors.RadiusMd),
                                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)
                            ) {
                                Text(opt, fontSize = 11.sp, color = RearvyColors.TextPrimary)
                            }
                        }
                    }
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = { onApprove(tool.toolCallId, "Approved. Proceed.") },
                            shape = RoundedCornerShape(RearvyColors.RadiusMd),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = RearvyColors.TextPrimary,
                                contentColor = RearvyColors.AuthInk
                            ),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                        ) {
                            Text("Approve", fontSize = 11.sp, fontWeight = FontWeight.Medium)
                        }
                        OutlinedButton(
                            onClick = { onApprove(tool.toolCallId, "Denied. Do not run that action.") },
                            shape = RoundedCornerShape(RearvyColors.RadiusMd),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                        ) {
                            Text("Deny", fontSize = 11.sp, color = RearvyColors.RedCritical)
                        }
                    }
                }
            }
        }
    }
}
