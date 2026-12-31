package com.rearvy.android.util

import android.graphics.*
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.util.UUID
import kotlin.math.*

@Serializable
internal data class MotionCard(val title: String, val detail: String, val graphic: String)

internal fun decodeMotionCards(raw: String): List<MotionCard> {
    val payload = raw.trim().removePrefix("\u0060\u0060\u0060json").removePrefix("\u0060\u0060\u0060").removeSuffix("\u0060\u0060\u0060").trim()
    return Json.decodeFromString<List<MotionCard>>(payload).also { cards ->
        require(cards.size in 3..6 && cards.all {
            it.title.isNotBlank() && it.title.length <= 40 && it.detail.length <= 68 &&
                it.graphic in setOf("orbit", "chart", "check", "play") &&
                (it.title + it.detail).none(Char::isISOControl)
        })
    }
}

internal fun motionDuration(prompt: String): Int {
    val match = Regex("""(?i)\b(\d+(?:\.\d+)?)[ -]*(s|secs?|seconds?|min|minutes?)\b""").find(prompt) ?: return 12
    val seconds = match.groupValues[1].toDouble() * if (match.groupValues[2].startsWith("m", true)) 60 else 1
    return seconds.roundToInt()
}

private const val FPS = 24

// Use the encoder's own YUV planes. Pixel and row strides vary across hardware codecs.
private class FrameBuffer(val width: Int, val height: Int) {
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    private val pixels = IntArray(width * height)
    private val y = ByteArray(width)
    private val u = ByteArray(width / 2)
    private val v = ByteArray(width / 2)

    fun write(image: android.media.Image) {
        bitmap.getPixels(pixels, 0, width, 0, 0, width, height)
        val planes = image.planes
        fun row(index: Int, line: Int, bytes: ByteArray) {
            val plane = planes[index]
            val offset = line * plane.rowStride
            val buffer = plane.buffer
            if (plane.pixelStride == 1) {
                buffer.position(offset)
                buffer.put(bytes)
            } else {
                for (x in bytes.indices) buffer.put(offset + x * plane.pixelStride, bytes[x])
            }
        }
        for (line in 0 until height) {
            for (x in 0 until width) {
                val color = pixels[line * width + x]
                val r = color shr 16 and 255
                val g = color shr 8 and 255
                val b = color and 255
                y[x] = (((66*r + 129*g + 25*b + 128) shr 8) + 16).toByte()
                if (line % 2 == 0 && x % 2 == 0) {
                    u[x/2] = (((-38*r - 74*g + 112*b + 128) shr 8) + 128).toByte()
                    v[x/2] = (((112*r - 94*g - 18*b + 128) shr 8) + 128).toByte()
                }
            }
            row(0, line, y)
            if (line % 2 == 0) {
                row(1, line / 2, u)
                row(2, line / 2, v)
            }
        }
    }
}

internal suspend fun renderMotion(
    cache: File, cards: List<MotionCard>, seconds: Int, wide: Boolean
): File = withContext(Dispatchers.Default) {
    require(seconds in 3..60 && cards.size in 3..6)
    val directory = File(cache, "motion").apply { mkdirs() }
    directory.listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - 86_400_000L }?.forEach { it.delete() }
    val file = File(directory, UUID.randomUUID().toString() + ".mp4")
    val frame = if (wide) FrameBuffer(960, 544) else FrameBuffer(544, 960)
    val encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
    try {
        val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, frame.width, frame.height).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible)
            setInteger(MediaFormat.KEY_FRAME_RATE, FPS)
            setInteger(MediaFormat.KEY_BIT_RATE, 2_500_000)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
        }
        encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        encoder.start()
        val muxer = MediaMuxer(file.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        try {
            withTimeout(180_000) {
                val info = MediaCodec.BufferInfo()
                var track = -1
                var input = 0
                var samples = 0
                val total = seconds * FPS
                while (true) {
                    currentCoroutineContext().ensureActive()
                    val slot = if (input <= total) encoder.dequeueInputBuffer(5_000) else -1
                    if (slot >= 0) {
                        val end = input == total
                        if (!end) {
                            drawMotion(frame.canvas, cards, input.toFloat() / total)
                            frame.write(checkNotNull(encoder.getInputImage(slot)))
                        }
                        encoder.queueInputBuffer(slot, 0, if (end) 0 else frame.width * frame.height * 3 / 2,
                            input * 1_000_000L / FPS, if (end) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0)
                        input++
                    }
                    val output = encoder.dequeueOutputBuffer(info, if (slot < 0) 5_000L else 0L)
                    if (output == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        track = muxer.addTrack(encoder.outputFormat)
                        muxer.start()
                    } else if (output >= 0) {
                        if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                            muxer.writeSampleData(track, checkNotNull(encoder.getOutputBuffer(output)), info)
                            samples++
                        }
                        encoder.releaseOutputBuffer(output, false)
                        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
                    }
                }
                check(samples == total)
                muxer.stop()
            }
        } finally {
            muxer.release()
        }
        file
    } catch (failure: Throwable) {
        file.delete()
        throw failure
    } finally {
        encoder.release()
        frame.bitmap.recycle()
    }
}

