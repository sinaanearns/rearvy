package com.rearvy.android.data.config

import com.rearvy.android.data.model.RearvyModelsCatalog
import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.rearvy.android.BuildConfig
import com.rearvy.android.data.model.MariaFamiliarity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.io.File

object FirebaseDefaults {
    // Matches active Firebase Android app & project config (demo-rearvy-dev / com.rearvy.android)
    const val API_KEY = "replace-with-your-firebase-api-key"
    const val AUTH_DOMAIN = "demo-rearvy-dev.firebaseapp.com"
    const val PROJECT_ID = "demo-rearvy-dev"
    const val STORAGE_BUCKET = "demo-rearvy-dev.firebasestorage.app"
    const val MESSAGING_SENDER_ID = "000000000000"
    const val APP_ID = "1:000000000000:android:0000000000000000000000"
    const val GOOGLE_WEB_CLIENT_ID = "000000000000-example.apps.googleusercontent.com"
}

class RearvyConfigStore(context: Context) {
    private val appContext = context.applicationContext
    private val ioScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    // Use fast non-blocking SharedPreferences on the main thread so startup never stalls
    // waiting on Android Keystore RSA/AES unwrapping; migrate legacy secure prefs off-thread.
    private val prefs: SharedPreferences =
        appContext.getSharedPreferences("rearvy_prefs", Context.MODE_PRIVATE)

    internal fun mariaProgress(scope: String): Int =
        prefs.getInt("maria_progress:$scope", MariaFamiliarity.UNINTRODUCED)

    internal fun advanceMariaProgress(scope: String, completedTurn: Boolean = false): Int {
        val progress = mariaProgress(scope)
        val next = (progress.coerceAtLeast(0) + if (completedTurn) 1 else 0)
            .coerceAtMost(MariaFamiliarity.FAMILIAR_TURNS)
        if (next != progress) prefs.edit().putInt("maria_progress:$scope", next).apply()
        return next
    }

    private val _baseUrl = MutableStateFlow(loadBaseUrl())
    val baseUrl: StateFlow<String> = _baseUrl.asStateFlow()

    private val _selectedModel = MutableStateFlow(
        RearvyModelsCatalog.savedModel(prefs.getString(KEY_SELECTED_MODEL, DEFAULT_MODEL))
    )
    val selectedModel: StateFlow<String> = _selectedModel.asStateFlow()

    private val _thinkingMode = MutableStateFlow(
        prefs.getBoolean(KEY_THINKING_MODE, false)
    )
    val thinkingMode: StateFlow<Boolean> = _thinkingMode.asStateFlow()

    private val _overlayEnabled = MutableStateFlow(
        prefs.getBoolean(KEY_OVERLAY_ENABLED, false)
    )
    val overlayEnabled: StateFlow<Boolean> = _overlayEnabled.asStateFlow()

    private val _overlayChoiceMade = MutableStateFlow(
        prefs.getBoolean(KEY_OVERLAY_CHOICE_MADE, false)
    )
    val overlayChoiceMade: StateFlow<Boolean> = _overlayChoiceMade.asStateFlow()

    init {
        migrateLegacySecurePrefsIfNeeded()
    }

