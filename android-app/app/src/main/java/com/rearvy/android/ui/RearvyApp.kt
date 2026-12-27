package com.rearvy.android.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.BookmarkAdd
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Key
import androidx.compose.material.icons.filled.Settings as SettingsIcon
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.PushPin
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.SmartToy
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalMinimumInteractiveComponentSize
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.rearvy.android.data.model.ChatSummary
import com.rearvy.android.RearvyApplication
import com.rearvy.android.service.MariaOverlayService
import com.rearvy.android.ui.components.RearvyBrandLogo
import com.rearvy.android.ui.components.RearvySurfaceCard
import com.rearvy.android.ui.screens.ChatScreen
import com.rearvy.android.ui.screens.ScopedMeetingNotes
import com.rearvy.android.data.model.MeetingNotesOwner
import com.rearvy.android.ui.screens.HubSection
import com.rearvy.android.ui.screens.LoginScreen
import com.rearvy.android.ui.screens.WorkersScreen
import com.rearvy.android.ui.screens.WorkspaceHubScreen
import com.rearvy.android.ui.screens.rearvyTextFieldColors
import com.rearvy.android.ui.theme.RearvyColors
import com.rearvy.android.viewmodel.AppViewModel
import com.rearvy.android.viewmodel.ChatUiState
import com.rearvy.android.viewmodel.ChatViewModel
import com.rearvy.android.viewmodel.MariaViewModel
import com.rearvy.android.viewmodel.WorkersViewModel
import com.rearvy.android.viewmodel.WorkspaceHubViewModel
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

enum class RearvyRoute {
    CHAT, APPS, WORKERS, INSIGHTS, AUTOMATIONS, SETTINGS, API_KEYS
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun RearvyApp(
    appViewModel: AppViewModel,
    chatViewModel: ChatViewModel,
    mariaViewModel: MariaViewModel,
    workersViewModel: WorkersViewModel,
    hubViewModel: WorkspaceHubViewModel,
    onSignInApple: () -> Unit
) {
    val context = LocalContext.current
    val appState by appViewModel.uiState.collectAsState()
    val chatState by chatViewModel.uiState.collectAsState()
    val mariaState by mariaViewModel.uiState.collectAsState()
    val workersState by workersViewModel.uiState.collectAsState()
    val hubState by hubViewModel.uiState.collectAsState()

    var currentRoute by rememberSaveable { mutableStateOf(RearvyRoute.CHAT) }
    var showSavedMeetingNotes by rememberSaveable { mutableStateOf(false) }
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current
    val notchUpdate = remember(context.applicationContext) { (context.applicationContext as RearvyApplication).container.notchUpdate }
    val updateLauncher = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) {
        notchUpdate.refresh()
    }

    LaunchedEffect(appState.user?.uid, appState.overlayChoiceMade, appState.overlayEnabled) {
        if (appState.user != null && appState.overlayChoiceMade && appState.overlayEnabled) {
            (context.applicationContext as? RearvyApplication)?.ensureMariaOverlayIfAllowed()
        }
    }

    LaunchedEffect(drawerState.isOpen) {
        focusManager.clearFocus(force = true)
        keyboardController?.hide()
    }

    var showAlertsSheet by remember { mutableStateOf(false) }
    var showKnowledgeSheet by remember { mutableStateOf(false) }
    var showNewProjectDialog by remember { mutableStateOf(false) }
    var renameTarget by remember { mutableStateOf<ChatSummary?>(null) }

    // Route incoming notifications / deep links / Android share intents
    LaunchedEffect(
        appState.user,
        appState.pendingRoute,
        appState.pendingChatId,
        appState.pendingSharedText,
        appState.pendingSharedImageUri
    ) {
        if (appState.user == null) return@LaunchedEffect

        when (appState.pendingRoute) {
            "maria" -> currentRoute = RearvyRoute.CHAT
            "settings" -> currentRoute = RearvyRoute.SETTINGS
            "workers" -> currentRoute = RearvyRoute.WORKERS
            "meetings" -> {
                currentRoute = RearvyRoute.CHAT
                if (chatState.inputText.isBlank() && !chatState.isStreaming) {
                    chatViewModel.updateInputText("What meetings do I have coming up?")
                }
            }
            "meeting-notes" -> {
                currentRoute = RearvyRoute.CHAT
                showSavedMeetingNotes = true
            }
            "notifications" -> {
                currentRoute = RearvyRoute.CHAT
                appViewModel.refreshUsageAndAlerts()
                showAlertsSheet = true
            }
            "update" -> {
                currentRoute = RearvyRoute.CHAT
                notchUpdate.request(updateLauncher) { Toast.makeText(context, it, Toast.LENGTH_SHORT).show() }
            }
            "hub", "apps" -> currentRoute = RearvyRoute.APPS
            "insights" -> currentRoute = RearvyRoute.INSIGHTS
            "automations" -> currentRoute = RearvyRoute.AUTOMATIONS
        }

        appState.pendingChatId?.let { cid ->
            currentRoute = RearvyRoute.CHAT
            chatViewModel.openChat(cid)
        }

        if (!appState.pendingRoute.isNullOrBlank() || !appState.pendingChatId.isNullOrBlank()) {
            appViewModel.consumePendingNavigation()
        }

        appViewModel.consumeSharedText()?.let { shared ->
            currentRoute = RearvyRoute.CHAT
            chatViewModel.updateInputText(shared)
        }

        appViewModel.consumeSharedImage()?.let { uriStr ->
            val uri = Uri.parse(uriStr)
            currentRoute = RearvyRoute.CHAT
            if (context.contentResolver.getType(uri) == "image/gif") chatViewModel.attachGif(context, uri)
            else chatViewModel.setAttachedImage(uri)
        }
    }

