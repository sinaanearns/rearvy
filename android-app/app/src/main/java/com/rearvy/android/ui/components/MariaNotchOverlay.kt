package com.rearvy.android.ui.components

import android.os.SystemClock
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.SkipPrevious
import androidx.compose.foundation.combinedClickable
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import android.media.AudioManager
import android.provider.Settings
import android.widget.Toast
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.google.android.play.core.install.model.InstallStatus
import com.rearvy.android.service.MariaAssistantEngine
import com.rearvy.android.service.NotchDictation
import com.rearvy.android.service.NotchMedia
import com.rearvy.android.service.NotchMediaAction
import com.rearvy.android.service.NotchPlayUpdate
import com.rearvy.android.service.NotchStage
import com.rearvy.android.viewmodel.MariaUiState
import kotlinx.coroutines.delay
import java.text.DateFormat
import java.util.Date

private val AttentionGradient = listOf(Color(0xFFFF939A), Color(0xFFEA303B), Color(0xFFA30921))
private val DictationGradient = listOf(Color(0xFFCC5360), Color(0xFF880E18), Color(0xFF480510))
private val NotchBlack = Color(0xFF050608)
private val NotchDetail = Color(0xFFB8BEC8)

@Composable
internal fun MariaNotchOverlayContent(
    state: MariaUiState,
    media: NotchMedia?,
    dictation: NotchDictation.Activity?,
    update: NotchPlayUpdate.Activity?,
    engine: MariaAssistantEngine,
    onDragBy: (dx: Float, dy: Float) -> Unit,
    onOpenMainActivity: (route: String) -> Unit,
    onStartVoiceConversation: () -> Unit,
    onStartMeetingRecording: () -> Unit = {},
    onMediaAction: (NotchMedia, NotchMediaAction) -> Unit,
    onCompleteUpdate: () -> Unit,
    onStartDictation: () -> Unit = {}
) {
    val config = LocalConfiguration.current
    val expanded = state.notchStage == NotchStage.EXPANDED
    val newestReply = state.turns.lastOrNull()?.takeIf { it.role == "assistant" }?.id
    var recentReply by remember { mutableStateOf<String?>(null) }
    var observedReply by remember { mutableStateOf(newestReply) }
    var pinnedId by remember { mutableStateOf<String?>(null) }
    var showActivityList by remember { mutableStateOf(false) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var elapsedNow by remember { mutableLongStateOf(SystemClock.elapsedRealtime()) }
    LaunchedEffect(newestReply) {
        if (observedReply != newestReply) {
            observedReply = newestReply
            recentReply = newestReply
            delay(120_000)
            recentReply = null
        }
    }
    LaunchedEffect(dictation != null, state.islandActivities.isNotEmpty()) {
        while (true) {
            now = System.currentTimeMillis()
            elapsedNow = SystemClock.elapsedRealtime()
            if (dictation != null) delay(1_000)
            else if (state.islandActivities.isNotEmpty()) delay(15_000)
            else break
        }
    }
    LaunchedEffect(expanded) {
        if (!expanded) showActivityList = false
    }

    val activityState = state.copy(micAmplitude = 0f)
    val activities = remember(activityState, media, dictation, update, recentReply, now, elapsedNow) {
        notchActivities(activityState, media, dictation, update, recentReply, now, elapsedNow)
    }
    val primary = selectNotchActivity(activities, pinnedId)
    val urgent = primary?.priority == 0
    val message = state.notchToast?.label ?: primary?.title
    val maxWidth = (config.screenWidthDp.dp - 16.dp).coerceAtLeast(48.dp)
    val width = minOf(maxWidth, 354.dp)
    val toggleDetails = {
        engine.setNotchStage(if (expanded) NotchStage.COLLAPSED else NotchStage.EXPANDED)
    }
    val context = LocalContext.current
    val attention = activities.any {
        it.priority <= 20 || it.kind == NotchActivityKind.ALERT || it.kind == NotchActivityKind.REPLY ||
            it.cloud?.kind in setOf("alert", "suggestion")
    }
    LaunchedEffect(state.notchToast) {
        if (!expanded) state.notchToast?.let { Toast.makeText(context, it.label, Toast.LENGTH_SHORT).show() }
    }
    fun cue(effect: Int) {
        val audio = context.getSystemService(AudioManager::class.java) ?: return
        if (audio.ringerMode == AudioManager.RINGER_MODE_NORMAL &&
            Settings.System.getInt(context.contentResolver, Settings.System.SOUND_EFFECTS_ENABLED, 0) == 1
        ) audio.playSoundEffect(effect)
    }
    fun activate(dictate: Boolean) {
        when {
            dictation != null -> if (!dictation.isTranscribing) {
                cue(AudioManager.FX_KEYPRESS_DELETE)
                NotchDictation.stop()
            }
            state.isVoiceSessionActive -> {
                engine.cancelListening()
                cue(AudioManager.FX_KEYPRESS_DELETE)
            }
            !state.isSignedIn -> onOpenMainActivity("maria")
            state.isMeetingRecording -> engine.showToast("Finish meeting recording first.")
            dictate -> {
                cue(AudioManager.FX_KEYPRESS_RETURN)
                onStartDictation()
            }
            else -> {
                cue(AudioManager.FX_KEY_CLICK)
                onStartVoiceConversation()
            }
        }
    }
    val label = when {
        dictation?.isTranscribing == true -> "Transcribing"
        dictation != null -> "Stop dictation"
        state.isVoiceSessionActive -> "End Maria conversation"
        else -> "Talk to Maria"
    }
    @Composable
    fun Orb() {
        Box(
            Modifier.size(if (expanded) 44.dp else 48.dp)
                .clip(RoundedCornerShape(50))
                .combinedClickable(
                    role = Role.Button,
                    onClick = { activate(false) },
                    onDoubleClick = { activate(true) },
                    onLongClickLabel = if (expanded) "Fold notch" else "Expand notch",
                    onLongClick = toggleDetails
                )
                .semantics {
                    contentDescription = label
                    if (dictation == null && !state.isVoiceSessionActive) {
                        customActions = listOf(CustomAccessibilityAction("Start dictation") { activate(true); true })
                    }
                }
                .pointerInput(Unit) {
                    detectDragGestures { change, amount ->
                        change.consume()
                        onDragBy(amount.x, amount.y)
                    }
                },
            contentAlignment = Alignment.Center
        ) {
            val size = if (expanded) 28.dp else 36.dp
            val gradient = when {
                dictation != null -> DictationGradient
                state.isSpeaking || (!expanded && attention && !state.isVoiceSessionActive) -> AttentionGradient
                else -> null
            }
            MariaGlobeOrb(
                modifier = Modifier.mariaSpeechScale(state),
                size = size,
                isListening = state.isListening,
                isSpeaking = state.isSpeaking,
                isBusy = state.isThinking || state.isVoiceConnecting,
                isOffline = state.isOffline,
                gradient = gradient
            )
        }
    }
    if (!expanded) {
        Orb()
        return
    }

    Surface(
        modifier = Modifier.animateContentSize().width(width),
        shape = RoundedCornerShape(24.dp),
        color = NotchBlack,
        border = BorderStroke(1.dp, if (urgent) Color(0xFFA73838) else Color.White.copy(alpha = 0.17f)),
        shadowElevation = 8.dp
    ) {
        Column {
            Row(
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 3.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Orb()
                Column(
                    modifier = Modifier.weight(1f).heightIn(min = 44.dp)
                        .clickable(role = Role.Button, onClickLabel = "Toggle notch details", onClick = toggleDetails)
                        .padding(horizontal = 4.dp, vertical = 5.dp),
                    verticalArrangement = Arrangement.Center
                ) {
                    Text(
                        message ?: if (state.isOffline) "Maria offline" else "Maria",
                        color = if (state.notchToast?.isError == true) Color(0xFFFFA2A2) else Color.White,
                        fontSize = 13.sp, fontWeight = FontWeight.SemiBold, maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    primary?.subtitle?.takeIf { it.isNotBlank() && state.notchToast == null }?.let {
                        Text(it, color = NotchDetail, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (activities.size > 1) {
                    TextButton(onClick = {
                        showActivityList = !showActivityList
                    }, modifier = Modifier.heightIn(min = 44.dp)) {
                        Text("+${activities.size - 1}", fontSize = 11.sp, color = NotchDetail)
                    }
                }
                IconButton(onClick = toggleDetails, modifier = Modifier.size(44.dp)) {
                    Icon(
                        Icons.Default.ExpandLess,
                        contentDescription = "Fold notch",
                        tint = NotchDetail, modifier = Modifier.size(19.dp)
                    )
                }
            }
            if (expanded) {
                HorizontalDivider(color = Color.White.copy(alpha = 0.13f))
                Column(
                    Modifier.fillMaxWidth()
                        .heightIn(max = (config.screenHeightDp.dp * 0.55f).coerceIn(120.dp, 380.dp))
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    when {
                        showActivityList -> activities.forEach { item ->
                            Row(
                                Modifier.fillMaxWidth().heightIn(min = 44.dp)
                                    .clickable(role = Role.Button) {
                                        pinnedId = item.id
                                        showActivityList = false
                                    }.padding(4.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(item.title, color = Color.White, fontSize = 13.sp)
                            }
                        }
                        primary != null -> NotchActivityDetails(
                            primary, state, media, dictation, update, engine, onMediaAction, onOpenMainActivity, onCompleteUpdate
                        )
                        else -> Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("Ready when you are", color = NotchDetail, fontSize = 12.sp, modifier = Modifier.weight(1f))
                            IconButton(onClick = { onOpenMainActivity("maria") }) {
                                Icon(Icons.AutoMirrored.Filled.OpenInNew, "Open Maria in Rearvy", tint = Color.White)
                            }
                        }
                    }
                    if (state.isSignedIn && !showActivityList) {
                        Row {
                            when {
                                state.isMeetingRecording -> TextButton(onClick = engine::stopMeetingRecordingAndAnalyze) { Text("Stop & Save") }
                                state.isSavingMeetingNote -> Text("Saving meeting noteâ€¦", color = NotchDetail, fontSize = 12.sp)
                                !state.isVoiceSessionActive -> TextButton(onClick = onStartMeetingRecording) { Text("Note meeting") }
                            }
                            TextButton(onClick = { onOpenMainActivity("meeting-notes") }) { Text("Saved notes") }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun NotchActivityDetails(
    item: NotchActivity,
    state: MariaUiState,
    media: NotchMedia?,
    dictation: NotchDictation.Activity?,
    update: NotchPlayUpdate.Activity?,
    engine: MariaAssistantEngine,
    onMediaAction: (NotchMedia, NotchMediaAction) -> Unit,
    onOpenMainActivity: (route: String) -> Unit,
    onCompleteUpdate: () -> Unit
) {
    when (item.kind) {
        NotchActivityKind.MEDIA -> media?.let { MediaDetails(it, onMediaAction) }
        NotchActivityKind.VOICE, NotchActivityKind.REPLY -> {
            state.lastTranscript.takeIf { it.isNotBlank() }?.let { NotchDetailText(it, "You") }
            state.currentReply.takeIf { it.isNotBlank() }?.let { NotchDetailText(it, "Maria") }
            if (state.isListening) MariaSpeakingWaveform(level = state.micAmplitude)
            if (state.isVoiceSessionActive) TextButton(onClick = engine::cancelListening) { Text("Stop") }
        }
        NotchActivityKind.DICTATION -> {
            if (dictation?.isTranscribing == false) TextButton(onClick = NotchDictation::stop) { Text("Stop dictation") }
        }
        NotchActivityKind.UPDATE -> {
            item.subtitle?.let { NotchDetailText(it) }
            if (update?.status == InstallStatus.DOWNLOADED) {
                TextButton(onClick = onCompleteUpdate) { Text("Restart to update") }
            } else if (update?.status == InstallStatus.FAILED || update?.available == true) {
                TextButton(onClick = { onOpenMainActivity("update") }) {
                    Text(if (update.available) "Download update" else "Retry update")
                }
            }
        }
        NotchActivityKind.APPROVAL -> item.approval?.let { request ->
            request.summary.takeIf { it.isNotBlank() }?.let { NotchDetailText(it) }
            Row {
                TextButton(onClick = { engine.reviewApproval(request, true) }) { Text("Approve") }
                TextButton(onClick = { engine.reviewApproval(request, false) }) { Text("Decline") }
            }
        }
        NotchActivityKind.CLOUD -> item.cloud?.let { activity ->
            activity.detail?.takeIf { it.isNotBlank() }?.let { NotchDetailText(it) }
            activity.dueAt?.let { NotchDetailText(DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(it)), "Starts at") }
            notchReportedProgress(activity, System.currentTimeMillis())?.let { NotchDetailText(it) }
            activity.suggestion?.let { suggestion ->
                if (suggestion.why.isNotBlank() && suggestion.why != activity.detail) NotchDetailText(suggestion.why)
                if (suggestion.observed.isNotEmpty()) NotchDetailText(suggestion.observed.joinToString("\n"), "Observed")
                if (suggestion.hypotheses.isNotEmpty()) NotchDetailText(suggestion.hypotheses.joinToString("\n"), "Possible explanations")
                if (suggestion.checked.isNotEmpty()) NotchDetailText(suggestion.checked.joinToString("\n"), "Records checked")
                if (suggestion.nextStep.isNotBlank()) NotchDetailText(suggestion.nextStep, "Next step")
            }
            if (activity.steps.isNotEmpty()) {
                activity.steps.forEach { NotchDetailText("${it.label} Â· ${it.state}") }
            }
            activity.evidence.filter { activity.source != "work" && !it.href.isNullOrBlank() && it.label.isNotBlank() }.forEach { evidence ->
                TextButton(onClick = { engine.openNotchEvidence(activity, evidence) }) { Text(evidence.label) }
            }
            activity.actions.filter {
                it.id in setOf("start", "later", "dismiss", "stop-save") && activity.id != "meeting:live"
            }.forEach { action ->
                TextButton(onClick = { engine.handleIslandAction(activity, action.id) }) { Text(action.label) }
            }
            when {
                activity.kind == "meeting-notes" ->
                    TextButton(onClick = { onOpenMainActivity("meeting-notes") }) { Text("Saved notes") }
                activity.source == "calendar" ->
                    TextButton(onClick = { onOpenMainActivity("meetings") }) { Text("Ask in chat") }
                activity.source == "work" ->
                    TextButton(onClick = { onOpenMainActivity("automations") }) { Text("Open automations") }
            }
        }
        else -> {
            item.subtitle?.takeIf { it.isNotBlank() }?.let { NotchDetailText(it) }
            val route = if (item.kind == NotchActivityKind.WORK) "workers" else "maria"
            TextButton(onClick = { onOpenMainActivity(route) }) { Text("Open Rearvy") }
        }
    }
}

@Composable
private fun NotchDetailText(text: String, label: String? = null) {
    Column(Modifier.fillMaxWidth().padding(vertical = 3.dp)) {
        if (label != null) Text(label, color = NotchDetail, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
        Text(text, color = Color.White, fontSize = 13.sp)
    }
}

@Composable
private fun MediaDetails(media: NotchMedia, onAction: (NotchMedia, NotchMediaAction) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(media.title, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 2)
            media.artist?.let { Text(it, color = NotchDetail, fontSize = 12.sp, maxLines = 2) }
            Row {
                media.actions.forEach { action ->
                    val icon = when (action) {
                        NotchMediaAction.PREVIOUS -> Icons.Default.SkipPrevious
                        NotchMediaAction.PLAY -> Icons.Default.PlayArrow
                        NotchMediaAction.PAUSE -> Icons.Default.Pause
                        NotchMediaAction.NEXT -> Icons.Default.SkipNext
                    }
                    val label = when (action) {
                        NotchMediaAction.PREVIOUS -> "Previous"
                        NotchMediaAction.PLAY -> "Play"
                        NotchMediaAction.PAUSE -> "Pause"
                        NotchMediaAction.NEXT -> "Next"
                    }
                    IconButton(onClick = { onAction(media, action) }, modifier = Modifier.size(44.dp)) {
                        Icon(icon, label, tint = Color.White)
                    }
                }
            }
        }
        media.artwork?.let {
            Image(it.asImageBitmap(), null, Modifier.size(58.dp).clip(RoundedCornerShape(8.dp)), contentScale = ContentScale.Crop)
        }
    }
}
