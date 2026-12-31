package com.rearvy.android.service

import android.os.SystemClock
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull

/** End after a pause, with a hard cap even if the room is noisy. */
internal class VoiceTurnGate {
    // Use the quietest recent peaks as a floor so steady room noise cannot hold a turn open.
    private val peaks = FloatArray(20)
    private var samples = 0
    private var voiced = 0
    private var lastSpeech = 0L
    // The orb follows this frame, not the 1.1 second pause used to finish a turn.
    var speechLevel = 0f
        private set
    val heardSpeech get() = voiced >= 3

    fun done(elapsedMs: Long, amplitude: Float): Boolean {
        peaks[samples % peaks.size] = amplitude
        samples++
        val threshold = if (samples < peaks.size) 0.015f else noiseThreshold()
        speechLevel = if (amplitude >= threshold) amplitude else 0f
        // A delayed poll can skip every quiet frame between isolated peaks.
        if (!heardSpeech && elapsedMs - lastSpeech > 300) voiced = 0
        if (speechLevel > 0f) {
            voiced++
            lastSpeech = elapsedMs
        }
        if (elapsedMs >= 25_000) return true
        if (heardSpeech) return elapsedMs - lastSpeech >= 1100
        // Allow a word starting just before the silence deadline to reach three frames.
        return elapsedMs >= 10_000 && (voiced == 0 || elapsedMs >= 10_300)
    }

    private fun noiseThreshold(): Float {
        val sorted = peaks.sortedArray()
        val floor = sorted[3]
        val upper = sorted[16]
        // The first window has no baseline. Retract provisional detections only
        // for steady input, never for a quiet interval following actual words.
        if (samples == peaks.size && floor >= 0.015f && sorted.last() <= sorted.first() * 1.15f) {
            voiced = 0
        }
        // A full window of connected speech can have no silent frames. Keep
        // syllable peaks above the gate even when the lower percentile rises.
        val multiplier = if (upper >= floor * 1.5f) 1.35f else 2.2f
        return (floor * multiplier).coerceAtLeast(0.015f)
    }
}

internal suspend fun captureVoiceTurn(level: (Float) -> Unit): ByteArray? = coroutineScope {
    val recorder = AudioRecorderHelper()
    check(recorder.start(this, maxDurationMs = 26_000)) { "Could not open the microphone." }
    val gate = VoiceTurnGate()
    val start = SystemClock.elapsedRealtime()
    try {
        do {
            delay(60)
            val amplitude = recorder.amplitude.value
            val finished = gate.done(SystemClock.elapsedRealtime() - start, amplitude)
            level(gate.speechLevel)
        } while (!finished)
        recorder.stopAndGetWav()?.takeIf { gate.heardSpeech }
    } finally {
        recorder.cancel()
        level(0f)
    }
}

internal suspend fun speakAnswer(engine: TextToSpeech, answer: String) {
    val done = CompletableDeferred<Boolean>()
    engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
        override fun onStart(id: String?) = Unit
        override fun onDone(id: String?) { done.complete(true) }
        override fun onError(id: String?) { done.complete(false) }
        override fun onStop(id: String?, interrupted: Boolean) { done.complete(true) }
    })
    val spoken = answer.take(TextToSpeech.getMaxSpeechInputLength())
    val started = engine.speak(spoken, TextToSpeech.QUEUE_FLUSH, null, "rearvy-turn")
    if (started != TextToSpeech.SUCCESS || withTimeoutOrNull(90_000) { done.await() } != true) {
        engine.stop()
        error("Playback failed. Check Android text-to-speech settings. Your reply is available as text.")
    }
}
