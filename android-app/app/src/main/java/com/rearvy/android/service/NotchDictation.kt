package com.rearvy.android.service

import android.os.SystemClock
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

internal object NotchDictation {
    data class Activity(val startedAt: Long, val isTranscribing: Boolean = false)

    private val current = MutableStateFlow<Activity?>(null)
    val activity = current.asStateFlow()
    private var finish: (() -> Unit)? = null

    fun started(stopRecording: () -> Unit) {
        finish = stopRecording
        current.value = Activity(SystemClock.elapsedRealtime())
    }

    fun transcribing() {
        finish = null
        current.value = current.value?.copy(isTranscribing = true)
    }

    fun cleared() {
        finish = null
        current.value = null
    }

    fun stop() { finish?.invoke() }
}
