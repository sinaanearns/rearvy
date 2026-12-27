package com.rearvy.android.ui.screens

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.rearvy.android.ui.theme.RearvyTheme
import com.rearvy.android.viewmodel.AppUiState
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class LoginScreenTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun appleIsAvailableOnBothAccountModes() {
        var requests = 0
        render(onApple = { requests++ })

        compose.onNodeWithText("Rearvy").assertDoesNotExist()
        compose.onNodeWithContentDescription("Rearvy").assertDoesNotExist()
        compose.onNodeWithText("Create account").assertDoesNotExist()
        compose.onNodeWithText("Continue with Apple").assertIsEnabled().performScrollTo().performClick()
        compose.onNodeWithText("New to Rearvy? Create an account").performScrollTo().performClick()
        compose.onNodeWithText("Create your Rearvy account").assertExists()
        compose.onNodeWithText("Continue with Apple").assertIsEnabled().performScrollTo().performClick()
        compose.onNodeWithText("Already have an account? Sign in").performScrollTo().performClick()
        compose.onNodeWithText("Welcome back").assertExists()

        compose.runOnIdle { assertEquals(2, requests) }
    }

    @Test
    fun appleIsDisabledWhileAnAuthenticationRequestIsRunning() {
        render(AppUiState(authBusy = true))

        compose.onNodeWithText("Continue with Apple").assertIsNotEnabled()
    }

    private fun render(state: AppUiState = AppUiState(), onApple: () -> Unit = {}) {
        compose.setContent {
            RearvyTheme {
                LoginScreen(
                    appState = state,
                    onSignInEmail = { _, _ -> },
                    onSignUpEmail = { _, _, _ -> },
                    onSignInGoogleToken = {},
                    onSignInApple = onApple,
                    onSendPasswordReset = {},
                    onAuthError = {}
                )
            }
        }
    }
}
