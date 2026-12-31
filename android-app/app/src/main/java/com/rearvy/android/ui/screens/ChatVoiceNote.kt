package com.rearvy.android.ui.screens

import android.media.AudioAttributes
import android.media.MediaDataSource
import android.media.MediaPlayer
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.sp
import com.rearvy.android.ui.theme.RearvyColors
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable
internal fun ChatVoiceNote(load: suspend () -> ByteArray) {
    val scope = rememberCoroutineScope()
    val player = remember { mutableStateOf<MediaPlayer?>(null) }
    var loading by remember { mutableStateOf(false) }
    var playing by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf(false) }

    fun release() {
        val current = player.value
        player.value = null
        current?.release()
        playing = false
        loading = false
    }

    DisposableEffect(Unit) { onDispose { release() } }

    TextButton(enabled = !loading, onClick = {
        val current = player.value
        if (current != null) {
            if (playing) current.pause() else current.start()
            playing = !playing
        } else {
            loading = true
            error = false
            scope.launch {
                try {
                    val bytes = load()
                    val next = MediaPlayer()
                    player.value = next
                    next.setAudioAttributes(AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build())
                    next.setDataSource(VoiceNoteData(bytes))
                    next.setOnPreparedListener {
                        if (player.value === it) {
                            it.start()
                            playing = true
                            loading = false
                        }
                    }
                    next.setOnCompletionListener { if (player.value === it) playing = false }
                    next.setOnErrorListener { failed, _, _ ->
                        if (player.value === failed) {
                            release()
                            error = true
                        }
                        true
                    }
                    next.prepareAsync()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    release()
                    error = true
                }
            }
        }
    }) {
        Text(when {
            loading -> "Loading voice note…"
            playing -> "Pause voice note"
            error -> "Retry voice note"
            else -> "Play voice note"
        })
    }
    if (error) Text("Voice note unavailable", color = RearvyColors.TextMuted, fontSize = 12.sp)
}

private class VoiceNoteData(private val bytes: ByteArray) : MediaDataSource() {
    override fun getSize(): Long = bytes.size.toLong()

    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
        if (size == 0) return 0
        if (position < 0 || position >= bytes.size) return -1
        val start = position.toInt()
        val copied = minOf(size, bytes.size - start)
        bytes.copyInto(buffer, offset, start, start + copied)
        return copied
    }

    override fun close() = Unit
}
