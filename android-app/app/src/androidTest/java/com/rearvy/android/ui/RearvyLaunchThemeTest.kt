package com.rearvy.android.ui

import android.content.ComponentName
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Build
import android.view.ContextThemeWrapper
import androidx.test.platform.app.InstrumentationRegistry
import com.rearvy.android.MainActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class RearvyLaunchThemeTest {
    @Test
    @Suppress("DEPRECATION")
    fun launcherUsesAMutedGrayMarkOnACharcoalBackground() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val activity = context.packageManager.getActivityInfo(ComponentName(context, MainActivity::class.java), 0)
        val launchTheme = ContextThemeWrapper(context, activity.themeResource)
        val usesSystemSplash = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
        val charcoal = Color.rgb(19, 19, 19)
        val mutedGray = Color.rgb(126, 126, 126)
        if (usesSystemSplash) {
            val background = launchTheme.obtainStyledAttributes(intArrayOf(android.R.attr.windowSplashScreenBackground))
            try {
                assertEquals(charcoal, background.getColor(0, Color.TRANSPARENT))
            } finally {
                background.recycle()
            }
        }
        val artworkAttribute = if (usesSystemSplash) {
            android.R.attr.windowSplashScreenAnimatedIcon
        } else {
            android.R.attr.windowBackground
        }
        val attributes = launchTheme.obtainStyledAttributes(intArrayOf(artworkAttribute))
        val artwork = try {
            requireNotNull(attributes.getDrawable(0))
        } finally {
            attributes.recycle()
        }
        val size = (288 * context.resources.displayMetrics.density).toInt()
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        artwork.setBounds(0, 0, size, size)
        artwork.draw(Canvas(bitmap))

        val expectedBackground = if (usesSystemSplash) Color.TRANSPARENT else charcoal
        assertEquals(expectedBackground, bitmap.getPixel(size / 2, size / 5))
        assertEquals(expectedBackground, bitmap.getPixel(size / 5, size / 2))
        val pixels = IntArray(size * size)
        bitmap.getPixels(pixels, 0, size, 0, 0, size, size)
        assertTrue("The mark should render in muted gray", pixels.count { it == mutedGray } > size * size / 100)

        // Sample inside the two dark details in logo-relative coordinates.
        val width = if (usesSystemSplash) size * 0.52f else 104f * context.resources.displayMetrics.density
        fun logoPixel(x: Float, y: Float) = bitmap.getPixel(
            (size / 2 + (x - 0.5f) * width).toInt(),
            (size / 2 + (y - 0.5f) * width).toInt(),
        )
        for (detail in listOf(logoPixel(0.34f, 0.74f), logoPixel(0.60f, 0.52f))) {
            assertTrue("The logo details should be opaque", Color.alpha(detail) >= 250)
            assertTrue("The dot and oval must remain darker than charcoal", Color.luminance(detail) < Color.luminance(charcoal))
        }
    }
}
