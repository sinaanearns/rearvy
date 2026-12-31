package com.rearvy.android.util

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlinx.coroutines.tasks.await
import kotlin.math.roundToInt

/** Play services supplies the Latin-script model on demand. No image upload. */
internal suspend fun recognizeDocument(bitmap: Bitmap): String {
    val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    try {
        return recognizer.process(InputImage.fromBitmap(bitmap, 0)).await().text.trim()
    } catch (error: com.google.mlkit.common.MlKitException) {
        throw IllegalArgumentException("Text recognition is unavailable. Connect to download the language model and retry.", error)
    } finally {
        recognizer.close()
    }
}

internal suspend fun readPage(page: PdfRenderer.Page): String {
    if (android.os.Build.VERSION.SDK_INT >= 35) {
        val text = page.textContents.joinToString("\n") { it.text }
        if (text.isNotBlank()) return text
    }
    val scale = 1600f / maxOf(page.width, page.height)
    val bitmap = Bitmap.createBitmap((page.width * scale).roundToInt().coerceAtLeast(1),
        (page.height * scale).roundToInt().coerceAtLeast(1), Bitmap.Config.ARGB_8888)
    try {
        bitmap.eraseColor(Color.WHITE)
        page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
        return recognizeDocument(bitmap)
    } finally { bitmap.recycle() }
}
