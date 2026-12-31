package com.rearvy.android.service

import android.app.KeyguardManager
import android.content.Context
import android.graphics.Bitmap
import android.util.Base64
import com.rearvy.android.RearvyApplication
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream

/** Main-thread session. Only the current voice turn or an explicit Analyze tap can request a frame. */
internal object MariaVision {
    enum class Source { CAMERA, SCREEN }
    private class Session(val owner: Pair<String, String>, val read: () -> Bitmap?, val release: () -> Unit)
    private var session: Session? = null
    private val active = MutableStateFlow<Source?>(null)
    val source = active.asStateFlow()
    val error = MutableStateFlow<String?>(null)

    fun owner(context: Context): Pair<String, String>? {
        val container = (context.applicationContext as RearvyApplication).container
        return container.authManager.currentUser.value?.uid?.let { it to container.configStore.baseUrl.value }
    }

    fun start(context: Context, kind: Source, read: () -> Bitmap?, release: () -> Unit) {
        val owner = checkNotNull(owner(context))
        stop()
        error.value = null
        session = Session(owner, read, release)
        active.value = kind
    }

    fun stop() {
        val old = session
        session = null
        active.value = null
        old?.release?.invoke()
    }

    suspend fun snapshot(context: Context): String? = withContext(Dispatchers.Main.immediate) {
        val current = session ?: return@withContext null
        check(current.owner == owner(context) && !context.getSystemService(KeyguardManager::class.java).isDeviceLocked) {
            "Unlock your device and start sharing again."
        }
        val bitmap = checkNotNull(current.read()) { "Waiting for a frame. Try again in a moment." }
        val encoded = try {
            withContext(Dispatchers.Default) {
                val bytes = ByteArrayOutputStream()
                check(bitmap.compress(Bitmap.CompressFormat.JPEG, 78, bytes))
                "data:image/jpeg;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
            }
        } finally { bitmap.recycle() }
        check(session === current && current.owner == owner(context)) { "Sharing ended." }
        encoded
    }
}
