package com.rearvy.android.service

import android.content.Context
import android.graphics.PixelFormat
import android.view.Gravity
import android.view.View
import android.view.WindowManager

/** Main-thread owned overlay. Its only job is to hold the display awake without intercepting input. */
internal class ScreenAwakeWindow(context: Context) : AutoCloseable {
    private val windows = context.getSystemService(WindowManager::class.java)
    private val view = View(context)
    private var attached = false

    fun attach() {
        if (attached) return
        val params = WindowManager.LayoutParams(
            1, 1, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            title = "RearvyScreenAwake"
        }
        windows.addView(view, params)
        attached = true
    }

    override fun close() {
        if (!attached) return
        windows.removeViewImmediate(view)
        attached = false
    }
}
