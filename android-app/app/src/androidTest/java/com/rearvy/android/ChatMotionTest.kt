package com.rearvy.android

import android.media.MediaMetadataRetriever
import androidx.core.content.FileProvider
import androidx.test.platform.app.InstrumentationRegistry
import com.rearvy.android.util.decodeMotionCards
import com.rearvy.android.util.renderMotion
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class ChatMotionTest {
    @Test fun rendersDecodableAnimatedMp4() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val cards = decodeMotionCards("""[
            {"title":"Meet Rearvy","detail":"A workspace for your business","graphic":"orbit"},
            {"title":"Ask Maria","detail":"Turn a question into a plan","graphic":"chart"},
            {"title":"Start a chat","detail":"One conversation at a time","graphic":"check"}
        ]""")
        val file = renderMotion(context.cacheDir, cards, 3, false)
        val reader = MediaMetadataRetriever()
        try {
            val uri = FileProvider.getUriForFile(context, context.packageName + ".motion", file)
            reader.setDataSource(context, uri)
            assertEquals("video/mp4", reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_MIMETYPE))
            assertTrue(reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)!!.toLong() in 2900..3100)
            val start = checkNotNull(reader.getFrameAtTime(300_000, MediaMetadataRetriever.OPTION_CLOSEST))
            val later = checkNotNull(reader.getFrameAtTime(1_500_000, MediaMetadataRetriever.OPTION_CLOSEST))
            assertFalse(start.sameAs(later))
            assertTrue(start.height > start.width)
        } finally {
            reader.release()
            file.delete()
        }
    }
}
