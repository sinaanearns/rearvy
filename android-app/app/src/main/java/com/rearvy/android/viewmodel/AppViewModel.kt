package com.rearvy.android.viewmodel

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.google.android.gms.tasks.Task
import com.google.firebase.FirebaseNetworkException
import com.google.firebase.auth.AuthResult
import com.google.firebase.auth.FirebaseAuthException
import com.google.firebase.messaging.FirebaseMessaging
import com.rearvy.android.AppContainer
import com.rearvy.android.service.MariaOverlayService
import com.rearvy.android.data.auth.AuthUser
import com.rearvy.android.data.auth.appleSignInError
import com.rearvy.android.data.model.AssistantAlert
import com.rearvy.android.data.model.BillingEntitlement
import com.rearvy.android.data.model.DailyAiUsage
import com.rearvy.android.data.model.DashboardData
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await

data class AppUiState(
    val user: AuthUser? = null,
    val baseUrl: String = "",
    val overlayEnabled: Boolean = false,
    val overlayChoiceMade: Boolean = false,
    val isOffline: Boolean = false,
    val isBootstrapping: Boolean = false,
    val authBusy: Boolean = false,
    val authError: String? = null,
    val authNotice: String? = null,
    val dashboard: DashboardData? = null,
    val dailyUsage: DailyAiUsage? = null,
    val entitlement: BillingEntitlement? = null,
    val alerts: List<AssistantAlert> = emptyList(),
    val pendingRoute: String? = null,
    val pendingChatId: String? = null,
    val pendingSharedText: String? = null,
    val pendingSharedImageUri: String? = null
) {
    val unreadAlertCount: Int get() = alerts.count { !it.is_read }
}