    private fun migrateLegacySecurePrefsIfNeeded() {
        if (prefs.getBoolean(KEY_MIGRATED_SECURE, false)) return
        val secureXml = File(appContext.applicationInfo.dataDir, "shared_prefs/rearvy_secure_prefs.xml")
        if (!secureXml.exists()) {
            prefs.edit().putBoolean(KEY_MIGRATED_SECURE, true).apply()
            return
        }
        ioScope.launch {
            runCatching {
                val masterKey = MasterKey.Builder(appContext)
                    .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                    .build()
                val legacy = EncryptedSharedPreferences.create(
                    appContext,
                    "rearvy_secure_prefs",
                    masterKey,
                    EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                    EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
                )
                val editor = prefs.edit()
                if (!prefs.contains(KEY_BASE_URL) && legacy.contains(KEY_BASE_URL)) {
                    val v = normalizeUrl(legacy.getString(KEY_BASE_URL, PROD_URL).orEmpty())
                    editor.putString(KEY_BASE_URL, v)
                    _baseUrl.value = v
                }
                if (!prefs.contains(KEY_SELECTED_MODEL) && legacy.contains(KEY_SELECTED_MODEL)) {
                    val v = RearvyModelsCatalog.savedModel(legacy.getString(KEY_SELECTED_MODEL, DEFAULT_MODEL))
                    editor.putString(KEY_SELECTED_MODEL, v)
                    _selectedModel.value = v
                }
                if (!prefs.contains(KEY_THINKING_MODE) && legacy.contains(KEY_THINKING_MODE)) {
                    val v = legacy.getBoolean(KEY_THINKING_MODE, false)
                    editor.putBoolean(KEY_THINKING_MODE, v)
                    _thinkingMode.value = v
                }
                if (!prefs.contains(KEY_OVERLAY_ENABLED) && legacy.contains(KEY_OVERLAY_ENABLED)) {
                    val v = legacy.getBoolean(KEY_OVERLAY_ENABLED, true)
                    editor.putBoolean(KEY_OVERLAY_ENABLED, v)
                    _overlayEnabled.value = v
                }
                editor.putBoolean(KEY_MIGRATED_SECURE, true).apply()
            }.onFailure {
                prefs.edit().putBoolean(KEY_MIGRATED_SECURE, true).apply()
            }
        }
    }

    private fun loadBaseUrl(): String {
        if (BuildConfig.EMULATOR_API_PORT != 0) {
            return "http://10.0.2.2:${BuildConfig.EMULATOR_API_PORT}"
        }
        val stored = prefs.getString(KEY_BASE_URL, PROD_URL)?.trim().orEmpty()
        return stored.ifEmpty { PROD_URL }.trimEnd('/')
    }

    fun setBaseUrl(url: String) {
        val normalized = normalizeUrl(url)
        prefs.edit().putString(KEY_BASE_URL, normalized).apply()
        _baseUrl.value = normalized
    }

    fun setSelectedModel(modelId: String) {
        val selected = RearvyModelsCatalog.savedModel(modelId)
        prefs.edit().putString(KEY_SELECTED_MODEL, selected).apply()
        _selectedModel.value = selected
    }

    fun setThinkingMode(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_THINKING_MODE, enabled).apply()
        _thinkingMode.value = enabled
    }

    fun setOverlayEnabled(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_OVERLAY_ENABLED, enabled).apply()
        _overlayEnabled.value = enabled
    }

    fun setOverlayChoice(enabled: Boolean) {
        prefs.edit()
            .putBoolean(KEY_OVERLAY_ENABLED, enabled)
            .putBoolean(KEY_OVERLAY_CHOICE_MADE, true)
            .apply()
        _overlayEnabled.value = enabled
        _overlayChoiceMade.value = true
    }

    companion object {
        const val PROD_URL = "https://www.rearvy.com"
        const val EMULATOR_LOCAL_URL = "http://10.0.2.2:3000"
        const val DEFAULT_MODEL = "auto"
        const val DEFAULT_PERMISSION_MODE = "approval"

        private const val KEY_BASE_URL = "base_url"
        private const val KEY_SELECTED_MODEL = "selected_model"
        private const val KEY_THINKING_MODE = "thinking_mode"
        private const val KEY_OVERLAY_ENABLED = "overlay_enabled"
        private const val KEY_OVERLAY_CHOICE_MADE = "overlay_choice_made"
        private const val KEY_MIGRATED_SECURE = "migrated_from_secure"

        fun normalizeUrl(raw: String): String {
            val trimmed = raw.trim().trimEnd('/')
            if (trimmed.isEmpty()) return PROD_URL
            return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
                trimmed
            } else {
                "https://$trimmed"
            }
        }
    }
}
