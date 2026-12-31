package com.rearvy.android

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import androidx.test.platform.app.InstrumentationRegistry
import com.rearvy.android.service.LocalSpeech
import com.rearvy.android.service.MariaVision
import com.rearvy.android.util.recognizeDocument
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.junit.Assert.*
import org.junit.Test

class LightweightDeviceTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    @Test fun offlineSpeechFromPcm() = runBlocking {
        val file = java.io.File(context.cacheDir, "offline-test.pcm")
        org.junit.Assume.assumeTrue(file.exists() && android.os.Build.VERSION.SDK_INT >= 33 && LocalSpeech.available(context))
        val pipe = android.os.ParcelFileDescriptor.createPipe()
        val writer = launch(Dispatchers.IO) {
            android.os.ParcelFileDescriptor.AutoCloseOutputStream(pipe[1]).use { output ->
                file.inputStream().use { input ->
                    val chunk = ByteArray(1600)
                    while (true) {
                        val count = input.read(chunk)
                        if (count < 0) break
                        output.write(chunk, 0, count)
                        kotlinx.coroutines.delay(50)
                    }
                }
            }
        }
        pipe[0].use {
            val text = LocalSpeech.listen(context, pcm = it)
            writer.join()
            assertTrue("Synthetic recognition returned '${text.take(60)}'", text.contains("time", ignoreCase = true))
        }
    }
    private fun fixture(): Bitmap {
        val image = Bitmap.createBitmap(900, 300, Bitmap.Config.ARGB_8888)
        image.eraseColor(Color.WHITE)
        Canvas(image).drawText("INVOICE 4521", 65f, 170f, Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = 88f })
        return image
    }
    @Test fun latinOcrReadsSyntheticScan() = runBlocking {
        val image = fixture()
        try {
            assertTrue(recognizeDocument(image).contains("4521"))
        } finally { image.recycle() }
    }
    @Test fun framesOnlyExistDuringSharing() = runBlocking {
        withContext(Dispatchers.Main) {
            assertNull(MariaVision.snapshot(context))
            if (MariaVision.owner(context) != null) {
                var released = false
                MariaVision.start(context, MariaVision.Source.CAMERA, ::fixture) { released = true }
                try { assertTrue(MariaVision.snapshot(context)!!.startsWith("data:image/jpeg;base64,")) }
                finally { MariaVision.stop() }
                assertTrue(released)
                assertNull(MariaVision.snapshot(context))
            }
            android.util.Log.i("RearvyDeviceTest", "Local speech available: " + LocalSpeech.available(context))
            Unit
        }
    }
}