private fun drawMotion(canvas: Canvas, cards: List<MotionCard>, time: Float) {
    val stage = time * cards.size
    val index = stage.toInt()
    val card = cards[index]
    val t = stage - index
    val rise = 1f - (1f - min(1f, t * 4)).pow(3)
    val width = canvas.width.toFloat()
    val height = canvas.height.toFloat()
    val wide = width > height
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    val accent = if (index % 2 == 0) 0xff89caff.toInt() else 0xffa99aff.toInt()
    paint.shader = RadialGradient(width * (.5f + .3f * sin(time * 6.28f)), height * .26f,
        height * .85f, 0xff303d83.toInt(), 0xff080b1c.toInt(), Shader.TileMode.CLAMP)
    canvas.drawPaint(paint)
    paint.shader = null
    paint.color = accent
    paint.strokeCap = Paint.Cap.ROUND
    paint.strokeWidth = 6f
    canvas.save()
    canvas.translate(width * if (wide) .25f else .5f, height * if (wide) .5f else .36f)
    val zoom = .75f + rise * .25f + t * .08f
    canvas.scale(zoom, zoom)
    paint.style = Paint.Style.STROKE
    paint.alpha = 70
    canvas.drawCircle(0f, 0f, 144f, paint)
    paint.alpha = 255
    canvas.drawArc(-144f, -144f, 144f, 144f, -90f, 360f * t, false, paint)
    when (card.graphic) {
        "chart" -> for (i in 0..4) {
            val x = (i - 2) * 35f
            paint.strokeWidth = 20f
            canvas.drawLine(x, 66f, x, 66f - (35f + i * 26f) * (rise - i * .09f).coerceAtLeast(0f), paint)
        }
        "check" -> {
            paint.strokeWidth = 16f
            canvas.drawLine(-64f, 0f, -64f + 45f * rise, 45f * rise, paint)
            canvas.drawLine(-19f, 45f, -19f + 88f * rise, 45f - 95f * rise, paint)
        }
        "play" -> {
            paint.style = Paint.Style.FILL
            canvas.drawPath(Path().apply { moveTo(-42f, -66f); lineTo(70f, 0f); lineTo(-42f, 66f); close() }, paint)
        }
        else -> repeat(3) {
            canvas.rotate(60f + 50f * time)
            canvas.drawOval(-105f, -40f, 105f, 40f, paint)
            paint.style = Paint.Style.FILL
            canvas.drawCircle(105f * cos(t * 6.28f), 40f * sin(t * 6.28f), 10f, paint)
            paint.style = Paint.Style.STROKE
        }
    }
    canvas.restore()
    val center = if (wide) width * .71f else width * .5f
    var baseline = height * (if (wide) .43f else .64f) + 32f * (1f - rise)
    fun caption(text: String, size: Float, title: Boolean) {
        paint.style = Paint.Style.FILL
        paint.textAlign = Paint.Align.CENTER
        paint.typeface = if (title) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        paint.color = if (title) Color.WHITE else 0xffc4d2f3.toInt()
        paint.alpha = (255 * rise * min(1f, (1f - t) * 10)).toInt()
        paint.textSize = size
        val lines = text.split(" ").fold(mutableListOf("")) { lines, word ->
            val next = (lines.last() + " " + word).trim()
            if (paint.measureText(next) > 434f && lines.last().isNotEmpty()) lines.add(word)
            else lines[lines.lastIndex] = next
            lines
        }
        val widest = lines.maxOf { paint.measureText(it) }
        paint.textSize *= min(1f, min(434f / widest, 120f / (lines.size * size)))
        for (line in lines) {
            canvas.drawText(line, center, baseline, paint)
            baseline += paint.textSize * 1.2f
        }
        baseline += 12f
    }
    caption(card.title, 48f, true)
    caption(card.detail, 26f, false)
}
