package com.rearvy.android.service

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.util.Base64
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import kotlin.math.sqrt

internal class MariaVoiceSession(
    private val onPhase: (Phase) -> Unit,
    private val onLevel: (Float) -> Unit,
    private val onUserText: (turnId: Int, text: String) -> Unit,
    private val onReplyText: (turnId: Int, text: String) -> Unit,
    private val askRearvy: suspend (turnId: Int, request: String) -> String
) {
    enum class Phase { LISTENING, THINKING, SPEAKING }

    private data class Playback(val generation: Int, val audio: ByteArray?)
    private data class ToolCall(
        val job: Job,
        val segment: Int,
        val turnId: Int,
        var result: String? = null,
        var cancelled: Boolean = false
    )

    private val mediaLock = Any()
    private var track: AudioTrack? = null
    private var generation = 0
    private var framesWritten = 0L
    @Volatile private var muted = false
    private var localSpeech: android.speech.tts.TextToSpeech? = null

    suspend fun runHosted(
        context: android.content.Context,
        repository: com.rearvy.android.data.repository.RearvyRepository,
        finished: (() -> Unit)?,
        onCaptureFinished: (() -> Unit)?
    ) {
        val ready = kotlinx.coroutines.CompletableDeferred<Boolean>()
        val speech = android.speech.tts.TextToSpeech(context) { ready.complete(it == 0) }
        localSpeech = speech
        try {
            var turn = 0
            while (true) {
                onPhase(Phase.LISTENING)
                val local = LocalSpeech.enabled(context) ||
                    (context.applicationContext as com.rearvy.android.RearvyApplication).container.mariaEngine.uiState.value.isOffline
                val deviceText = if (local) LocalSpeech.listen(context, level = onLevel) else null
                val audio = if (!local) captureVoiceTurn(onLevel) ?: run {
                    if (turn > 0) return
                    error("No speech detected. Check your microphone and try again.")
                } else null
                onPhase(Phase.THINKING)
                onCaptureFinished?.invoke()
                val text = deviceText ?: repository.transcribeAudio(checkNotNull(audio)).getOrThrow().text.trim()
                check(text.isNotEmpty()) { "Maria couldn’t hear that clearly. Please try again." }
                if (isMariaGoodbyePhrase(text)) return
                onUserText(++turn, text)
                val answer = askRearvy(turn, text)
                if (parsePhoneCommand(text)?.quietAfter(answer) == true) {
                    finished?.invoke()
                    return
                }
                if (!muted) {
                    check(kotlinx.coroutines.withTimeoutOrNull(4000) { ready.await() } == true) {
                        "Enable Android text-to-speech for spoken replies. Your reply is available as text."
                    }
                    onPhase(Phase.SPEAKING)
                    speakAnswer(speech, answer)
                }
                finished?.invoke()
                if (muted || onCaptureFinished != null) return
            }
        } finally {
            localSpeech = null
            speech.stop()
            speech.shutdown()
        }
    }

    fun setMuted(value: Boolean) {
        if (value) localSpeech?.stop()
        synchronized(mediaLock) {
            muted = value
            track?.setVolume(if (muted) 0f else 1f)
        }
    }

    @SuppressLint("MissingPermission")
    suspend fun run(token: String) {
        val events = Channel<String>(256)
        val playback = Channel<Playback>(96)
        var record: AudioRecord? = null
        var echoCanceler: AcousticEchoCanceler? = null
        val endpoint = "https://agents.assemblyai.com/v1/ws".toHttpUrl()
            .newBuilder().addQueryParameter("token", token).build()
        val socket = client.newWebSocket(Request.Builder().url(endpoint).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                if (!webSocket.send(mariaVoiceSessionUpdate)) events.close(voiceConnectionError())
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                if (events.trySend(text).isFailure) events.close(voiceConnectionError())
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                events.close(voiceConnectionError())
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                events.close(if (code == 1000) null else voiceConnectionError())
            }
        })

        try {
            withTimeout(15_000) {
                while (true) {
                    when (parseEvent(events.receive())?.text("type")) {
                        "session.ready" -> break
                        "session.error", "error" -> throw voiceConnectionError()
                    }
                }
            }
            val inputBytes = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            val outputBytes = AudioTrack.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
            check(inputBytes > 0 && outputBytes > 0) { "Maria couldn’t initialize audio on this device." }
            val microphone = AudioRecord(
                MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                maxOf(inputBytes, FRAME_SAMPLES * 4)
            )
            record = microphone
            check(microphone.state == AudioRecord.STATE_INITIALIZED) { "Maria couldn’t open the microphone." }
            echoCanceler = runCatching {
                if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(microphone.audioSessionId) else null
            }.getOrNull()
            runCatching { echoCanceler?.enabled = true }
            synchronized(mediaLock) {
                track = AudioTrack.Builder()
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                    .setAudioFormat(
                        AudioFormat.Builder()
                            .setSampleRate(SAMPLE_RATE)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .build()
                    )
                    .setBufferSizeInBytes(maxOf(outputBytes, FRAME_SAMPLES * 6))
                    .setTransferMode(AudioTrack.MODE_STREAM)
                    .build()
                check(track?.state == AudioTrack.STATE_INITIALIZED) { "Maria couldn’t open the speaker." }
                track?.setVolume(if (muted) 0f else 1f)
            }
            microphone.startRecording()
            check(microphone.recordingState == AudioRecord.RECORDSTATE_RECORDING) { "Maria couldn’t start listening." }

            coroutineScope {
                val tracker = MariaTurnTracker()
                val tools = mutableMapOf<String, ToolCall>()
                val seenCalls = mutableSetOf<String>()
                var idle: Job? = null
                var quietClose: Job? = null
                var acceptingAudio = false
                var endedReply = false

                fun armIdle(ms: Long = IDLE_TIMEOUT_MS) {
                    idle?.cancel()
                    idle = launch {
                        delay(ms)
                        events.close()
                    }
                }

                fun disarmQuietClose() {
                    quietClose?.cancel()
                    quietClose = null
                }

                fun armQuietClose() {
                    disarmQuietClose()
                    quietClose = launch {
                        delay(QUIET_CLOSE_MS)
                        if (tracker.fillerOnly && tools.isEmpty()) events.close()
                    }
                }

                fun flushReadyTools() {
                    if (tracker.awaitingReplyDone) return
                    val readyIds = tools.entries
                        .filter { (_, call) ->
                            !call.cancelled && call.result != null && !tracker.isStaleSegment(call.segment)
                        }
                        .map { it.key }
                    if (readyIds.isEmpty()) return
                    for (id in readyIds) {
                        val call = tools.remove(id) ?: continue
                        val value = call.result ?: continue
                        tracker.onToolResultSent()
                        socket.send(buildJsonObject {
                            put("type", "tool.result")
                            put("call_id", id)
                            put("result", value)
                        }.toString())
                        armIdle()
                    }
                }

                fun cancelStaleTools() {
                    val staleIds = tools.entries
                        .filter { (_, call) -> tracker.isStaleSegment(call.segment) }
                        .map { it.key }
                    for (id in staleIds) {
                        tools.remove(id)?.let {
                            it.cancelled = true
                            it.job.cancel()
                        }
                    }
                }

                onPhase(Phase.LISTENING)
                armIdle(IDLE_TIMEOUT_MS)
                val captureJob = launch(Dispatchers.IO) { capture(microphone, socket) }
                val playbackJob = launch(Dispatchers.IO) {
                    for (frame in playback) {
                        if (frame.audio != null) {
                            playFrame(frame, frame.audio)
                        } else {
                            while (synchronized(mediaLock) {
                                val output = track
                                output != null && frame.generation == generation &&
                                    (output.playbackHeadPosition.toLong() and 0xffffffffL) < framesWritten
                            }) delay(15)
                            launch(Dispatchers.Main.immediate) {
                                if (synchronized(mediaLock) { generation == frame.generation } && endedReply && tools.isEmpty()) {
                                    onPhase(Phase.LISTENING)
                                }
                            }
                        }
                    }
                }
                try {
                    for (raw in events) {
                        val event = parseEvent(raw) ?: continue
                        when (event.text("type")) {
                            "input.speech.started" -> {
                                tracker.onSpeechStarted()
                                flushPlayback()
                                acceptingAudio = false
                                if (tools.isEmpty()) {
                                    onPhase(Phase.LISTENING)
                                    armIdle()
                                }
                            }
                            "transcript.user" -> {
                                val text = event.text("text").trim()
                                when (tracker.onUserTranscript(text)) {
                                    MariaTurnTracker.TranscriptKind.EMPTY -> Unit
                                    MariaTurnTracker.TranscriptKind.GOODBYE -> break
                                    MariaTurnTracker.TranscriptKind.FILLER -> {
                                        acceptingAudio = false
                                        flushPlayback()
                                        armQuietClose()
                                    }
                                    MariaTurnTracker.TranscriptKind.REAL -> {
                                        disarmQuietClose()
                                        cancelStaleTools()
                                        onUserText(tracker.speechSegment.coerceAtLeast(1), text)
                                        onPhase(Phase.THINKING)
                                        armIdle()
                                    }
                                }
                            }
                            "reply.started" -> {
                                tracker.onReplyStarted(event.text("reply_id"))
                                acceptingAudio = tracker.acceptsAudio()
                                endedReply = false
                                armIdle()
                            }
                            "reply.audio" -> if (acceptingAudio && tracker.acceptsAudio()) {
                                val audio = Base64.decode(event.text("data"), Base64.DEFAULT)
                                if (audio.isEmpty() || audio.size % 2 != 0) continue
                                onPhase(Phase.SPEAKING)
                                check(playback.trySend(Playback(generation, audio)).isSuccess) {
                                    "Maria’s audio connection couldn’t keep up."
                                }
                                armIdle()
                            }
                            "transcript.agent" -> {
                                val interrupted = event["interrupted"] == JsonPrimitive(true)
                                if (tracker.acceptsAgentTranscript(event.text("reply_id"), interrupted)) {
                                    event.text("text").trim()
                                        .takeIf(String::isNotEmpty)
                                        ?.let { onReplyText(tracker.speechSegment.coerceAtLeast(1), it) }
                                }
                            }
                            "tool.call" -> {
                                val id = event.text("call_id")
                                if (id.isBlank() || !seenCalls.add(id)) continue
                                val callSegment = tracker.speechSegment
                                val callTurnId = callSegment.coerceAtLeast(1)
                                if (tracker.fillerOnly) {
                                    tools[id] = ToolCall(
                                        job = Job().apply { complete() },
                                        segment = callSegment,
                                        turnId = callTurnId,
                                        result = buildJsonObject {
                                            put("status", "ignored")
                                            put("message", "That was only a murmur; say nothing.")
                                        }.toString()
                                    )
                                    flushReadyTools()
                                    continue
                                }
                                val request = (event["arguments"] as? JsonObject)?.text("request").orEmpty().trim()
                                onPhase(Phase.THINKING)
                                armIdle(125_000)
                                val job = launch(start = CoroutineStart.LAZY) {
                                    val answer = try {
                                        require(event.text("name") == "ask_rearvy" && request.length in 1..4_000 && seenCalls.size <= 12)
                                        askRearvy(callTurnId, request)
                                    } catch (e: CancellationException) {
                                        throw e
                                    } catch (_: Exception) {
                                        "Rearvy couldn’t complete that request."
                                    }
                                    val entry = tools[id]
                                    if (entry != null && !entry.cancelled && !tracker.isStaleSegment(entry.segment)) {
                                        entry.result = buildJsonObject {
                                            put("message", prepareMariaSpeechText(answer))
                                        }.toString()
                                        flushReadyTools()
                                    } else {
                                        tools.remove(id)
                                    }
                                }
                                tools[id] = ToolCall(job = job, segment = callSegment, turnId = callTurnId)
                                job.start()
                            }
                            "reply.done" -> {
                                val id = event.text("reply_id")
                                val interrupted = event.text("status") == "interrupted"
                                tracker.onReplyDone(id, interrupted)
                                acceptingAudio = false
                                endedReply = true
                                if (interrupted) {
                                    val toolId = id.takeIf { it.startsWith("fc-") }?.removePrefix("fc-")
                                    toolId?.let {
                                        tools.remove(it)?.let { call ->
                                            call.cancelled = true
                                            call.job.cancel()
                                        }
                                    }
                                    flushPlayback()
                                    onPhase(Phase.LISTENING)
                                } else {
                                    flushReadyTools()
                                    if (tools.isEmpty()) {
                                        check(playback.trySend(Playback(generation, null)).isSuccess)
                                    }
                                }
                                if (tools.isEmpty()) armIdle()
                            }
                            "session.ended" -> break
                            "session.error", "error" -> throw voiceConnectionError()
                        }
                    }
                } finally {
                    idle?.cancel()
                    quietClose?.cancel()
                    captureJob.cancel()
                    playbackJob.cancel()
                    tools.values.forEach { it.job.cancel() }
                }
            }
        } finally {
            socket.send("""{"type":"session.end"}""")
            if (!socket.close(1000, null)) socket.cancel()
            events.cancel()
            playback.cancel()
            runCatching { record?.stop() }
            echoCanceler?.release()
            record?.release()
            synchronized(mediaLock) {
                track?.release()
                track = null
            }
        }
    }

    private suspend fun capture(record: AudioRecord, socket: WebSocket) = coroutineScope {
        val samples = ShortArray(FRAME_SAMPLES)
        var offset = 0
        while (isActive) {
            val size = record.read(samples, offset, samples.size - offset, AudioRecord.READ_NON_BLOCKING)
            check(size >= 0) { "Maria lost access to the microphone." }
            offset += size
            if (offset < samples.size) {
                delay(8)
                continue
            }
            offset = 0
            val pcm = ByteArray(samples.size * 2)
            var energy = 0L
            samples.forEachIndexed { index, sample ->
                val value = sample.toInt()
                pcm[index * 2] = value.toByte()
                pcm[index * 2 + 1] = (value shr 8).toByte()
                energy += value.toLong() * value
            }
            val rms = (sqrt(energy.toDouble() / samples.size) / 32768).toFloat()
            onLevel(sqrt(((rms - 0.009f) / 0.12f).coerceIn(0f, 1f)))
            check(socket.queueSize() < 512_000 && socket.send(buildJsonObject {
                put("type", "input.audio")
                put("audio", Base64.encodeToString(pcm, Base64.NO_WRAP))
            }.toString())) { "Maria’s voice connection was interrupted." }
        }
    }

    private suspend fun playFrame(frame: Playback, bytes: ByteArray) {
        var offset = 0
        while (offset < bytes.size) {
            val written = synchronized(mediaLock) {
                val output = track ?: return
                if (frame.generation != generation) return
                if (output.playState != AudioTrack.PLAYSTATE_PLAYING) output.play()
                output.write(bytes, offset, bytes.size - offset, AudioTrack.WRITE_NON_BLOCKING).also {
                    if (it > 0) framesWritten += it / 2
                }
            }
            check(written >= 0) { "Maria’s audio playback stopped." }
            if (written == 0) delay(10)
            offset += written
        }
    }

    private fun flushPlayback() = synchronized(mediaLock) {
        generation++
        track?.pause()
        track?.flush()
        framesWritten = 0
    }

    private fun parseEvent(raw: String): JsonObject? =
        runCatching { Json.parseToJsonElement(raw) as? JsonObject }.getOrNull()

    private fun JsonObject.text(key: String): String = (get(key) as? JsonPrimitive)?.content.orEmpty()
    private fun voiceConnectionError() = IllegalStateException("Maria’s live voice is unavailable. Try again in a moment.")

    private companion object {
        const val SAMPLE_RATE = 24_000
        const val FRAME_SAMPLES = 480
        const val IDLE_TIMEOUT_MS = 40_000L
        const val QUIET_CLOSE_MS = 8_000L
        val client = OkHttpClient()
    }
}
