package com.rearvy.android.service

import android.app.*
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.Image
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.*
import androidx.core.app.NotificationCompat
import com.rearvy.android.MainActivity
import kotlin.math.roundToInt

class MariaProjectionService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var reader: ImageReader? = null
    private var latest: Image? = null
    private val callback = object : MediaProjection.Callback() {
        override fun onStop() = finishSharing()
        override fun onCapturedContentVisibilityChanged(isVisible: Boolean) {
            if (!isVisible) { latest?.close(); latest = null }
        }
    }
    private val watchdog = object : Runnable {
        override fun run() {
            if (getSystemService(KeyguardManager::class.java).isDeviceLocked) finishSharing()
            else handler.postDelayed(this, 1000)
        }
    }

    override fun onBind(intent: Intent?) = null

    @Suppress("DEPRECATION")
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "stop" || intent == null) {
            finishSharing()
            return START_NOT_STICKY
        }
        if (projection != null) return START_NOT_STICKY
        try {
            val owner = checkNotNull(MariaVision.owner(this))
            check(owner.first == intent.getStringExtra("uid") && owner.second == intent.getStringExtra("origin"))
            val data = checkNotNull(intent.getParcelableExtra<Intent>("consent"))
            val channel = "maria-screen-share"
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(channel, "Maria screen sharing", NotificationManager.IMPORTANCE_LOW)
            )
            val stop = PendingIntent.getService(this, 0, Intent(this, javaClass).setAction("stop"), PendingIntent.FLAG_IMMUTABLE)
            val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
            val notification = NotificationCompat.Builder(this, channel)
                .setSmallIcon(android.R.drawable.ic_menu_view).setContentTitle("Sharing your screen with Maria")
                .setContentText("One frame per question · Stops after 5 minutes")
                .setOngoing(true).setContentIntent(open).addAction(0, "Stop sharing", stop).build()
            if (Build.VERSION.SDK_INT >= 29) startForeground(5821, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
            else startForeground(5821, notification)
            val capture = checkNotNull(getSystemService(MediaProjectionManager::class.java)
                .getMediaProjection(Activity.RESULT_OK, data))
            projection = capture
            capture.registerCallback(callback, handler)
            val metrics = resources.displayMetrics
            val scale = minOf(1f, 1280f / maxOf(metrics.widthPixels, metrics.heightPixels))
            val width = (metrics.widthPixels * scale).roundToInt()
            val height = (metrics.heightPixels * scale).roundToInt()
            val frames = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 3)
            reader = frames
            frames.setOnImageAvailableListener({ source ->
                if (source === reader) source.acquireLatestImage()?.let { image ->
                    latest?.close()
                    latest = image
                }
            }, handler)
            display = checkNotNull(capture.createVirtualDisplay("Rearvy Maria", width, height, metrics.densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, frames.surface, null, handler))
            MariaVision.start(this, MariaVision.Source.SCREEN, ::snapshot) {
                release()
                stopSelf()
            }
            handler.postDelayed({ finishSharing() }, 300_000)
            handler.post(watchdog)
        } catch (_: Exception) {
            MariaVision.error.value = "Screen sharing could not start. Choose the screen again."
            finishSharing()
        }
        return START_NOT_STICKY
    }

    private fun snapshot(): Bitmap? {
        val image = latest ?: return null
        val plane = image.planes.first()
        val buffer = plane.buffer.duplicate()
        val rowBytes = image.width * plane.pixelStride
        // Some devices omit padding on the last row.
        val pixels = if (rowBytes == plane.rowStride) buffer else {
            java.nio.ByteBuffer.allocateDirect(rowBytes * image.height).apply {
                repeat(image.height) { y ->
                    buffer.limit(y * plane.rowStride + rowBytes)
                    buffer.position(y * plane.rowStride)
                    put(buffer)
                }
                rewind()
            }
        }
        return Bitmap.createBitmap(image.width, image.height, Bitmap.Config.ARGB_8888).apply {
            copyPixelsFromBuffer(pixels)
        }
    }

    private fun finishSharing() {
        if (projection != null && MariaVision.source.value == MariaVision.Source.SCREEN) MariaVision.stop()
        else { release(); stopSelf() }
    }

    private fun release() {
        handler.removeCallbacksAndMessages(null)
        latest?.close()
        latest = null
        display?.release()
        display = null
        reader?.close()
        reader = null
        projection?.unregisterCallback(callback)
        projection?.stop()
        projection = null
        stopForeground(STOP_FOREGROUND_REMOVE)
    }

    override fun onDestroy() {
        if (projection != null && MariaVision.source.value == MariaVision.Source.SCREEN) MariaVision.stop()
        release()
        super.onDestroy()
    }
}