    if (appState.user == null) {
        LoginScreen(
            appState = appState,
            onSignInEmail = appViewModel::signInWithEmail,
            onSignUpEmail = appViewModel::signUpWithEmail,
            onSignInGoogleToken = appViewModel::signInWithGoogleToken,
            onSignInApple = onSignInApple,
            onSendPasswordReset = appViewModel::sendPasswordReset,
            onAuthError = appViewModel::setAuthError
        )
        return
    }

    val displayName = appState.dashboard?.userName
        ?.takeIf { it.isNotBlank() }
        ?: appState.user?.displayName?.takeIf { it.isNotBlank() }
        ?: appState.user?.email?.substringBefore('@')
        ?: "User"
    val userEmail = appState.user?.email
    val callPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) mariaViewModel.startListening(appViewModel::refreshUsageAndAlerts)
        else Toast.makeText(context, "Allow microphone access to call Maria.", Toast.LENGTH_SHORT).show()
    }
    val initials = displayName
        .split(" ")
        .filter { it.isNotBlank() }
        .take(2)
        .mapNotNull { it.firstOrNull()?.uppercaseChar() }
        .joinToString("")
        .ifEmpty { "U" }

    ModalNavigationDrawer(
        drawerState = drawerState,
        drawerContent = {
            ModalDrawerSheet(
                drawerContainerColor = RearvyColors.Sidebar,
                drawerContentColor = RearvyColors.TextPrimary,
                drawerShape = RoundedCornerShape(0.dp),
                modifier = Modifier.width(276.dp)
            ) {
                RearvySidebarDrawer(
                    drawerOpen = drawerState.isOpen,
                    currentRoute = currentRoute,
                    chatState = chatState,
                    displayName = displayName,
                    userEmail = userEmail,
                    initials = initials,
                    onNavigate = { route ->
                        currentRoute = route
                        scope.launch { drawerState.close() }
                    },
                    onSelectProject = { projectId ->
                        currentRoute = RearvyRoute.CHAT
                        chatViewModel.startNewChat(projectId)
                        scope.launch { drawerState.close() }
                    },
                    onOpenChat = { id ->
                        currentRoute = RearvyRoute.CHAT
                        chatViewModel.openChat(id)
                        scope.launch { drawerState.close() }
                    },
                    onRefreshChats = { chatViewModel.loadSidebarData() },
                    onPinChat = { id, pinned -> chatViewModel.pinChat(id, !pinned) },
                    onRenameChat = { chat -> renameTarget = chat },
                    onDeleteChat = { id -> chatViewModel.deleteChat(id) },
                    onNewProject = { showNewProjectDialog = true },
                    onSignOut = {
                        scope.launch { drawerState.close() }
                        appViewModel.signOut()
                    }
                )
            }
        }
    ) {
        Scaffold(
            containerColor = RearvyColors.Background,
            contentWindowInsets = WindowInsets(0, 0, 0, 0),
            topBar = {
                RearvyTopbar(
                    initials = initials,
                    displayName = displayName,
                    userEmail = userEmail,
                    unreadAlertCount = appState.unreadAlertCount,
                    onOpenMenu = { scope.launch { drawerState.open() } },
                    onNewChat = {
                        chatViewModel.startNewChat()
                        currentRoute = RearvyRoute.CHAT
                    },
                    onOpenKnowledge = { showKnowledgeSheet = true },
                    onOpenAlerts = { showAlertsSheet = true },
                    onOpenDictationKeyboard = { currentRoute = RearvyRoute.SETTINGS },
                    onSignOut = appViewModel::signOut
                )
            },
            bottomBar = {
                if (!WindowInsets.isImeVisible) {
                    RearvyBottomBar(
                        currentRoute = currentRoute,
                        mariaState = mariaState,
                        isOffline = appState.isOffline,
                        dailyUsage = listOfNotNull(appState.dailyUsage, mariaState.dailyUsage)
                            .maxByOrNull { it.measuredAt ?: Long.MIN_VALUE },
                        onNavigate = { currentRoute = it }
                    )
                }
            }
        ) { innerPadding ->
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
                    .consumeWindowInsets(innerPadding)
                    .navigationBarsPadding()
            ) {
                when (currentRoute) {
                    RearvyRoute.CHAT -> ChatScreen(
                        employeeWorkspace = { WorkersScreen(workersState, workersViewModel) },
                        appState = appState,
                        chatState = chatState,
                        chatViewModel = chatViewModel,
                        mariaState = mariaState,
                        onToggleCall = {
                            focusManager.clearFocus(force = true)
                            keyboardController?.hide()
                            when {
                                mariaState.isVoiceSessionActive -> mariaViewModel.cancelListening()
                                ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
                                    PackageManager.PERMISSION_GRANTED -> mariaViewModel.startListening(appViewModel::refreshUsageAndAlerts)
                                else -> callPermission.launch(Manifest.permission.RECORD_AUDIO)
                            }
                        },
                        onOpenKnowledge = { showKnowledgeSheet = true },
                        onRefreshUsageAndAlerts = appViewModel::refreshUsageAndAlerts
                    )

                    RearvyRoute.WORKERS -> WorkersScreen(
                        workersState = workersState,
                        workersViewModel = workersViewModel
                    )

                    RearvyRoute.APPS -> WorkspaceHubScreen(
                        appState = appState,
                        hubState = hubState,
                        hubViewModel = hubViewModel,
                        section = HubSection.APPS,
                    )

                    RearvyRoute.INSIGHTS -> WorkspaceHubScreen(
                        appState = appState,
                        hubState = hubState,
                        hubViewModel = hubViewModel,
                        section = HubSection.INSIGHTS,
                    )

                    RearvyRoute.AUTOMATIONS -> WorkspaceHubScreen(
                        appState = appState,
                        hubState = hubState,
                        hubViewModel = hubViewModel,
                        section = HubSection.AUTOMATIONS,
                    )

                    RearvyRoute.SETTINGS -> WorkspaceHubScreen(
                        appState = appState,
                        hubState = hubState,
                        hubViewModel = hubViewModel,
                        section = HubSection.SETTINGS,
                        onSetOverlayEnabled = appViewModel::setOverlayChoice,
                    )

                    RearvyRoute.API_KEYS -> WorkspaceHubScreen(
                        appState = appState,
                        hubState = hubState,
                        hubViewModel = hubViewModel,
                        section = HubSection.API_KEYS,
                    )
                }
            }
        }
    }

    if (showSavedMeetingNotes) {
        ModalBottomSheet(
            onDismissRequest = { showSavedMeetingNotes = false },
            containerColor = RearvyColors.Sidebar,
            contentColor = RearvyColors.TextPrimary
        ) {
            Text("Saved meeting notes", modifier = Modifier.padding(horizontal = 14.dp), fontWeight = FontWeight.SemiBold)
            ScopedMeetingNotes(
                currentOwner = appState.user?.let { MeetingNotesOwner(it.uid, appState.baseUrl) },
                loadedOwner = hubState.savedMeetingNotesOwner,
                notes = hubState.savedMeetingNotes,
                error = hubState.savedMeetingNotesError
            )
        }
    }

    if (showAlertsSheet) {
        ModalBottomSheet(
            onDismissRequest = { showAlertsSheet = false },
            containerColor = RearvyColors.Card,
            contentColor = RearvyColors.TextPrimary
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column {
                        Text("Notifications", fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                        Text(
                            text = if (appState.unreadAlertCount > 0) "${appState.unreadAlertCount} unread" else "All caught up",
                            color = RearvyColors.TextMuted,
                            fontSize = 12.sp
                        )
                    }
                    if (appState.unreadAlertCount > 0) {
                        Surface(
                            shape = RoundedCornerShape(RearvyColors.RadiusMd),
                            color = RearvyColors.Background,
                            border = BorderStroke(1.dp, RearvyColors.BorderSubtle),
                            modifier = Modifier.clickable {
                                appState.alerts.filter { !it.is_read }.forEach {
                                    appViewModel.markAlertRead(it.id)
                                }
                            }
                        ) {
                            Text(
                                text = "Mark all read",
                                color = RearvyColors.TextPrimary,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp)
                            )
                        }
                    }
                }
                HorizontalDivider(color = RearvyColors.BorderSubtle)

                if (appState.alerts.isEmpty()) {
                    Surface(
                        shape = RoundedCornerShape(RearvyColors.RadiusMd),
                        color = RearvyColors.Muted.copy(alpha = 0.25f),
                        border = BorderStroke(1.dp, RearvyColors.BorderSubtle),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(
                            modifier = Modifier.padding(vertical = 28.dp, horizontal = 16.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Icon(Icons.Default.Notifications, contentDescription = null, tint = RearvyColors.TextMuted)
                            Text("No assistant alerts", fontSize = 14.sp, fontWeight = FontWeight.Medium)
                            Text("Required updates will appear here.", color = RearvyColors.TextMuted, fontSize = 12.sp)
                        }
                    }
                } else {
                    LazyColumn(
                        modifier = Modifier.heightIn(max = 420.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        items(appState.alerts.take(20), key = { it.id }) { alert ->
                            val sevColor = when (alert.severity.lowercase()) {
                                "success" -> RearvyColors.EmeraldHealthy
                                "warning" -> RearvyColors.AmberWarning
                                else -> RearvyColors.InfoBlue
                            }
                            val sevIcon = when (alert.severity.lowercase()) {
                                "success" -> Icons.Default.CheckCircle
                                "warning" -> Icons.Default.ErrorOutline
                                else -> Icons.Default.Info
                            }
                            RearvySurfaceCard(
                                cornerRadius = RearvyColors.RadiusMd,
                                borderColor = if (!alert.is_read) RearvyColors.BorderInput else Color.Transparent,
                                containerColor = if (!alert.is_read) RearvyColors.Background else RearvyColors.Muted.copy(alpha = 0.3f),
                                onClick = {
                                    appViewModel.markAlertRead(alert.id)
                                    alert.chat_id?.let { cid ->
                                        currentRoute = RearvyRoute.CHAT
                                        chatViewModel.openChat(cid)
                                        showAlertsSheet = false
                                    }
                                }
                            ) {
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                    verticalAlignment = Alignment.Top
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(30.dp)
                                            .clip(RoundedCornerShape(RearvyColors.RadiusMd))
                                            .background(sevColor.copy(alpha = 0.12f)),
                                        contentAlignment = Alignment.Center
                                    ) {
                                        Icon(sevIcon, contentDescription = null, tint = sevColor, modifier = Modifier.size(16.dp))
                                    }
                                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                        Text(
                                            text = alert.title.ifBlank { "Rearvy Alert" },
                                            color = RearvyColors.TextPrimary,
                                            fontWeight = FontWeight.SemiBold,
                                            fontSize = 13.sp
                                        )
                                        if (alert.summary.isNotBlank()) {
                                            Text(alert.summary, color = RearvyColors.TextMuted, fontSize = 12.sp)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }

    // Workspace & Memory Sheet (opened from Topbar FolderOpen / Remember)
    if (showKnowledgeSheet) {
        ModalBottomSheet(
            onDismissRequest = { showKnowledgeSheet = false },
            containerColor = RearvyColors.Card,
            contentColor = RearvyColors.TextPrimary
        ) {
            var searchQ by remember { mutableStateOf("") }
            var noteTitle by remember { mutableStateOf("") }
            var noteBody by remember { mutableStateOf("") }
            var memoryText by remember { mutableStateOf(chatState.inputText) }

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text("Workspace Memory & Knowledge", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        value = searchQ,
                        onValueChange = { searchQ = it },
                        label = { Text("Search knowledge (Top-5 RAG)") },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(RearvyColors.RadiusMd),
                        colors = rearvyTextFieldColors()
                    )
                    IconButton(onClick = { chatViewModel.searchKnowledge(searchQ) }) {
                        Icon(Icons.Default.Search, contentDescription = "Search", tint = RearvyColors.TextPrimary)
                    }
                }

                if (chatState.isSearchingKnowledge) {
                    Text("Searching...", color = RearvyColors.TextMuted, fontSize = 12.sp)
                } else if (chatState.completedKnowledgeQuery == searchQ.trim() && chatState.knowledgeMatches.isEmpty()) {
                    Text("No matches found.", color = RearvyColors.TextMuted, fontSize = 12.sp)
                } else if (chatState.completedKnowledgeQuery == searchQ.trim()) {
                    chatState.knowledgeMatches.forEach { m ->
                        RearvySurfaceCard(cornerRadius = RearvyColors.RadiusMd) {
                            Text(m.title ?: "Match", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                            Text(m.content.take(180), color = RearvyColors.TextMuted, fontSize = 12.sp)
                        }
                    }
                }

                HorizontalDivider(color = RearvyColors.BorderSubtle)
                Text("Save Memory Note", fontSize = 13.sp, fontWeight = FontWeight.Medium)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        value = memoryText,
                        onValueChange = { memoryText = it },
                        label = { Text("Remember across all chats") },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                        shape = RoundedCornerShape(RearvyColors.RadiusMd),
                        colors = rearvyTextFieldColors()
                    )
                    IconButton(onClick = {
                        chatViewModel.saveMemory(memoryText)
                        memoryText = ""
                    }) {
                        Icon(Icons.Default.BookmarkAdd, contentDescription = "Save Memory", tint = RearvyColors.TextPrimary)
                    }
                }

                HorizontalDivider(color = RearvyColors.BorderSubtle)
                Text("Add Organizational Document", fontSize = 13.sp, fontWeight = FontWeight.Medium)
                OutlinedTextField(
                    value = noteTitle,
                    onValueChange = { noteTitle = it },
                    label = { Text("Document Title") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(RearvyColors.RadiusMd),
                    colors = rearvyTextFieldColors()
                )
                OutlinedTextField(
                    value = noteBody,
                    onValueChange = { noteBody = it },
                    label = { Text("Content") },
                    minLines = 2,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(RearvyColors.RadiusMd),
                    colors = rearvyTextFieldColors()
                )
                Button(
                    onClick = {
                        chatViewModel.ingestKnowledge(noteTitle, noteBody)
                        noteTitle = ""
                        noteBody = ""
                    },
                    shape = RoundedCornerShape(RearvyColors.RadiusMd),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = RearvyColors.TextPrimary,
                        contentColor = RearvyColors.AuthInk
                    )
                ) {
                    Text("Save to Knowledge", fontWeight = FontWeight.Medium)
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }

    if (showNewProjectDialog) {
        var projName by remember { mutableStateOf("") }
        var projDesc by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showNewProjectDialog = false },
            containerColor = RearvyColors.Sidebar,
            titleContentColor = RearvyColors.TextPrimary,
            textContentColor = RearvyColors.TextSecondary,
            title = { Text("New project") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = projName,
                        onValueChange = { projName = it },
                        label = { Text("Project name") },
                        singleLine = true,
                        shape = RoundedCornerShape(RearvyColors.RadiusMd),
                        colors = rearvyTextFieldColors()
                    )
                    OutlinedTextField(
                        value = projDesc,
                        onValueChange = { projDesc = it },
                        label = { Text("Description (optional)") },
                        shape = RoundedCornerShape(RearvyColors.RadiusMd),
                        colors = rearvyTextFieldColors()
                    )
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        chatViewModel.createProject(projName, projDesc)
                        currentRoute = RearvyRoute.CHAT
                        showNewProjectDialog = false
                        scope.launch { drawerState.close() }
                    },
                    shape = RoundedCornerShape(RearvyColors.RadiusMd)
                ) {
                    Text("Create")
                }
            },
            dismissButton = {
                TextButton(onClick = { showNewProjectDialog = false }) { Text("Cancel") }
            }
        )
    }

    renameTarget?.let { target ->
        var newTitle by remember(target.id) { mutableStateOf(target.title.orEmpty()) }
        AlertDialog(
            onDismissRequest = { renameTarget = null },
            containerColor = RearvyColors.Sidebar,
            titleContentColor = RearvyColors.TextPrimary,
            title = { Text("Rename chat") },
            text = {
                OutlinedTextField(
                    value = newTitle,
                    onValueChange = { newTitle = it },
                    singleLine = true,
                    shape = RoundedCornerShape(RearvyColors.RadiusMd),
                    colors = rearvyTextFieldColors()
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        chatViewModel.renameChat(target.id, newTitle)
                        renameTarget = null
                    },
                    shape = RoundedCornerShape(RearvyColors.RadiusMd)
                ) { Text("Save") }
            },
            dismissButton = {
                TextButton(onClick = { renameTarget = null }) { Text("Cancel") }
            }
        )
    }

    if (appState.user != null && !appState.overlayChoiceMade) {
        AlertDialog(
            onDismissRequest = {
                appViewModel.setOverlayChoice(false)
                context.stopService(Intent(context, MariaOverlayService::class.java))
            },
            containerColor = RearvyColors.Sidebar,
            titleContentColor = RearvyColors.TextPrimary,
            textContentColor = RearvyColors.TextSecondary,
            title = { Text("Keep Maria Notch running?") },
            text = {
                Text(
                    "Keep Maria's floating notch available while you work? It only listens when you start a voice action."
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        appViewModel.setOverlayChoice(true)
                        if (!Settings.canDrawOverlays(context)) {
                            context.startActivity(
                                Intent(
                                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                                    Uri.parse("package:${context.packageName}")
                                )
                            )
                        }
                    },
                    shape = RoundedCornerShape(RearvyColors.RadiusMd)
                ) {
                    Text("Keep running")
                }
            },
            dismissButton = {
                TextButton(
                    onClick = {
                        appViewModel.setOverlayChoice(false)
                        context.stopService(Intent(context, MariaOverlayService::class.java))
                    }
                ) {
                    Text("Close notch")
                }
            }
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun RearvyTopbar(
    initials: String,
    displayName: String,
    userEmail: String?,
    unreadAlertCount: Int,
    onOpenMenu: () -> Unit,
    onNewChat: () -> Unit,
    onOpenDictationKeyboard: () -> Unit,
    onOpenKnowledge: () -> Unit,
    onOpenAlerts: () -> Unit,
    onSignOut: () -> Unit
) {
    var profileMenuExpanded by remember { mutableStateOf(false) }

    CompositionLocalProvider(LocalMinimumInteractiveComponentSize provides androidx.compose.ui.unit.Dp.Unspecified) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(RearvyColors.Sidebar)
                .statusBarsPadding()
        ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(56.dp)
                .padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            // Left: Hamburger menu + New Chat (+)
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                IconButton(
                    onClick = onOpenMenu,
                    modifier = Modifier.size(42.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Menu,
                        contentDescription = "Open navigation",
                        tint = RearvyColors.TextPrimary,
                        modifier = Modifier.size(20.dp)
                    )
                }
                IconButton(
                    onClick = onNewChat,
                    modifier = Modifier.size(42.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Add,
                        contentDescription = "New Chat",
                        tint = RearvyColors.TextPrimary,
                        modifier = Modifier.size(20.dp)
                    )
                }
            }

            // Workspace remains accessible from the profile menu.
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                Box(
                    modifier = Modifier.size(42.dp),
                    contentAlignment = Alignment.Center
                ) {
                    IconButton(onClick = onOpenAlerts, modifier = Modifier.fillMaxSize()) {
                        Icon(
                            imageVector = Icons.Default.Notifications,
                            contentDescription = "Notifications",
                            tint = RearvyColors.TextPrimary,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    if (unreadAlertCount > 0) {
                        Box(
                            modifier = Modifier
                                .align(Alignment.TopEnd)
                                .padding(top = 1.dp, end = 1.dp)
                                .clip(RoundedCornerShape(RearvyColors.RadiusMd))
                                .background(RearvyColors.RedCritical)
                                .border(1.dp, RearvyColors.Background, RoundedCornerShape(RearvyColors.RadiusMd))
                                .padding(horizontal = 4.dp, vertical = 1.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                text = if (unreadAlertCount > 9) "9+" else unreadAlertCount.toString(),
                                color = Color.White,
                                fontSize = 9.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                }

                Box {
                    IconButton(
                        onClick = { profileMenuExpanded = true },
                        modifier = Modifier.size(42.dp).semantics { contentDescription = "Account menu" }
                    ) {
                        Box(
                            modifier = Modifier.size(28.dp).clip(CircleShape).background(RearvyColors.Muted),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(initials, color = RearvyColors.TextPrimary, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }

                    DropdownMenu(
                        expanded = profileMenuExpanded,
                        onDismissRequest = { profileMenuExpanded = false },
                        containerColor = RearvyColors.Card
                    ) {
                        Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)) {
                            Text(displayName, color = RearvyColors.TextPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                            if (!userEmail.isNullOrBlank()) {
                                Text(userEmail, color = RearvyColors.TextMuted, fontSize = 11.sp)
                            }
                        }
                        HorizontalDivider(color = RearvyColors.BorderSubtle)
                        DropdownMenuItem(
                            leadingIcon = {
                                Icon(Icons.Default.FolderOpen, contentDescription = null, modifier = Modifier.size(16.dp))
                            },
                            text = { Text("Workspace", fontSize = 13.sp) },
                            onClick = {
                                profileMenuExpanded = false
                                onOpenKnowledge()
                            }
                        )
                        DropdownMenuItem(
                            text = { Text("Keyboard dictation", fontSize = 13.sp) },
                            onClick = {
                                profileMenuExpanded = false
                                onOpenDictationKeyboard()
                            }
                        )
                        HorizontalDivider(color = RearvyColors.BorderSubtle)
                        DropdownMenuItem(
                            leadingIcon = {
                                Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = null, modifier = Modifier.size(16.dp))
                            },
                            text = { Text("Sign out", fontSize = 13.sp) },
                            onClick = {
                                profileMenuExpanded = false
                                onSignOut()
                            }
                        )
                    }
                }
            }
        }
        HorizontalDivider(color = RearvyColors.BorderSubtle)
        }
    }
}

/**
 * Exact match for website/src/components/layout/sidebar.tsx & chat-history-menu.tsx.
 */
@Composable
internal fun RearvySidebarDrawer(
    drawerOpen: Boolean,
    currentRoute: RearvyRoute,
    chatState: ChatUiState,
    displayName: String,
    userEmail: String?,
    initials: String,
    onNavigate: (RearvyRoute) -> Unit,
    onSelectProject: (String) -> Unit,
    onOpenChat: (String) -> Unit,
    onRefreshChats: () -> Unit,
    onPinChat: (String, Boolean) -> Unit,
    onRenameChat: (ChatSummary) -> Unit,
    onDeleteChat: (String) -> Unit,
    onNewProject: () -> Unit,
    onSignOut: () -> Unit
) {
    var projectsOpen by rememberSaveable { mutableStateOf(false) }
    var chatsOpen by rememberSaveable { mutableStateOf(true) }
    var chatSearch by remember { mutableStateOf("") }
    var footerProfileMenu by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxHeight()
            .background(RearvyColors.Sidebar)
            .statusBarsPadding()
            .navigationBarsPadding()
    ) {
        // SidebarBrand (h-14 border-b px-4)
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(56.dp)
                .padding(horizontal = 16.dp),
            contentAlignment = Alignment.CenterStart
        ) {
            RearvyBrandLogo(iconSize = 32.dp, textSize = 19.sp)
        }
        HorizontalDivider(color = RearvyColors.BorderSubtle)

        // Scrollable Menu, Projects, and Chats
        LazyColumn(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth(),
            contentPadding = PaddingValues(vertical = 12.dp)
        ) {
            // Menu section (text-only rows matching sidebar.tsx)
            item {
                Text(
                    text = "Menu",
                    color = RearvyColors.TextMuted.copy(alpha = 0.7f),
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
                )
            }
            item {
                SidebarTextRow(
                    label = "Insights",
                    isActive = currentRoute == RearvyRoute.INSIGHTS,
                    onClick = { onNavigate(RearvyRoute.INSIGHTS) }
                )
            }
            item {
                SidebarTextRow(
                    label = "Automations",
                    isActive = currentRoute == RearvyRoute.AUTOMATIONS,
                    onClick = { onNavigate(RearvyRoute.AUTOMATIONS) }
                )
            }
            // Projects boxed section (mx-2 my-2 rounded-[8px] border p-2)
            item {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 8.dp, vertical = 6.dp)
                        .clip(RoundedCornerShape(RearvyColors.RadiusMd))
                        .background(RearvyColors.SidebarAccent.copy(alpha = 0.16f))
                        .border(1.dp, RearvyColors.BorderSubtle, RoundedCornerShape(RearvyColors.RadiusMd))
                        .padding(8.dp)
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(RearvyColors.RadiusMd))
                            .clickable { projectsOpen = !projectsOpen }
                            .padding(horizontal = 4.dp, vertical = 4.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "Projects",
                            color = RearvyColors.TextMuted,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium
                        )
                        Icon(
                            imageVector = if (projectsOpen) Icons.Default.ExpandMore else Icons.AutoMirrored.Filled.KeyboardArrowRight,
                            contentDescription = null,
                            tint = RearvyColors.TextMuted,
                            modifier = Modifier.size(16.dp)
                        )
                    }

                    if (projectsOpen) {
                        Spacer(Modifier.height(4.dp))
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(RearvyColors.RadiusMd))
                                .clickable(onClick = onNewProject)
                                .padding(horizontal = 8.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Icon(Icons.Default.Add, contentDescription = null, tint = RearvyColors.TextSecondary, modifier = Modifier.size(16.dp))
                            Text("New project", color = RearvyColors.TextSecondary, fontSize = 13.sp)
                        }

                        if (chatState.projectsUnavailable) {
                            Text(
                                text = "Couldn’t load projects. Tap to retry.",
                                color = RearvyColors.TextMuted,
                                fontSize = 12.sp,
                                modifier = Modifier.fillMaxWidth().clickable(onClick = onRefreshChats)
                                    .padding(horizontal = 8.dp, vertical = 8.dp)
                            )
                        } else if (chatState.projects.isEmpty()) {
                            Text(
                                text = if (chatState.isLoadingSidebar) "Loading projects…" else "No projects yet.",
                                color = RearvyColors.TextMuted,
                                fontSize = 12.sp,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 8.dp)
                            )
                        }
                        chatState.projects.forEach { proj ->
                            val selectedProj = currentRoute == RearvyRoute.CHAT && chatState.activeProjectId == proj.id
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(RearvyColors.RadiusMd))
                                    .background(if (selectedProj) RearvyColors.SidebarAccent else Color.Transparent)
                                    .clickable { onSelectProject(proj.id) }
                                    .padding(horizontal = 8.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                Icon(Icons.Default.Folder, contentDescription = null, tint = RearvyColors.TextSecondary, modifier = Modifier.size(16.dp))
                                Text(
                                    text = proj.name,
                                    color = RearvyColors.TextPrimary,
                                    fontSize = 13.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }
                    }
                }
            }

            // Chats boxed section (ChatHistoryMenu variant="section")
            item {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 8.dp, vertical = 4.dp)
                        .clip(RoundedCornerShape(RearvyColors.RadiusMd))
                        .background(RearvyColors.SidebarAccent.copy(alpha = 0.16f))
                        .border(1.dp, RearvyColors.BorderSubtle, RoundedCornerShape(RearvyColors.RadiusMd))
                        .padding(8.dp)
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(RearvyColors.RadiusMd))
                            .clickable { chatsOpen = !chatsOpen }
                            .padding(horizontal = 4.dp, vertical = 4.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "Chats",
                            color = RearvyColors.TextMuted,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium
                        )
                        Icon(
                            imageVector = if (chatsOpen) Icons.Default.ExpandMore else Icons.AutoMirrored.Filled.KeyboardArrowRight,
                            contentDescription = null,
                            tint = RearvyColors.TextMuted,
                            modifier = Modifier.size(16.dp)
                        )
                    }

                    if (chatsOpen) {
                        Spacer(Modifier.height(6.dp))
                        // Search + Refresh row matching ChatHistoryMenu
                        val searchFocusRequester = remember { FocusRequester() }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Row(
                                modifier = Modifier
                                    .weight(1f)
                                    .height(34.dp)
                                    .clip(CircleShape)
                                    .background(RearvyColors.Background.copy(alpha = 0.5f))
                                    .border(1.dp, RearvyColors.BorderSubtle, CircleShape)
                                    .clickable { searchFocusRequester.requestFocus() }
                                    .padding(horizontal = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Search,
                                    contentDescription = null,
                                    tint = RearvyColors.TextMuted,
                                    modifier = Modifier.size(14.dp)
                                )
                                Box(modifier = Modifier.weight(1f)) {
                                    if (chatSearch.isEmpty()) {
                                        Text("Search", color = RearvyColors.TextMuted, fontSize = 12.sp)
                                    }
                                    BasicTextField(
                                        value = chatSearch,
                                        onValueChange = { chatSearch = it },
                                        enabled = drawerOpen,
                                        singleLine = true,
                                        textStyle = TextStyle(
                                            color = RearvyColors.TextPrimary,
                                            fontSize = 12.sp
                                        ),
                                        cursorBrush = SolidColor(RearvyColors.TextPrimary),
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .focusRequester(searchFocusRequester)
                                    )
                                }
                            }
                            Box(
                                modifier = Modifier
                                    .size(34.dp)
                                    .clip(CircleShape)
                                    .border(1.dp, RearvyColors.BorderSubtle, CircleShape)
                                    .clickable(onClick = onRefreshChats),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(Icons.Default.Refresh, contentDescription = "Refresh history", tint = RearvyColors.TextPrimary, modifier = Modifier.size(15.dp))
                            }
                        }

                        Spacer(Modifier.height(6.dp))
                        val filtered = chatState.chats
                            .filter { chatSearch.isBlank() || (it.title ?: "").contains(chatSearch.trim(), ignoreCase = true) }
                            .sortedWith(compareByDescending<ChatSummary> { it.is_pinned }.thenByDescending { it.updated_at.orEmpty() })

                        if (chatState.chatHistoryUnavailable || filtered.isEmpty()) {
                            Text(
                                text = when {
                                    chatState.chatHistoryUnavailable -> "Couldn’t load chats. Tap refresh to retry."
                                    chatState.isLoadingSidebar -> "Loading chats…"
                                    chatSearch.isNotBlank() -> "No chats match."
                                    else -> "No chats yet."
                                },
                                color = RearvyColors.TextMuted,
                                fontSize = 12.sp,
                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 10.dp)
                            )
                        }
                        if (filtered.isNotEmpty()) {
                            val grouped = groupChatsByDate(filtered)
                            grouped.forEach { (groupLabel, list) ->
                                Text(
                                    text = groupLabel,
                                    color = RearvyColors.TextMuted,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Medium,
                                    modifier = Modifier.padding(horizontal = 6.dp, vertical = 6.dp)
                                )
                                list.forEach { chat ->
                                    SidebarChatRow(
                                        chat = chat,
                                        selected = currentRoute == RearvyRoute.CHAT && chat.id == chatState.activeChatId,
                                        onOpen = { onOpenChat(chat.id) },
                                        onPin = { onPinChat(chat.id, chat.is_pinned) },
                                        onRename = { onRenameChat(chat) },
                                        onDelete = { onDeleteChat(chat.id) }
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        // Bottom fixed section: Employees (/work/autonomous) + Profile row
        HorizontalDivider(color = RearvyColors.BorderSubtle)
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            val employeesSelected = currentRoute == RearvyRoute.WORKERS
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(RearvyColors.RadiusMd))
                    .background(if (employeesSelected) RearvyColors.SidebarAccent else Color.Transparent)
                    .border(
                        1.dp,
                        if (employeesSelected) RearvyColors.BorderSubtle else Color.Transparent,
                        RoundedCornerShape(RearvyColors.RadiusMd)
                    )
                    .clickable { onNavigate(RearvyRoute.WORKERS) }
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.SmartToy,
                    contentDescription = null,
                    tint = if (employeesSelected) RearvyColors.TextPrimary else RearvyColors.TextPrimary.copy(alpha = 0.8f),
                    modifier = Modifier.size(16.dp)
                )
                Text(
                    text = "Employees",
                    color = if (employeesSelected) RearvyColors.TextPrimary else RearvyColors.TextPrimary.copy(alpha = 0.8f),
                    fontSize = 14.sp,
                    fontWeight = if (employeesSelected) FontWeight.Medium else FontWeight.Normal
                )
            }

            Box {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(RearvyColors.RadiusMd))
                        .background(RearvyColors.SidebarAccent.copy(alpha = 0.25f))
                        .border(1.dp, RearvyColors.BorderSubtle, RoundedCornerShape(RearvyColors.RadiusMd))
                        .clickable { footerProfileMenu = true }
                        .padding(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(32.dp)
                            .clip(RoundedCornerShape(RearvyColors.RadiusMd))
                            .background(RearvyColors.SidebarAccent)
                            .border(1.dp, RearvyColors.BorderSubtle, RoundedCornerShape(RearvyColors.RadiusMd)),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(initials, color = RearvyColors.TextPrimary, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Text(displayName, color = RearvyColors.TextPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (!userEmail.isNullOrBlank()) {
                            Text(userEmail, color = RearvyColors.TextMuted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                    Icon(Icons.Default.MoreHoriz, contentDescription = "Account menu", tint = RearvyColors.TextMuted, modifier = Modifier.size(16.dp))
                }

                DropdownMenu(
                    expanded = footerProfileMenu,
                    onDismissRequest = { footerProfileMenu = false },
                    containerColor = RearvyColors.Card
                ) {
                    DropdownMenuItem(
                        leadingIcon = { Icon(Icons.Default.Key, contentDescription = null, modifier = Modifier.size(16.dp)) },
                        text = { Text("API key", fontSize = 13.sp) },
                        onClick = {
                            footerProfileMenu = false
                            onNavigate(RearvyRoute.API_KEYS)
                        }
                    )
                    DropdownMenuItem(
                        leadingIcon = { Icon(Icons.Default.SettingsIcon, contentDescription = null, modifier = Modifier.size(16.dp)) },
                        text = { Text("Settings", fontSize = 13.sp) },
                        onClick = {
                            footerProfileMenu = false
                            onNavigate(RearvyRoute.SETTINGS)
                        }
                    )
                    HorizontalDivider(color = RearvyColors.BorderSubtle)
                    DropdownMenuItem(
                        leadingIcon = { Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = null, modifier = Modifier.size(16.dp)) },
                        text = { Text("Sign out", fontSize = 13.sp) },
                        onClick = {
                            footerProfileMenu = false
                            onSignOut()
                        }
                    )
                }
            }
        }
    }
}

