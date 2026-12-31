package com.rearvy.android.data.auth

import android.app.Activity
import com.rearvy.android.BuildConfig
import android.content.Context
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import com.google.android.gms.tasks.Task
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.auth.AuthResult
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.GoogleAuthProvider
import com.google.firebase.auth.OAuthProvider
import com.google.firebase.auth.UserProfileChangeRequest
import com.rearvy.android.data.config.FirebaseDefaults
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await

data class AuthUser(
    val uid: String,
    val email: String?,
    val displayName: String?
)

class AuthManager(context: Context) {
    private val appContext = context.applicationContext
    private val authScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val firebaseApp: FirebaseApp = ensureFirebaseApp(appContext)
    private val auth: FirebaseAuth = FirebaseAuth.getInstance(firebaseApp).apply {
        if (BuildConfig.DEBUG && BuildConfig.LOCAL_AUTH) useEmulator("10.0.2.2", 19099)
    }

    private val _currentUser = MutableStateFlow(auth.currentUser?.toAuthUser())
    val currentUser: StateFlow<AuthUser?> = _currentUser.asStateFlow()

    private val authListener = FirebaseAuth.AuthStateListener { firebaseAuth ->
        _currentUser.value = firebaseAuth.currentUser?.toAuthUser()
    }

    init {
        auth.addAuthStateListener(authListener)
    }

    suspend fun getIdToken(forceRefresh: Boolean = false): String? {
        val user = auth.currentUser ?: return null
        return try {
            user.getIdToken(forceRefresh).await().token
        } catch (_: Throwable) {
            null
        }
    }

    suspend fun signInWithEmail(emailOrBusinessLogin: String, password: String): Result<AuthUser> = runCatching {
        val resolvedEmail = resolveLoginEmail(emailOrBusinessLogin)
            ?: error("Enter your email, or your business sign-in such as acme-sara.")
        val result = auth.signInWithEmailAndPassword(resolvedEmail, password).await()
        val user = result.user ?: error("Sign-in returned no user.")
        val mapped = user.toAuthUser()
        _currentUser.value = mapped
        mapped
    }

    suspend fun signUpWithEmail(
        name: String,
        email: String,
        password: String
    ): Result<AuthUser> = runCatching {
        val result = auth.createUserWithEmailAndPassword(email.trim().lowercase(), password).await()
        val user = result.user ?: error("Account creation returned no user.")
        if (name.isNotBlank()) {
            val profileUpdate = UserProfileChangeRequest.Builder()
                .setDisplayName(name.trim())
                .build()
            user.updateProfile(profileUpdate).await()
        }
        val mapped = user.toAuthUser()
        _currentUser.value = mapped
        mapped
    }

    suspend fun signInWithGoogleIdToken(googleIdToken: String): Result<AuthUser> = runCatching {
        val credential = GoogleAuthProvider.getCredential(googleIdToken, null)
        val result = auth.signInWithCredential(credential).await()
        val user = result.user ?: error("Google sign-in returned no user.")
        val mapped = user.toAuthUser()
        _currentUser.value = mapped
        mapped
    }

    fun pendingAppleSignIn(): Task<AuthResult>? = auth.pendingAuthResult

    fun startAppleSignIn(activity: Activity): Task<AuthResult> {
        val provider = OAuthProvider.newBuilder("apple.com", auth)
            .setScopes(listOf("email", "name"))
            .build()
        return auth.startActivityForSignInWithProvider(activity, provider)
    }

    suspend fun sendPasswordReset(email: String): Result<Unit> = runCatching {
        val trimmed = email.trim().lowercase()
        if (!trimmed.contains("@")) {
            error("Business sign-ins can't be reset by email. Ask your business owner for a new invite.")
        }
        auth.sendPasswordResetEmail(trimmed).await()
        Unit
    }

    fun signOut() {
        auth.signOut()
        _currentUser.value = null
        authScope.launch {
            runCatching {
                CredentialManager.create(appContext)
                    .clearCredentialState(ClearCredentialStateRequest())
            }
        }
    }

    private fun FirebaseUser.toAuthUser(): AuthUser = AuthUser(
        uid = uid,
        email = email,
        displayName = displayName
    )

    companion object {
        private val BUSINESS_ID_PATTERN = Regex("^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){1,30}[a-z0-9]$")
        private val EMPLOYEE_NAME_PATTERN = Regex("^[a-z0-9](?:[a-z0-9._]{0,30}[a-z0-9])?$")

        fun resolveLoginEmail(input: String): String? {
            val trimmed = input.trim().lowercase()
            if (trimmed.isEmpty()) return null
            if (trimmed.contains("@")) return trimmed

            if (trimmed.length !in 6..65) return null
            val split = trimmed.lastIndexOf('-')
            if (split < 1) return null
            val businessId = trimmed.substring(0, split)
            val employeeName = trimmed.substring(split + 1)
            if (!BUSINESS_ID_PATTERN.matches(businessId) || businessId.contains("--")) return null
            if (!EMPLOYEE_NAME_PATTERN.matches(employeeName) || employeeName.length < 2 || employeeName.contains("..") || employeeName.contains("__") || employeeName.contains("._") || employeeName.contains("_.")) {
                return null
            }
            return "$employeeName@$businessId.members.rearvy.com"
        }

        fun ensureFirebaseApp(context: Context): FirebaseApp {
            if (BuildConfig.DEBUG && BuildConfig.LOCAL_AUTH) {
                val name = "rearvy-local-test"
                return FirebaseApp.getApps(context).find { it.name == name }
                    ?: FirebaseApp.initializeApp(context, FirebaseOptions.Builder()
                        .setApiKey("demo-rearvy-staffing")
                        .setApplicationId(FirebaseDefaults.APP_ID)
                        .setProjectId("demo-rearvy-staffing").build(), name)
            }
            val existing = FirebaseApp.getApps(context).firstOrNull()
            if (existing != null) return existing

            val options = FirebaseOptions.Builder()
                .setApiKey(FirebaseDefaults.API_KEY)
                .setApplicationId(FirebaseDefaults.APP_ID)
                .setProjectId(FirebaseDefaults.PROJECT_ID)
                .setStorageBucket(FirebaseDefaults.STORAGE_BUCKET)
                .setGcmSenderId(FirebaseDefaults.MESSAGING_SENDER_ID)
                .build()
            return FirebaseApp.initializeApp(context.applicationContext, options)
        }
    }
}
