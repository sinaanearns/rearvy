package com.rearvy.android.ui.screens

import android.graphics.pdf.PdfDocument
import android.text.StaticLayout
import android.text.TextPaint
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.OutputStream

internal val chatToolShortcuts = listOf(
    "Computer research" to "/computer research ",
    "Make PDF" to "/pdf ",
    "Trading" to "/trade ",
    "All tools" to "/tools "
)

@Composable
internal fun rememberChatPdfExporter(): (String) -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var pending by rememberSaveable { mutableStateOf<String?>(null) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/pdf")) { uri ->
        val text = pending
        pending = null
        if (uri != null && text != null) scope.launch {
            val message = try {
                withContext(Dispatchers.IO) {
                    checkNotNull(context.contentResolver.openOutputStream(uri, "wt")).use { writeChatPdf(text, it) }
                }
                "PDF saved"
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                "Could not save the PDF. Try a different folder."
            }
            Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
        }
    }
    return { text ->
        pending = text
        try {
            picker.launch("Rearvy.pdf")
        } catch (_: android.content.ActivityNotFoundException) {
            pending = null
            Toast.makeText(context, "No document picker available", Toast.LENGTH_SHORT).show()
        }
    }
}

// A4 in points. Break at layout line boundaries so no line straddles two pages.
internal fun writeChatPdf(text: String, output: OutputStream) {
    val paint = TextPaint(TextPaint.ANTI_ALIAS_FLAG).apply { textSize = 12f }
    val layout = StaticLayout.Builder.obtain(text, 0, text.length, paint, 499)
        .setLineSpacing(3f, 1f).build()
    val pdf = PdfDocument()
    try {
        var first = 0
        var number = 1
        while (first < layout.lineCount) {
            val top = layout.getLineTop(first)
            var end = first + 1
            while (end < layout.lineCount && layout.getLineBottom(end) - top <= 734) end++
            val page = pdf.startPage(PdfDocument.PageInfo.Builder(595, 842, number).create())
            try {
                with(page.canvas) {
                    drawText("Rearvy   /   $number", 48f, 813f, paint)
                    translate(48f, 48f - top)
                    clipRect(0, top, 499, layout.getLineBottom(end - 1))
                    layout.draw(this)
                }
            } finally {
                pdf.finishPage(page)
            }
            first = end
            number++
        }
        pdf.writeTo(output)
    } finally {
        pdf.close()
    }
}
