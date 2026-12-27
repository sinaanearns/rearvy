package com.rearvy.android.ui.screens

import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ChatPdfTest {
    @Test fun longReplyCreatesReadablePages() {
        val file = File.createTempFile("reply", ".pdf", InstrumentationRegistry.getInstrumentation().targetContext.cacheDir)
        try {
            file.outputStream().use { writeChatPdf("Market summary ₹ 123.45\n".repeat(140), it) }
            val renderer = PdfRenderer(ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY))
            try {
                assertTrue(renderer.pageCount >= 3)
            } finally {
                renderer.close()
            }
        } finally {
            file.delete()
        }
    }
}
