package com.rearvy.android.ui.screens

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.media.projection.MediaProjectionManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.view.LifecycleCameraController
import androidx.camera.view.PreviewView
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.rearvy.android.service.LocalSpeech
import com.rearvy.android.service.MariaProjectionService
import com.rearvy.android.service.MariaVision
import com.rearvy.android.ui.theme.RearvyColors
import com.rearvy.android.viewmodel.MariaUiState
import com.rearvy.android.viewmodel.MariaViewModel
import kotlinx.coroutines.delay

@Composable
internal fun MariaVisionDialog(model: MariaViewModel, state: MariaUiState, close: () -> Unit) {
    val context = LocalContext.current
    val owner = remember { MariaVision.owner(context) }
    val source by MariaVision.source.collectAsState()
    val failure by MariaVision.error.collectAsState()
    var camera by remember { mutableStateOf(false) }
    var question by remember { mutableStateOf("") }
    var notice by remember { mutableStateOf("") }
    var offline by remember { mutableStateOf(LocalSpeech.enabled(context)) }
    val supported = remember { LocalSpeech.available(context) }
    var countdown by remember { mutableIntStateOf(0) }

    val cameraPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        camera = it
        if (!it) notice = "Camera permission was declined."
    }
    val micPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        if (it) model.startListening() else notice = "Microphone permission was declined."
    }
    val projection = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null && owner != null && owner == MariaVision.owner(context)) {
            runCatching {
                ContextCompat.startForegroundService(context, Intent(context, MariaProjectionService::class.java)
                    .putExtra("consent", result.data).putExtra("uid", owner.first).putExtra("origin", owner.second))
            }.onFailure { notice = "Unable to start screen sharing." }
        }
    }
    fun stop() {
        countdown = 0
        camera = false
        MariaVision.stop()
        model.cancelListening()
    }
    fun dismiss() { stop(); close() }
    DisposableEffect(Unit) { onDispose { stop() } }
    LaunchedEffect(countdown, source) {
        if (source != MariaVision.Source.SCREEN) countdown = 0
        else if (countdown > 0) {
            delay(1000)
            countdown--
            if (countdown == 0) model.askVision(question.ifBlank { "Explain the current screen." })
        }
    }

    AlertDialog(
        onDismissRequest = ::dismiss,
        containerColor = RearvyColors.Card,
        title = { Text("Maria Vision") },
        text = {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Each question sends one current frame to Rearvy for analysis. Avoid sharing private information.")
                if (camera) CameraPreview { camera = false }
                if (source == null && !camera) {
                    Row {
                        TextButton(onClick = {
                            notice = ""
                            if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED)
                                camera = true else cameraPermission.launch(Manifest.permission.CAMERA)
                        }) { Text("Camera") }
                        TextButton(onClick = {
                            notice = ""
                            projection.launch(context.getSystemService(MediaProjectionManager::class.java).createScreenCaptureIntent())
                        }) { Text("Share screen") }
                    }
                } else {
                    TextButton(onClick = ::stop) { Text("Stop sharing") }
                    val screen = source == MariaVision.Source.SCREEN
                    if (screen) Text("Sharing for up to 5 minutes. Ask, then switch to the app within 5 seconds. You can also ask from Maria’s notch.")
                    OutlinedTextField(question, { question = it.take(500) }, label = { Text("Ask about this view") },
                        enabled = countdown == 0, maxLines = 3)
                    TextButton(enabled = source != null && !state.isThinking && !state.isVoiceSessionActive, onClick = {
                        if (screen) countdown = if (countdown == 0) 5 else 0
                        else model.askVision(question.ifBlank { "Describe what the camera sees." })
                    }) { Text(if (countdown > 0) "Cancel capture ($countdown)" else if (screen) "Ask in 5 seconds" else "Analyze frame") }
                }
                TextButton(enabled = countdown == 0 && (!state.isThinking || state.isVoiceSessionActive), onClick = {
                    if (state.isVoiceSessionActive) model.cancelListening()
                    else micPermission.launch(Manifest.permission.RECORD_AUDIO)
                }) { Text(if (state.isVoiceSessionActive) "Stop voice" else "Talk to Maria") }
                if (state.isListening) Text("Listening…")
                if (state.isThinking) Text("Thinking…")
                if (state.lastTranscript.isNotBlank() && state.currentReply.isNotBlank()) Text(state.currentReply)
                (failure ?: state.errorMessage ?: notice).takeIf { it.isNotBlank() }?.let { Text(it) }
                HorizontalDivider()
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("Offline speech", modifier = Modifier.weight(1f))
                    Switch(checked = offline, enabled = (supported || offline) && !state.isVoiceSessionActive, onCheckedChange = {
                        offline = it
                        LocalSpeech.setEnabled(context, it)
                    })
                }
                Text(if (supported) "Transcribe chat dictation and Maria voice on this phone. Online questions still send text."
                    else "Android’s on-device recognizer is unavailable. You can still type local commands.")
                if (supported && Build.VERSION.SDK_INT >= 33) TextButton(onClick = {
                    notice = runCatching { LocalSpeech.download(context); "Requested the device language pack." }
                        .getOrDefault("Open Android speech settings to install a language.")
                }) { Text("Download speech language") }
                Text("Try “battery level” or “free disk space” offline. For scanned documents, use Attach a file.")
            }
        },
        confirmButton = { TextButton(onClick = ::dismiss) { Text("Done") } }
    )
}

@Composable
private fun CameraPreview(closed: () -> Unit) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current
    val controller = remember { LifecycleCameraController(context).apply { setEnabledUseCases(0) } }
    val preview = remember { PreviewView(context).apply { implementationMode = PreviewView.ImplementationMode.COMPATIBLE } }
    AndroidView(factory = { preview }, modifier = Modifier.fillMaxWidth().height(182.dp).clipToBounds())
    LifecycleStartEffect(controller) {
        try {
            preview.controller = controller
            controller.bindToLifecycle(lifecycle)
            MariaVision.start(context, MariaVision.Source.CAMERA, {
                preview.bitmap?.let { original ->
                    val scale = minOf(1f, 1024f / maxOf(original.width, original.height))
                    val small = Bitmap.createScaledBitmap(original, (original.width * scale).toInt(), (original.height * scale).toInt(), true)
                    if (small !== original) original.recycle()
                    small
                }
            }) {
                preview.controller = null
                controller.unbind()
                closed()
            }
            val ready = controller.initializationFuture
            ready.addListener({
                if (preview.controller === controller && runCatching { ready.get() }.isFailure) {
                    MariaVision.error.value = "Camera unavailable. Check Android camera access."
                    MariaVision.stop()
                }
            }, ContextCompat.getMainExecutor(context))
        } catch (_: Exception) {
            controller.unbind()
            closed()
            MariaVision.error.value = "Could not open the camera."
        }
        onStopOrDispose {
            if (MariaVision.source.value == MariaVision.Source.CAMERA) MariaVision.stop()
        }
    }
}
