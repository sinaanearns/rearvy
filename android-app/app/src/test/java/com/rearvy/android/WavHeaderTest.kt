package com.rearvy.android

import com.rearvy.android.service.WavEncoder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WavHeaderTest {
    @Test
    fun `recordings reject missing audio and digital silence before upload`() {
        assertNull(WavEncoder.encodeRecording(ByteArray(638) { 1 }, 16_000))
        assertNull(WavEncoder.encodeRecording(ByteArray(32_000), 16_000))
    }

    @Test
    fun `silent emulator input with signed conversion noise is rejected`() {
        val noise = byteArrayOf(2, 0, -2, -1, 1, 0, -1, -1)
        assertNull(WavEncoder.encodeRecording(ByteArray(32_000) { noise[it % noise.size] }, 16_000))
        assertNull(WavEncoder.encodeRecording(ByteArray(641) { 42 }, 16_000))
    }

    @Test
    fun `quiet input after initial silence remains intact`() {
        for (sample in listOf(3, -3, 256, -32768)) {
            val pcm = ByteArray(640).apply {
                this[638] = sample.toByte()
                this[639] = (sample shr 8).toByte()
            }
            val wav = requireNotNull(WavEncoder.encodeRecording(pcm, 16_000))
            assertArrayEquals(pcm, wav.copyOfRange(44, wav.size))
        }
    }

    @Test
    fun `encodePcm16ToWav produces valid RIFF WAVE header matching backend isRiffWave`() {
        val pcm = ByteArray(320) { 1 }
        val wav = WavEncoder.encodePcm16ToWav(pcm, sampleRate = 16_000, channels = 1, bitsPerSample = 16)

        assertEquals(44 + pcm.size, wav.size)
        assertEquals("RIFF", String(wav.copyOfRange(0, 4)))
        assertEquals("WAVE", String(wav.copyOfRange(8, 12)))
        assertEquals("fmt ", String(wav.copyOfRange(12, 16)))
        assertEquals("data", String(wav.copyOfRange(36, 40)))
    }
}
