package com.rearvy.android.service

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.util.Locale

/** Device-only recognizer. Never retry a failed local recording on the network. */
internal object LocalSpeech {
    fun available(context: Context) = Build.VERSION.SDK_INT >= 31 &&
        SpeechRecognizer.isOnDeviceRecognitionAvailable(context)

    fun enabled(context: Context) = context.getSharedPreferences("maria-speech", 0).getBoolean("local", false)
    fun setEnabled(context: Context, value: Boolean) =
        context.getSharedPreferences("maria-speech", 0).edit().putBoolean("local", value).apply()

    private fun request() = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag())
        putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
    }

    fun download(context: Context) {
        check(Build.VERSION.SDK_INT >= 33 && available(context))
        val recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        try { recognizer.triggerModelDownload(request()) }
        finally { android.os.Handler(context.mainLooper).postDelayed({ recognizer.destroy() }, 5000) }
    }

    suspend fun listen(
        context: Context, stop: CompletableDeferred<Unit>? = null,
        level: (Float) -> Unit = {}, pcm: android.os.ParcelFileDescriptor? = null
    ): String =
        withContext(Dispatchers.Main.immediate) {
            check(Build.VERSION.SDK_INT >= 31 && available(context)) { "Offline speech is unavailable on this phone." }
            val recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
            val result = CompletableDeferred<String>()
            val segments = mutableListOf<String>()
            try {
                recognizer.setRecognitionListener(object : RecognitionListener {
                    private fun best(bundle: Bundle?) = bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull { it.isNotBlank() }?.trim().orEmpty()
                    override fun onSegmentResults(segmentResults: Bundle) {
                        best(segmentResults).takeIf { it.isNotEmpty() }?.let(segments::add)
                    }
                    override fun onEndOfSegmentedSession() {
                        result.complete(segments.joinToString(" "))
                    }
                    override fun onResults(bundle: Bundle?) {
                        result.complete(best(bundle).ifBlank { segments.joinToString(" ") })
                    }
                    override fun onError(error: Int) {
                        val message = when (error) {
                            SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE, SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED ->
                                "Install the offline speech language in Maria Vision or Android settings."
                            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "No speech detected."
                            else -> "Offline speech unavailable ($error). Check your microphone and language pack."
                        }
                        result.completeExceptionally(IllegalStateException(message))
                    }
                    override fun onRmsChanged(rmsdB: Float) = level((rmsdB / 10f).coerceIn(0f, 1f))
                    override fun onReadyForSpeech(params: Bundle?) = Unit
                    override fun onBeginningOfSpeech() = Unit
                    override fun onBufferReceived(buffer: ByteArray?) = Unit
                    override fun onEndOfSpeech() = Unit
                    override fun onPartialResults(partialResults: Bundle?) = Unit
                    override fun onEvent(eventType: Int, params: Bundle?) = Unit
                })
                val intent = request()
                if (pcm != null) {
                    check(Build.VERSION.SDK_INT >= 33)
                    intent.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, pcm)
                    intent.putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_AUDIO_SOURCE)
                    intent.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, 16000)
                    intent.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
                    intent.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, android.media.AudioFormat.ENCODING_PCM_16BIT)
                }
                recognizer.startListening(intent)
                val stopHandle = stop?.invokeOnCompletion { if (it == null) recognizer.stopListening() }
                try {
                    withTimeoutOrNull(30_000) { result.await() } ?: error("Offline speech timed out.")
                } finally { stopHandle?.dispose() }
            } finally {
                recognizer.cancel()
                recognizer.destroy()
            }
        }
}
