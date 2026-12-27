package com.rearvy.android.util

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream

internal const val CHAT_GIF_PREFIX = "data:image/gif;base64,"
// Leave room for base64 expansion and the rest of the Firestore message document.
internal const val MAX_CHAT_GIF_BYTES = 700 * 1024

internal suspend fun readChatGif(context: Context, uri: Uri): String = withContext(Dispatchers.IO) {
    val bytes = context.contentResolver.openInputStream(uri)?.use(::readBoundedGif)
        ?: throw IOException("Couldn’t open this GIF.")
    require(isChatGif(bytes)) { "Choose a valid GIF up to 2,048 pixels wide and tall." }
    CHAT_GIF_PREFIX + Base64.encodeToString(bytes, Base64.NO_WRAP)
}

internal suspend fun chatGifPreview(dataUrl: String): String? = withContext(Dispatchers.Default) {
    val bytes = Base64.decode(dataUrl.removePrefix(CHAT_GIF_PREFIX), Base64.NO_WRAP)
    val options = BitmapFactory.Options().apply { inSampleSize = 2 }
    val frame = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options) ?: return@withContext null
    try {
        val out = ByteArrayOutputStream()
        if (frame.compress(Bitmap.CompressFormat.JPEG, 80, out)) {
            "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
        } else null
    } finally {
        frame.recycle()
    }
}

internal fun readBoundedGif(input: InputStream): ByteArray {
    val output = ByteArrayOutputStream()
    val buffer = ByteArray(8192)
    while (true) {
        val count = input.read(buffer)
        if (count == -1) break
        require(output.size() + count <= MAX_CHAT_GIF_BYTES) { "Choose a GIF smaller than 700 KB." }
        output.write(buffer, 0, count)
    }
    return output.toByteArray()
}

internal fun isChatGif(bytes: ByteArray): Boolean {
    if (bytes.size < 14 || bytes.last() != 0x3b.toByte()) return false
    val signature = bytes.decodeToString(endIndex = 6)
    if (signature != "GIF87a" && signature != "GIF89a") return false
    fun dimension(offset: Int) = (bytes[offset].toInt() and 0xff) or
        ((bytes[offset + 1].toInt() and 0xff) shl 8)

    return dimension(6) in 1..2048 && dimension(8) in 1..2048
}
