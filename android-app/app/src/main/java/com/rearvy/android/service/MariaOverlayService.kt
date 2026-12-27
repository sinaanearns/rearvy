package com.rearvy.android.service

import android.annotation.SuppressLint
import android.app.KeyguardManager
import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.PixelFormat
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.ComposeView
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.ViewModelStoreOwner
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.setViewTreeLifecycleOwner
import androidx.lifecycle.setViewTreeViewModelStoreOwner
import androidx.savedstate.SavedStateRegistry
import androidx.savedstate.SavedStateRegistryController
import androidx.savedstate.SavedStateRegistryOwner
import androidx.savedstate.setViewTreeSavedStateRegistryOwner
import com.rearvy.android.MainActivity
import com.rearvy.android.R
import com.rearvy.android.RearvyApplication
import com.rearvy.android.ui.components.MariaNotchOverlayContent
import com.rearvy.android.ui.theme.RearvyTheme
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/**
 * Device-wide Maria Notch & Live Activity Island overlay service.
 * Anchors Maria's black notch safely below the status bar / camera cutout (and allows dragging),
 * leaving Rearvy's own controls clear unless the island is explicitly expanded.
 */
class MariaOverlayService : Service(), LifecycleOwnerProvider {

    private var windowManager: WindowManager? = null
    private var composeView: ComposeView? = null
    private var layoutParams: WindowManager.LayoutParams? = null
    private var isOverlayVisible by mutableStateOf(false)
    private lateinit var media: NotchMediaMonitor
    private val screenAvailable = MutableStateFlow(false)
    private var screenReceiverRegistered = false
    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            screenAvailable.value = intent.action != Intent.ACTION_SCREEN_OFF && canShowOnScreen()
            if (!screenAvailable.value) stopService(Intent(context, OrbMicrophoneService::class.java))
        }
    }

    private val lifecycleOwner = OverlayLifecycleOwner()

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        lifecycleOwner.onCreate()
        if (!startOverlayForeground()) {
            stopSelf()
            return
        }
        if (!Settings.canDrawOverlays(this)) {
            stopSelf()
            return
        }
        media = NotchMediaMonitor(this)
        screenAvailable.value = canShowOnScreen()
        ContextCompat.registerReceiver(this, screenReceiver, IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_USER_PRESENT)
        }, ContextCompat.RECEIVER_NOT_EXPORTED)
        screenReceiverRegistered = true
        lifecycleOwner.lifecycleScope.launch {
            NotchMediaAccessService.isConnected.collect(media::setAccess)
        }
        showNotchOverlay()
        _isRunning.value = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val app = application as? RearvyApplication
        val engine = app?.container?.mariaEngine

        when (intent?.action) {
            ACTION_STOP -> {
                app?.container?.configStore?.setOverlayEnabled(false)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_EXPAND -> {
                engine?.setNotchStage(NotchStage.EXPANDED)
            }
            ACTION_COLLAPSE -> {
                engine?.setNotchStage(NotchStage.COLLAPSED)
            }
            ACTION_LISTEN -> {
                engine?.setNotchStage(NotchStage.EXPANDED)
                startVoiceConversation()
            }
            else -> {
                engine?.refreshBackgroundState()
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        _isRunning.value = false
        if (!workspaceVisibility.value) {
            (application as RearvyApplication).container.mariaEngine.cancelListening()
        }
        lifecycleOwner.onDestroy()
        if (screenReceiverRegistered) unregisterReceiver(screenReceiver)
        if (::media.isInitialized) media.close()
        composeView?.let { view ->
            runCatching { windowManager?.removeView(view) }
        }
        composeView = null
        layoutParams = null
        windowManager = null
        super.onDestroy()
    }

    private fun startOverlayForeground(): Boolean {
        val openIntent = PendingIntent.getActivity(
            this,
            101,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra(MainActivity.EXTRA_ROUTE, "maria")
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val talkIntent = PendingIntent.getActivity(
            this,
            102,
            Intent(this, MariaVoiceActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                putExtra(MariaVoiceActivity.EXTRA_EXPAND_NOTCH, true)
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val expandIntent = PendingIntent.getService(
            this,
            103,
            Intent(this, MariaOverlayService::class.java).apply { action = ACTION_EXPAND },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = PendingIntent.getService(
            this,
            104,
            Intent(this, MariaOverlayService::class.java).apply { action = ACTION_STOP },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification: Notification = NotificationCompat.Builder(this, RearvyApplication.CHANNEL_MARIA)
            .setSmallIcon(R.drawable.rearvy_logo)
            .setContentTitle("Maria · Live Activity Notch active")
            .setContentText("Available at the top of your screen across all apps.")
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(openIntent)
            .addAction(0, "Talk to Maria", talkIntent)
            .addAction(0, "Expand Island", expandIntent)
            .addAction(0, "Hide Notch", stopIntent)
            .build()

        return runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            true
        }.getOrElse { err ->
            Log.w("MariaOverlayService", "startForeground failed", err)
            false
        }
    }

    private fun resolveStatusBarHeightPx(): Int {
        val resId = resources.getIdentifier("status_bar_height", "dimen", "android")
        if (resId > 0) {
            return resources.getDimensionPixelSize(resId)
        }
        return (28 * resources.displayMetrics.density).roundToInt()
    }

    private fun canShowOnScreen(): Boolean =
        getSystemService(PowerManager::class.java)?.isInteractive == true &&
            getSystemService(KeyguardManager::class.java)?.isKeyguardLocked == false

    private fun openMainActivity(route: String) {
        (application as? RearvyApplication)?.container?.mariaEngine?.setNotchStage(NotchStage.COLLAPSED)
        val openIntent = Intent(this@MariaOverlayService, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(MainActivity.EXTRA_ROUTE, route)
        }
        startActivity(openIntent)
    }

    private fun startVoiceConversation() {
        val engine = (application as RearvyApplication).container.mariaEngine
        if (workspaceVisibility.value) {
            engine.startListening()
        } else {
            runCatching {
                startActivity(Intent(this, MariaVoiceActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                })
            }.onFailure {
                engine.showToast("Open Rearvy to talk with Maria", isError = true)
            }
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun showNotchOverlay() {
        val app = application as? RearvyApplication ?: return
        val engine = app.container.mariaEngine
        val wm = getSystemService(WINDOW_SERVICE) as WindowManager
        windowManager = wm

        val dm = resources.displayMetrics
        val density = dm.density
        val defaultY = resolveStatusBarHeightPx() + (4 * density).roundToInt()
        val initialVisible = screenAvailable.value && shouldShowOverlay(
            workspaceVisible = workspaceVisibility.value,
            authFlowActive = authFlowActive.value,
            notchStage = engine.uiState.value.notchStage
        )
        isOverlayVisible = initialVisible

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            computeWindowFlags(visible = initialVisible),
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            x = 0
            y = defaultY
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        layoutParams = params

        // A wide panel can temporarily shift inward without moving the folded orb.
        var preferredX = params.x
        var preferredY = params.y
        fun clampAndUpdatePosition(
            targetView: View,
            forceUpdate: Boolean = false
        ) {
            val curDm = resources.displayMetrics
            val curDensity = curDm.density
            val minTop = resolveStatusBarHeightPx() + (4 * curDensity).roundToInt()
            val marginPx = (8 * curDensity).roundToInt()
            val viewW = targetView.width
            val viewH = targetView.height
            val (clampedX, clampedY) = clampOverlayOffsets(
                screenWidthPx = curDm.widthPixels,
                screenHeightPx = curDm.heightPixels,
                viewWidthPx = viewW,
                viewHeightPx = viewH,
                minTopPx = minTop,
                marginPx = marginPx,
                desiredX = preferredX,
                desiredY = preferredY
            )
            if (forceUpdate || params.x != clampedX || params.y != clampedY) {
                params.x = clampedX
                params.y = clampedY
                runCatching { wm.updateViewLayout(targetView, params) }
            }
        }

        val view = ComposeView(this).apply {
            visibility = if (initialVisible) View.VISIBLE else View.GONE
            setViewTreeLifecycleOwner(lifecycleOwner)
            setViewTreeViewModelStoreOwner(lifecycleOwner)
            setViewTreeSavedStateRegistryOwner(lifecycleOwner)

            addOnLayoutChangeListener { v, _, _, _, _, _, _, _, _ ->
                if (v.visibility == View.VISIBLE && v.width > 0 && v.height > 0) {
                    clampAndUpdatePosition(v)
                }
            }

            setOnTouchListener { _, event ->
                if (event.action == MotionEvent.ACTION_OUTSIDE && engine.uiState.value.notchStage != NotchStage.COLLAPSED) {
                    engine.setNotchStage(NotchStage.COLLAPSED)
                }
                false
            }

            setContent {
                if (!isOverlayVisible) return@setContent
                val state by engine.uiState.collectAsState()
                val nowPlaying by media.media.collectAsState()
                val dictation by NotchDictation.activity.collectAsState()
                val update by app.container.notchUpdate.activity.collectAsState()
                RearvyTheme {
                    MariaNotchOverlayContent(
                        state = state,
                        engine = engine,
                        media = nowPlaying,
                        dictation = dictation,
                        update = update,
                        onDragBy = { dx, dy ->
                            preferredX = params.x + dx.roundToInt()
                            preferredY = params.y + dy.roundToInt()
                            clampAndUpdatePosition(this@apply, forceUpdate = true)
                            preferredX = params.x
                            preferredY = params.y
                        },
                        onOpenMainActivity = { route ->
                            openMainActivity(route)
                        },
                        onStartVoiceConversation = ::startVoiceConversation,
                        onStartDictation = {
                            if (!RearvyDictationService.startFromOrb()) {
                                runCatching {
                                    startActivity(Intent(this@MariaOverlayService, MariaVoiceActivity::class.java).apply {
                                        flags = Intent.FLAG_ACTIVITY_NEW_TASK
                                        putExtra(MariaVoiceActivity.EXTRA_DICTATION, true)
                                    })
                                }.onFailure { engine.showToast("Could not start dictation.", isError = true) }
                            }
                        },
                        onStartMeetingRecording = {
                            runCatching {
                                startActivity(Intent(this@MariaOverlayService, MariaVoiceActivity::class.java).apply {
                                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                                    putExtra(MariaVoiceActivity.EXTRA_MEETING_CAPTURE, true)
                                })
                            }.onFailure { engine.showToast("Open Rearvy to start the meeting recorder.", isError = true) }
                        },
                        onMediaAction = { current, action -> media.control(current.token, action) },
                        onCompleteUpdate = { app.container.notchUpdate.complete { engine.showToast(it, isError = true) } }
                    )
                }
            }
        }

        composeView = view
        wm.addView(view, params)
        lifecycleOwner.onResume()
        // A window initially added as GONE may never compose. Observe visibility independently.
        lifecycleOwner.lifecycleScope.launch {
            combine(
                workspaceVisibility,
                authFlowActive,
                engine.uiState.map { it.notchStage }.distinctUntilChanged(),
                screenAvailable
            ) { workspace, auth, stage, unlocked ->
                unlocked && shouldShowOverlay(workspace, auth, stage)
            }.distinctUntilChanged().collect { syncOverlayVisibility(it) }
        }
    }

    private fun computeWindowFlags(visible: Boolean): Int =
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
            (if (visible) WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH
             else WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE)

    private fun syncOverlayVisibility(visible: Boolean) {
        val view = composeView ?: return
        val wm = windowManager ?: return
        val params = layoutParams ?: return
        val desiredVisibility = if (visible) View.VISIBLE else View.GONE
        val newFlags = computeWindowFlags(visible = visible)
        if (isOverlayVisible == visible && view.visibility == desiredVisibility && params.flags == newFlags) {
            return
        }
        isOverlayVisible = visible
        view.visibility = desiredVisibility
        params.flags = newFlags
        if (view.isAttachedToWindow) {
            runCatching { wm.updateViewLayout(view, params) }
        }
    }

    companion object {
        const val ACTION_STOP = "com.rearvy.android.action.STOP_MARIA_OVERLAY"
        const val ACTION_EXPAND = "com.rearvy.android.action.EXPAND_MARIA_OVERLAY"
        const val ACTION_COLLAPSE = "com.rearvy.android.action.COLLAPSE_MARIA_OVERLAY"
        const val ACTION_LISTEN = "com.rearvy.android.action.LISTEN_MARIA_OVERLAY"
        private const val NOTIFICATION_ID = 4101
        private val workspaceVisibility = MutableStateFlow(false)
        private val authFlowActive = MutableStateFlow(false)

        fun setWorkspaceVisible(visible: Boolean) {
            workspaceVisibility.value = visible
        }

        fun setAuthFlowActive(active: Boolean) {
            authFlowActive.value = active
        }

        internal fun shouldShowOverlay(
            workspaceVisible: Boolean,
            authFlowActive: Boolean,
            notchStage: NotchStage
        ): Boolean {
            if (authFlowActive) return false
            return !workspaceVisible || notchStage == NotchStage.EXPANDED
        }

        internal fun clampOverlayOffsets(
            screenWidthPx: Int,
            screenHeightPx: Int,
            viewWidthPx: Int,
            viewHeightPx: Int,
            minTopPx: Int,
            marginPx: Int,
            desiredX: Int,
            desiredY: Int
        ): Pair<Int, Int> {
            val maxOffsetX = ((screenWidthPx - viewWidthPx) / 2 - marginPx).coerceAtLeast(0)
            val maxOffsetY = (screenHeightPx - viewHeightPx - (marginPx * 2)).coerceAtLeast(minTopPx)
            return desiredX.coerceIn(-maxOffsetX, maxOffsetX) to desiredY.coerceIn(minTopPx, maxOffsetY)
        }

        private val _isRunning = MutableStateFlow(false)
        val isRunning: StateFlow<Boolean> = _isRunning.asStateFlow()
    }
}

private interface LifecycleOwnerProvider

private class OverlayLifecycleOwner :
    androidx.lifecycle.LifecycleOwner,
    ViewModelStoreOwner,
    SavedStateRegistryOwner {

    private val lifecycleRegistry = LifecycleRegistry(this)
    private val store = ViewModelStore()
    private val savedStateController = SavedStateRegistryController.create(this)

    override val lifecycle: Lifecycle get() = lifecycleRegistry
    override val viewModelStore: ViewModelStore get() = store
    override val savedStateRegistry: SavedStateRegistry get() = savedStateController.savedStateRegistry

    fun onCreate() {
        savedStateController.performRestore(Bundle())
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_CREATE)
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_START)
    }

    fun onResume() {
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_RESUME)
    }

    fun onDestroy() {
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_PAUSE)
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_STOP)
        lifecycleRegistry.handleLifecycleEvent(Lifecycle.Event.ON_DESTROY)
        store.clear()
    }
}