class AppViewModel(
    private val container: AppContainer,
    appContext: Context
) : ViewModel() {

    private val appContext = appContext.applicationContext
    private val authManager = container.authManager
    private val configStore = container.configStore
    private val repository = container.repository

    private val _uiState = MutableStateFlow(
        AppUiState(
            user = authManager.currentUser.value,
            baseUrl = configStore.baseUrl.value,
            isOffline = container.mariaEngine.uiState.value.isOffline,
            overlayEnabled = configStore.overlayEnabled.value,
            overlayChoiceMade = configStore.overlayChoiceMade.value
        )
    )
    val uiState: StateFlow<AppUiState> = _uiState.asStateFlow()

    init {
        viewModelScope.launch {
            container.mariaEngine.uiState.map { it.isOffline }.distinctUntilChanged().collect { isOffline ->
                _uiState.update { it.copy(isOffline = isOffline) }
            }
        }

        viewModelScope.launch {
            authManager.currentUser.collect { user ->
                _uiState.update { it.copy(user = user) }
                if (user != null) {
                    refreshBootstrap()
                    registerFcmTokenIfPossible()
                } else {
                    _uiState.update {
                        it.copy(
                            dashboard = null,
                            dailyUsage = null,
                            entitlement = null,
                            alerts = emptyList()
                        )
                    }
                }
            }
        }

        viewModelScope.launch {
            configStore.baseUrl.collect { url ->
                _uiState.update { it.copy(baseUrl = url) }
            }
        }
        viewModelScope.launch {
            configStore.overlayEnabled.collect { enabled ->
                _uiState.update { it.copy(overlayEnabled = enabled) }
            }
        }
        viewModelScope.launch {
            configStore.overlayChoiceMade.collect { choiceMade ->
                _uiState.update { it.copy(overlayChoiceMade = choiceMade) }
            }
        }
    }

    fun refreshBootstrap() {
        if (authManager.currentUser.value == null) return
        viewModelScope.launch {
            _uiState.update { it.copy(isBootstrapping = true) }
            val dashJob = launch {
                repository.getDashboardData().onSuccess { data ->
                    _uiState.update { it.copy(dashboard = data) }
                }
            }
            val usageJob = launch {
                repository.getDailyAiUsage().onSuccess { usage ->
                    _uiState.update { it.copy(dailyUsage = usage) }
                }
            }
            val billingJob = launch {
                repository.getBillingEntitlement().onSuccess { ent ->
                    _uiState.update { it.copy(entitlement = ent) }
                }
            }
            val alertsJob = launch {
                repository.getAlerts().onSuccess { alerts ->
                    _uiState.update { it.copy(alerts = alerts) }
                }
            }
            dashJob.join()
            usageJob.join()
            billingJob.join()
            alertsJob.join()
            _uiState.update { it.copy(isBootstrapping = false) }
        }
    }

    fun refreshUsageAndAlerts() {
        if (authManager.currentUser.value == null) return
        viewModelScope.launch {
            repository.getDailyAiUsage().onSuccess { usage ->
                _uiState.update { it.copy(dailyUsage = usage) }
            }
            repository.getAlerts().onSuccess { alerts ->
                _uiState.update { it.copy(alerts = alerts) }
            }
        }
    }

    fun markAlertRead(alertId: String) {
        viewModelScope.launch {
            repository.markAlertRead(alertId).onSuccess {
                _uiState.update { state ->
                    state.copy(
                        alerts = state.alerts.map {
                            if (it.id == alertId) it.copy(is_read = true) else it
                        }
                    )
                }
            }
        }
    }

    fun signInWithEmail(email: String, password: String) {
        if (email.isBlank() || password.isBlank()) {
            _uiState.update { it.copy(authError = "Enter both email and password.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(authBusy = true, authError = null, authNotice = null) }
            authManager.signInWithEmail(email, password)
                .onSuccess {
                    _uiState.update { it.copy(authBusy = false) }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(authBusy = false, authError = err.message ?: "Sign-in failed.")
                    }
                }
        }
    }

    fun signUpWithEmail(name: String, email: String, password: String) {
        if (email.isBlank() || password.length < 6) {
            _uiState.update {
                it.copy(authError = "Use a valid email and a password of at least 6 characters.")
            }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(authBusy = true, authError = null, authNotice = null) }
            authManager.signUpWithEmail(name, email, password)
                .onSuccess {
                    _uiState.update { it.copy(authBusy = false) }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(authBusy = false, authError = err.message ?: "Sign-up failed.")
                    }
                }
        }
    }

    fun signInWithGoogleToken(idToken: String) {
        viewModelScope.launch {
            _uiState.update { it.copy(authBusy = true, authError = null, authNotice = null) }
            authManager.signInWithGoogleIdToken(idToken)
                .onSuccess {
                    _uiState.update { it.copy(authBusy = false) }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(authBusy = false, authError = err.message ?: "Google sign-in failed.")
                    }
                }
        }
    }

    fun resumeAppleSignIn() {
        if (_uiState.value.authBusy) return
        authManager.pendingAppleSignIn()?.let(::awaitAppleSignIn)
    }

    fun signInWithApple(activity: Activity) {
        if (_uiState.value.authBusy) return
        MariaOverlayService.setAuthFlowActive(true)
        val task = try {
            authManager.pendingAppleSignIn() ?: authManager.startAppleSignIn(activity)
        } catch (error: Exception) {
            MariaOverlayService.setAuthFlowActive(false)
            showAppleSignInError(error)
            return
        }
        awaitAppleSignIn(task)
    }

    private fun awaitAppleSignIn(task: Task<AuthResult>) {
        _uiState.update { it.copy(authBusy = true, authError = null, authNotice = null) }
        MariaOverlayService.setAuthFlowActive(true)
        viewModelScope.launch {
            try {
                task.await()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                showAppleSignInError(error)
            } finally {
                MariaOverlayService.setAuthFlowActive(false)
                _uiState.update { it.copy(authBusy = false) }
            }
        }
    }

    private fun showAppleSignInError(error: Exception) {
        val code = when (error) {
            is FirebaseAuthException -> error.errorCode
            is FirebaseNetworkException -> "ERROR_NETWORK_REQUEST_FAILED"
            else -> null
        }
        _uiState.update { it.copy(authError = appleSignInError(code), authNotice = null) }
    }

    fun sendPasswordReset(email: String) {
        if (email.isBlank()) {
            _uiState.update { it.copy(authError = "Enter your email first to reset password.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(authBusy = true, authError = null, authNotice = null) }
            authManager.sendPasswordReset(email)
                .onSuccess {
                    _uiState.update {
                        it.copy(authBusy = false, authNotice = "Password reset link sent to $email.")
                    }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(authBusy = false, authError = err.message ?: "Could not send reset email.")
                    }
                }
        }
    }

    fun setAuthError(message: String?) {
        _uiState.update { it.copy(authError = message) }
    }

    fun signOut() {
        authManager.signOut()
        appContext.stopService(
            Intent(appContext, MariaOverlayService::class.java)
        )
    }

    fun setBaseUrl(url: String) {
        configStore.setBaseUrl(url)
        refreshBootstrap()
    }


    fun setOverlayEnabled(enabled: Boolean) {
        configStore.setOverlayEnabled(enabled)
    }

    fun setOverlayChoice(enabled: Boolean) {
        configStore.setOverlayChoice(enabled)
    }

    fun handleIncomingNavigation(route: String?, chatId: String?) {
        if (!route.isNullOrBlank() || !chatId.isNullOrBlank()) {
            _uiState.update {
                it.copy(pendingRoute = route, pendingChatId = chatId)
            }
        }
    }

    fun consumePendingNavigation() {
        _uiState.update { it.copy(pendingRoute = null, pendingChatId = null) }
    }

    fun handleSharedContent(text: String?, imageUri: String?) {
        _uiState.update {
            it.copy(
                pendingSharedText = text ?: it.pendingSharedText,
                pendingSharedImageUri = imageUri ?: it.pendingSharedImageUri
            )
        }
    }

    fun consumeSharedText(): String? {
        val v = _uiState.value.pendingSharedText
        if (v != null) _uiState.update { it.copy(pendingSharedText = null) }
        return v
    }

    fun consumeSharedImage(): String? {
        val v = _uiState.value.pendingSharedImageUri
        if (v != null) _uiState.update { it.copy(pendingSharedImageUri = null) }
        return v
    }

    fun registerFcmTokenIfPossible() {
        viewModelScope.launch {
            runCatching {
                val token = FirebaseMessaging.getInstance().token.await()
                if (!token.isNullOrBlank()) {
                    val label = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
                    repository.registerPushToken(token, label)
                }
            }
        }
    }

    class Factory(
        private val container: AppContainer,
        private val appContext: Context
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return AppViewModel(container, appContext.applicationContext) as T
        }
    }
}