@Composable
private fun SidebarTextRow(
    label: String,
    isActive: Boolean,
    onClick: () -> Unit
) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 8.dp, vertical = 1.dp)
            .clip(RoundedCornerShape(RearvyColors.RadiusMd))
            .background(if (isActive) RearvyColors.SidebarAccent else Color.Transparent)
            .border(
                1.dp,
                if (isActive) RearvyColors.BorderSubtle else Color.Transparent,
                RoundedCornerShape(RearvyColors.RadiusMd)
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 8.dp)
    ) {
        Text(
            text = label,
            color = if (isActive) RearvyColors.TextPrimary else RearvyColors.TextPrimary.copy(alpha = 0.8f),
            fontSize = 14.sp,
            fontWeight = if (isActive) FontWeight.Medium else FontWeight.Normal
        )
    }
}

@Composable
private fun SidebarChatRow(
    chat: ChatSummary,
    selected: Boolean,
    onOpen: () -> Unit,
    onPin: () -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit
) {
    var menuExpanded by remember { mutableStateOf(false) }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(RearvyColors.RadiusMd))
            .background(if (selected) RearvyColors.SidebarAccent else Color.Transparent)
            .clickable(onClick = onOpen)
            .padding(start = 8.dp, end = 2.dp, top = 5.dp, bottom = 5.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (chat.is_pinned) {
            Icon(
                imageVector = Icons.Default.PushPin,
                contentDescription = "Pinned",
                tint = RearvyColors.TextMuted,
                modifier = Modifier.size(12.dp).padding(end = 2.dp)
            )
        }
        Text(
            text = chat.title?.takeIf { it.isNotBlank() } ?: "Untitled chat",
            color = if (selected) RearvyColors.TextPrimary else RearvyColors.TextSecondary,
            fontSize = 13.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f)
        )
        Box {
            IconButton(onClick = { menuExpanded = true }, modifier = Modifier.size(26.dp)) {
                Icon(Icons.Default.MoreHoriz, contentDescription = "Chat actions", tint = RearvyColors.TextMuted, modifier = Modifier.size(15.dp))
            }
            DropdownMenu(
                expanded = menuExpanded,
                onDismissRequest = { menuExpanded = false },
                containerColor = RearvyColors.Card
            ) {
                DropdownMenuItem(
                    leadingIcon = { Icon(Icons.Default.PushPin, contentDescription = null, modifier = Modifier.size(15.dp)) },
                    text = { Text(if (chat.is_pinned) "Unpin" else "Pin", fontSize = 13.sp) },
                    onClick = { menuExpanded = false; onPin() }
                )
                DropdownMenuItem(
                    leadingIcon = { Icon(Icons.Default.Edit, contentDescription = null, modifier = Modifier.size(15.dp)) },
                    text = { Text("Rename", fontSize = 13.sp) },
                    onClick = { menuExpanded = false; onRename() }
                )
                DropdownMenuItem(
                    leadingIcon = { Icon(Icons.Default.DeleteOutline, contentDescription = null, modifier = Modifier.size(15.dp), tint = RearvyColors.RedCritical) },
                    text = { Text("Delete", fontSize = 13.sp, color = RearvyColors.RedCritical) },
                    onClick = { menuExpanded = false; onDelete() }
                )
            }
        }
    }
}

private fun groupChatsByDate(chats: List<ChatSummary>): List<Pair<String, List<ChatSummary>>> {
    val today = LocalDate.now()
    val yesterday = today.minusDays(1)
    val weekAgo = today.minusDays(7)
    val zone = ZoneId.systemDefault()

    val buckets = linkedMapOf<String, MutableList<ChatSummary>>(
        "Today" to mutableListOf(),
        "Yesterday" to mutableListOf(),
        "Previous 7 days" to mutableListOf(),
        "Older" to mutableListOf()
    )

    for (chat in chats) {
        val date = runCatching {
            chat.updated_at?.let { Instant.parse(it).atZone(zone).toLocalDate() }
        }.getOrNull()
        val label = when {
            date == null -> "Older"
            !date.isBefore(today) -> "Today"
            !date.isBefore(yesterday) -> "Yesterday"
            !date.isBefore(weekAgo) -> "Previous 7 days"
            else -> "Older"
        }
        buckets[label]?.add(chat)
    }

    return buckets.entries.filter { it.value.isNotEmpty() }.map { it.key to it.value }
}
