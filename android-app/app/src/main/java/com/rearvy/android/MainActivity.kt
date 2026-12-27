package com.rearvy.android

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.core.content.ContextCompat
import com.rearvy.android.service.MariaOverlayService
import com.rearvy.android.ui.RearvyApp
import com.rearvy.android.ui.theme.RearvyTheme
import com.rearvy.android.viewmodel.AppViewModel
import com.rearvy.android.viewmodel.ChatViewModel
import com.rearvy.android.viewmodel.MariaViewModel
import com.rearvy.android.viewmodel.WorkersViewModel
import com.rearvy.android.viewmodel.WorkspaceHubViewModel

class MainActivity : ComponentActivity() {

    private val container: AppContainer
        get() = (application as RearvyApplication).container

    private val appViewModel: AppViewModel by viewModels {
        AppViewModel.Factory(container, applicationContext)
    }
    private val chatViewModel: ChatViewModel by viewModels {
        ChatViewModel.Factory(container)
    }
    private val mariaViewModel: MariaViewModel by viewModels {
        MariaViewModel.Factory(container, applicationContext)
    }
    private val workersViewModel: WorkersViewModel by viewModels {
        WorkersViewModel.Factory(container)
    }
    private val hubViewModel: WorkspaceHubViewModel by viewModels {
        WorkspaceHubViewModel.Factory(container)
    }

    // This ComponentActivity does not use FragmentActivity's permission callback.
    @SuppressLint("InvalidFragmentVersionForActivityResult")
    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        appViewModel.registerFcmTokenIfPossible()
    }

    @SuppressLint("InvalidFragmentVersionForActivityResult")
    private val micPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        container.mariaEngine.onMicrophonePermissionResult(granted)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            setTheme(R.style.Theme_Rearvy)
        }
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT)
        )
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }

        MariaOverlayService.setWorkspaceVisible(true)
        if (!com.rearvy.android.service.MariaOverlayService.isRunning.value) {
            (application as? RearvyApplication)?.ensureMariaOverlayIfAllowed()
        }
        handleIntent(intent)
        appViewModel.resumeAppleSignIn()

        setContent {
            RearvyTheme {
                RearvyApp(
                    appViewModel = appViewModel,
                    chatViewModel = chatViewModel,
                    mariaViewModel = mariaViewModel,
                    workersViewModel = workersViewModel,
                    hubViewModel = hubViewModel,
                    onSignInApple = { appViewModel.signInWithApple(this@MainActivity) }
                )
            }
        }
    }

    override fun onResume() {
        super.onResume()
        container.notchUpdate.refresh()
        MariaOverlayService.setWorkspaceVisible(true)
        if (!com.rearvy.android.service.MariaOverlayService.isRunning.value) {
            (application as? RearvyApplication)?.ensureMariaOverlayIfAllowed()
        }
    }

    override fun onStart() {
        super.onStart()
        MariaOverlayService.setWorkspaceVisible(true)
    }

    override fun onStop() {
        if (!isChangingConfigurations) {
            MariaOverlayService.setWorkspaceVisible(false)
            container.mariaEngine.onWorkspaceHidden()
        }
        super.onStop()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && !com.rearvy.android.service.MariaOverlayService.isRunning.value) {
            (application as? RearvyApplication)?.ensureMariaOverlayIfAllowed()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        if (intent == null) return

        if (intent.getBooleanExtra(EXTRA_REQUEST_MIC, false)) {
            intent.removeExtra(EXTRA_REQUEST_MIC)
            val hasMic = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
            if (!hasMic) {
                micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
            } else {
                container.mariaEngine.onMicrophonePermissionResult(true)
            }
        }

        val route = intent.getStringExtra(EXTRA_ROUTE)
            ?: "notifications".takeIf { intent.getStringExtra("source") == MEETING_REMINDER_SOURCE }
        val chatId = intent.getStringExtra(EXTRA_CHAT_ID)
        if (!route.isNullOrBlank() || !chatId.isNullOrBlank()) {
            appViewModel.handleIncomingNavigation(route, chatId)
        }

        if (intent.action == Intent.ACTION_VIEW) {
            val data: Uri? = intent.data
            if (data?.scheme == "rearvy") {
                val targetRoute = data.host ?: data.getQueryParameter("route")
                val targetChat = data.getQueryParameter("chatId")
                appViewModel.handleIncomingNavigation(targetRoute, targetChat)
            }
        }

        if (intent.action == Intent.ACTION_SEND) {
            val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)
            val sharedStream: Uri? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(Intent.EXTRA_STREAM)
            }
            appViewModel.handleSharedContent(sharedText, sharedStream?.toString())
        }
    }

    companion object {
        const val EXTRA_ROUTE = "rearvy_route"
        const val EXTRA_CHAT_ID = "rearvy_chat_id"
        const val EXTRA_REQUEST_MIC = "rearvy_request_mic"
        const val MEETING_REMINDER_SOURCE = "meeting-reminder"
    }
}
