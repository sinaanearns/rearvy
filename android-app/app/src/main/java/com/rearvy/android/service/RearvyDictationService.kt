package com.rearvy.android.service

import android.Manifest
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.pm.PackageManager
import android.inputmethodservice.InputMethodService
import android.os.PersistableBundle
import android.text.InputType
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import androidx.annotation.StringRes
import androidx.core.content.ContextCompat
import com.rearvy.android.R
import com.rearvy.android.RearvyApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch

class RearvyDictationService : InputMethodService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val recorder = AudioRecorderHelper()
    private val container get() = (application as RearvyApplication).container
    private var timeout: Job? = null
    private var submission: Job? = null
    private var inputViewActive = false
    private var editorSession = 0
    private data class CaptureAccount(val userId: String, val baseUrl: String)
    private var captureAccount: CaptureAccount? = null
    private var keyboard: RearvyKeyboardView? = null

    override fun onCreateInputView(): View = RearvyKeyboardView(
        context = this,
        type = { currentInputConnection?.commitText(it, 1) },
        backspace = {
            currentInputConnection?.let { connection ->
                if (!connection.getSelectedText(0).isNullOrEmpty()) {
                    connection.commitText("", 1)
                } else if (!connection.deleteSurroundingTextInCodePoints(1, 0)) {
                    sendDownUpKeyEvents(KeyEvent.KEYCODE_DEL)
                }
            }
        },
        enter = {
            val editor = currentInputEditorInfo
            if (editor?.actionLabel != null && editor.actionId != 0) {
                currentInputConnection?.performEditorAction(editor.actionId)
            } else if (!sendDefaultEditorAction(true)) {
                sendKeyChar('\n')
            }
        },
        toggleDictation = {
            if (recorder.isRecording.value) finishDictation() else startDictation()
        },
        cancelDictation = ::discardDictation,
        changeKeyboard = {
            discardDictation()
            getSystemService(InputMethodManager::class.java)?.showInputMethodPicker()
        }
    ).also { keyboard = it }

    override fun onStartInput(attribute: EditorInfo?, restarting: Boolean) {
        super.onStartInput(attribute, restarting)
        endEditorSession()
    }

    override fun onStartInputView(info: EditorInfo?, restarting: Boolean) {
        super.onStartInputView(info, restarting)
        activeKeyboard = this
        inputViewActive = true
        val caps = info?.inputType?.let { currentInputConnection?.getCursorCapsMode(it) } ?: 0
        keyboard?.startEditor(info, caps != 0)
        render()
    }

    override fun onFinishInputView(finishingInput: Boolean) {
        if (activeKeyboard === this) activeKeyboard = null
        inputViewActive = false
        endEditorSession()
        super.onFinishInputView(finishingInput)
    }

    override fun onFinishInput() {
        if (activeKeyboard === this) activeKeyboard = null
        inputViewActive = false
        endEditorSession()
        super.onFinishInput()
    }

    override fun onDestroy() {
        if (activeKeyboard === this) activeKeyboard = null
        discardDictation()
        scope.cancel()
        super.onDestroy()
    }

    override fun onEvaluateFullscreenMode(): Boolean = false

    private fun startDictation() {
        if (!canDictate() || submission != null || NotchDictation.activity.value != null) return
        val state = container.mariaEngine.uiState.value
        if (state.isMeetingRecording || state.isVoiceSessionActive) {
            render(R.string.dictation_mic_error)
            return
        }
        val userId = container.authManager.currentUser.value?.uid
        if (userId == null) {
            render(R.string.dictation_sign_in)
            return
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            render(R.string.dictation_permission)
            return
        }
        if (!recorder.start(scope, maxDurationMs = MAX_RECORDING_MS)) {
            render(R.string.dictation_mic_error)
            return
        }
        captureAccount = CaptureAccount(userId, container.configStore.baseUrl.value)
        NotchDictation.started(::finishDictation)
        render(R.string.dictation_listening)
        timeout = scope.launch {
            delay(MAX_RECORDING_MS)
            finishDictation()
        }
    }

    private fun finishDictation() {
        if (!recorder.isRecording.value || submission != null) return
        val session = editorSession
        val account = captureAccount ?: return
        timeout?.cancel()
        timeout = null
        val job = scope.launch(start = CoroutineStart.LAZY) {
            var message = R.string.dictation_ready
            try {
                val wav = recorder.stopAndGetWav()
                ensureActive()
                if (!isCaptureAccountCurrent(account)) return@launch
                if (wav == null) {
                    message = R.string.dictation_no_audio
                    return@launch
                }

                val result = container.repository.transcribeAudio(wav)
                ensureActive()
                if (!isCaptureAccountCurrent(account)) return@launch
                val text = result.getOrNull()?.text?.trim()
                val editor = currentInputConnection.takeIf {
                    session == editorSession && canDictate()
                }
                message = when {
                    result.isFailure -> R.string.dictation_network_error
                    text.isNullOrEmpty() -> R.string.dictation_no_audio
                    else -> deliverDictationTranscript(text, { editor?.commitText(it, 1) == true }, ::copyTranscript)
                }
            } finally {
                submission = null
                captureAccount = null
                NotchDictation.cleared()
                render(message.takeIf { session == editorSession })
            }
        }
        submission = job
        NotchDictation.transcribing()
        render(R.string.dictation_processing)
        job.start()
    }

    private fun discardDictation() {
        val ownsRecording = captureAccount != null
        editorSession++
        captureAccount = null
        timeout?.cancel()
        timeout = null
        if (submission == null) recorder.cancel()
        submission?.cancel()
        if (ownsRecording) NotchDictation.cleared()
        render()
    }

    private fun endEditorSession() {
        if (submission == null) {
            discardDictation()
        } else {
            // A stopped recording can finish after focus moves, but cannot type into the new field.
            editorSession++
            render()
        }
    }

    private fun canDictate(): Boolean {
        val editor = currentInputEditorInfo ?: return false
        return inputViewActive && acceptsDictation(editor.inputType, editor.imeOptions)
    }

    private fun isCaptureAccountCurrent(account: CaptureAccount): Boolean =
        account.userId == container.authManager.currentUser.value?.uid &&
            account.baseUrl == container.configStore.baseUrl.value

    private fun render(@StringRes message: Int? = null) {
        val available = canDictate()
        val processing = submission != null
        val recording = recorder.isRecording.value && captureAccount != null && !processing
        val status = when {
            !available -> R.string.dictation_unavailable
            message != null -> message
            processing -> R.string.dictation_processing
            else -> R.string.dictation_ready
        }
        keyboard?.renderDictation(available, recording, processing, status)
    }

    companion object {
        private var activeKeyboard: RearvyDictationService? = null

        internal fun startFromOrb(): Boolean {
            val keyboard = activeKeyboard ?: return false
            if (keyboard.canDictate()) keyboard.startDictation()
            else keyboard.render(R.string.dictation_unavailable)
            return true
        }

        internal const val MAX_RECORDING_MS = 60_000L
    }
}


@StringRes
internal fun deliverDictationTranscript(
    text: String,
    insert: (String) -> Boolean,
    copy: (String) -> Boolean
): Int = when {
    insert(text) -> R.string.dictation_inserted
    copy(text) -> R.string.dictation_copied
    else -> R.string.dictation_insert_error
}

internal fun acceptsDictation(inputType: Int, imeOptions: Int = 0): Boolean {
    if (imeOptions and EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING != 0) return false
    if (inputType and InputType.TYPE_MASK_CLASS != InputType.TYPE_CLASS_TEXT) return false
    return when (inputType and InputType.TYPE_MASK_VARIATION) {
        InputType.TYPE_TEXT_VARIATION_PASSWORD,
        InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD,
        InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD -> false
        else -> true
    }
}

internal fun android.content.Context.copyTranscript(text: String): Boolean {
    val clipboard = getSystemService(ClipboardManager::class.java) ?: return false
    val clip = ClipData.newPlainText(getString(R.string.dictation_clipboard_label), text)
    clip.description.extras = PersistableBundle().apply {
        putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true)
    }
    return runCatching { clipboard.setPrimaryClip(clip) }.isSuccess
}
