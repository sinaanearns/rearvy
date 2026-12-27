package com.rearvy.android.service

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import kotlin.math.abs

object WavEncoder {
    // Silent input on API 35 can carry conversion noise of ±2 PCM16 counts.
    private const val SILENCE_PEAK = 2

    internal fun encodeRecording(pcm: ByteArray, sampleRate: Int): ByteArray? {
        val minimumBytes = sampleRate / 50 * 2 // 20 ms of mono PCM16
        if (pcm.size < minimumBytes || pcm.size % 2 != 0) return null
        for (offset in pcm.indices step 2) {
            val sample = (pcm[offset + 1].toInt() shl 8) or (pcm[offset].toInt() and 0xff)
            if (abs(sample) > SILENCE_PEAK) return encodePcm16ToWav(pcm, sampleRate)
        }
        return null
    }

    fun encodePcm16ToWav(
        pcmData: ByteArray,
        sampleRate: Int = 16_000,
        channels: Int = 1,
        bitsPerSample: Int = 16
    ): ByteArray {
        val totalDataLen = pcmData.size + 36
        val byteRate = sampleRate * channels * bitsPerSample / 8
        val blockAlign = (channels * bitsPerSample / 8).toShort()
        val header = ByteArray(44)

        // "RIFF" chunk descriptor
        header[0] = 'R'.code.toByte()
        header[1] = 'I'.code.toByte()
        header[2] = 'F'.code.toByte()
        header[3] = 'F'.code.toByte()
        writeIntLE(header, 4, totalDataLen)
        header[8] = 'W'.code.toByte()
        header[9] = 'A'.code.toByte()
        header[10] = 'V'.code.toByte()
        header[11] = 'E'.code.toByte()

        // "fmt " sub-chunk
        header[12] = 'f'.code.toByte()
        header[13] = 'm'.code.toByte()
        header[14] = 't'.code.toByte()
        header[15] = ' '.code.toByte()
        writeIntLE(header, 16, 16) // PCM sub-chunk size
        writeShortLE(header, 20, 1.toShort()) // AudioFormat = 1 (PCM)
        writeShortLE(header, 22, channels.toShort())
        writeIntLE(header, 24, sampleRate)
        writeIntLE(header, 28, byteRate)
        writeShortLE(header, 32, blockAlign)
        writeShortLE(header, 34, bitsPerSample.toShort())

        // "data" sub-chunk
        header[36] = 'd'.code.toByte()
        header[37] = 'a'.code.toByte()
        header[38] = 't'.code.toByte()
        header[39] = 'a'.code.toByte()
        writeIntLE(header, 40, pcmData.size)

        return header + pcmData
    }

    private fun writeIntLE(buffer: ByteArray, offset: Int, value: Int) {
        buffer[offset] = (value and 0xff).toByte()
        buffer[offset + 1] = ((value shr 8) and 0xff).toByte()
        buffer[offset + 2] = ((value shr 16) and 0xff).toByte()
        buffer[offset + 3] = ((value shr 24) and 0xff).toByte()
    }

    private fun writeShortLE(buffer: ByteArray, offset: Int, value: Short) {
        val intVal = value.toInt()
        buffer[offset] = (intVal and 0xff).toByte()
        buffer[offset + 1] = ((intVal shr 8) and 0xff).toByte()
    }
}

class AudioRecorderHelper {
    private val sampleRate = 16_000
    private val channelConfig = AudioFormat.CHANNEL_IN_MONO
    private val audioFormat = AudioFormat.ENCODING_PCM_16BIT

    private var audioRecord: AudioRecord? = null
    private var recordingJob: Job? = null
    private var pcmBuffer: ByteArrayOutputStream? = null

    private val _isRecording = MutableStateFlow(false)
    val isRecording: StateFlow<Boolean> = _isRecording.asStateFlow()

    private val _amplitude = MutableStateFlow(0f)
    val amplitude: StateFlow<Float> = _amplitude.asStateFlow()

    @SuppressLint("MissingPermission")
    fun start(scope: CoroutineScope, maxDurationMs: Long = 60_000L): Boolean {
        if (_isRecording.value) return true

        val minBuf = AudioRecord.getMinBufferSize(sampleRate, channelConfig, audioFormat)
        if (minBuf <= 0) return false
        val bufferSize = maxOf(minBuf * 2, sampleRate)

        val record = try {
            AudioRecord(
                MediaRecorder.AudioSource.MIC,
                sampleRate,
                channelConfig,
                audioFormat,
                bufferSize
            )
        } catch (_: Throwable) {
            return false
        }

        if (record.state != AudioRecord.STATE_INITIALIZED) {
            record.release()
            return false
        }

        try {
            record.startRecording()
        } catch (_: RuntimeException) {
            record.release()
            return false
        }
        val buffer = ByteArrayOutputStream()
        pcmBuffer = buffer
        audioRecord = record
        _isRecording.value = true

        val startTime = System.currentTimeMillis()
        recordingJob = scope.launch(Dispatchers.IO) {
            val shortChunk = ShortArray(1024)
            val byteChunk = ByteArray(shortChunk.size * 2)
            try {
                while (isActive && _isRecording.value) {
                    if (System.currentTimeMillis() - startTime >= maxDurationMs) {
                        break
                    }
                    val read = record.read(shortChunk, 0, shortChunk.size)
                    if (read < 0) {
                        // A failed input must not dispatch a partial voice command.
                        // A normal stop can also interrupt a pending read.
                        if (isActive && _isRecording.value) buffer.reset()
                        break
                    }
                    if (read > 0) {
                        var peak = 0
                        for (i in 0 until read) {
                            val s = shortChunk[i].toInt()
                            val a = abs(s)
                            if (a > peak) peak = a
                            byteChunk[i * 2] = (s and 0xff).toByte()
                            byteChunk[i * 2 + 1] = ((s shr 8) and 0xff).toByte()
                        }
                        synchronized(buffer) {
                            buffer.write(byteChunk, 0, read * 2)
                        }
                        _amplitude.value = (peak / 32767f).coerceIn(0f, 1f)
                    }
                }
            } finally {
                _amplitude.value = 0f
            }
        }
        return true
    }

    suspend fun stopAndGetWav(): ByteArray? {
        val record = audioRecord ?: return null
        val buffer = pcmBuffer
        val job = recordingJob
        audioRecord = null
        pcmBuffer = null
        recordingJob = null
        _isRecording.value = false
        _amplitude.value = 0f
        job?.cancel()
        return withContext(Dispatchers.IO + NonCancellable) {
            try {
                record.stop()
            } catch (_: IllegalStateException) {
            } finally {
                job?.join()
                record.release()
            }
            val rawPcm = buffer?.toByteArray() ?: return@withContext null
            WavEncoder.encodeRecording(rawPcm, sampleRate)
        }
    }

    fun cancel() {
        _isRecording.value = false
        _amplitude.value = 0f
        recordingJob?.cancel()
        recordingJob = null
        val record = audioRecord
        audioRecord = null
        pcmBuffer = null
        try {
            record?.stop()
        } catch (_: Throwable) {
        } finally {
            record?.release()
        }
    }
}
