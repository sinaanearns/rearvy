package com.rearvy.android.data.auth

internal fun appleSignInError(code: String?): String? = when (code) {
    "ERROR_WEB_CONTEXT_CANCELED" -> null
    "ERROR_ACCOUNT_EXISTS_WITH_DIFFERENT_CREDENTIAL", "ERROR_EMAIL_ALREADY_IN_USE" ->
        "An account already uses this email. Sign in with your original method."
    "ERROR_OPERATION_NOT_ALLOWED", "ERROR_APP_NOT_AUTHORIZED", "ERROR_UNAUTHORIZED_DOMAIN" ->
        "Apple sign-in is unavailable on this build. Use another sign-in method."
    "ERROR_NETWORK_REQUEST_FAILED", "ERROR_WEB_NETWORK_REQUEST_FAILED" ->
        "Check your internet connection and try again."
    "ERROR_USER_DISABLED" -> "This account has been disabled. Contact support."
    "ERROR_TOO_MANY_REQUESTS" -> "Too many attempts. Wait a moment and try again."
    else -> "Unable to continue with Apple. Try again or use another sign-in method."
}
