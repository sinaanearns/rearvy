package com.rearvy.android.ui.screens

import android.Manifest
import android.content.ComponentName
import android.content.pm.PackageManager
import android.provider.Settings
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.core.content.ContextCompat
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.test.platform.app.InstrumentationRegistry
import com.rearvy.android.RearvyApplication
import com.rearvy.android.data.auth.AuthUser
import com.rearvy.android.data.model.CreditBalance
import com.rearvy.android.data.model.DeveloperKey
import com.rearvy.android.data.model.MeetingNotesOwner
import com.rearvy.android.data.model.MeetingTurn
import com.rearvy.android.data.model.SavedMeetingNote
import com.rearvy.android.service.RearvyDictationService
import com.rearvy.android.ui.theme.RearvyTheme
import com.rearvy.android.viewmodel.AppUiState
import com.rearvy.android.viewmodel.WorkspaceHubUiState
import com.rearvy.android.viewmodel.WorkspaceHubViewModel
import org.junit.Rule
import org.junit.Test
import org.junit.Assume.assumeTrue

class WorkspaceHubSettingsTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun apiKeysAndCreditsAreOnlyShownInTheApiKeySection() {
        val section = mutableStateOf(HubSection.SETTINGS)
        compose.setContent {
            val app = LocalContext.current.applicationContext as RearvyApplication
            val hub: WorkspaceHubViewModel = viewModel(factory = WorkspaceHubViewModel.Factory(app.container))
            RearvyTheme {
                WorkspaceHubScreen(
                    appState = AppUiState(),
                    hubState = WorkspaceHubUiState(
                        developerCredits = CreditBalance(available_display = "12 credits"),
                        developerKeys = listOf(DeveloperKey(label = "Demo", prefix = "rk_demo"))
                    ),
                    hubViewModel = hub,
                    section = section.value,
                )
            }
        }

        compose.onNodeWithText("Settings").assertIsDisplayed()
        compose.onNodeWithText("Maria Device Notch").assertIsDisplayed()
        compose.onNodeWithText("Media access for notch").assertExists()
        compose.onNodeWithText("Set Default Assist").assertExists()
        compose.onNodeWithText("Set up Rearvy Keyboard").assertHasClickAction()
        compose.onNodeWithText("Maria voice replies").assertDoesNotExist()
        compose.onNodeWithText("Check for Rearvy update").assertDoesNotExist()
        compose.onNodeWithText("Sign out").assertDoesNotExist()
        compose.onNodeWithText("Account & Business Profile").assertDoesNotExist()
        compose.onNodeWithText("Save Profile").assertDoesNotExist()
        compose.onNodeWithText("API keys & credits").assertDoesNotExist()

        compose.runOnIdle { section.value = HubSection.API_KEYS }
        compose.onNodeWithText("API keys & credits").assertIsDisplayed()
        compose.onNodeWithText("12 credits").assertIsDisplayed()
        compose.onNodeWithText("Demo (rk_demo)", substring = true).assertIsDisplayed()
        compose.onNodeWithContentDescription("Generate Key").assertIsDisplayed()
        compose.onNodeWithText("Maria Device Notch").assertDoesNotExist()
    }

    @Test
    fun keyboardSetupOpensAFocusedPracticeFieldWhenRearvyIsSelected() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val selected = Settings.Secure.getString(context.contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD)
        assumeTrue(selected?.let(ComponentName::unflattenFromString) == ComponentName(context, RearvyDictationService::class.java))
        assumeTrue(ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
        compose.setContent {
            val app = LocalContext.current.applicationContext as RearvyApplication
            val hub: WorkspaceHubViewModel = viewModel(factory = WorkspaceHubViewModel.Factory(app.container))
            RearvyTheme {
                WorkspaceHubScreen(
                    appState = AppUiState(),
                    hubState = WorkspaceHubUiState(),
                    hubViewModel = hub,
                    section = HubSection.SETTINGS
                )
            }
        }

        compose.onNodeWithText("Set up Rearvy Keyboard").performClick()
        compose.onNode(hasSetTextAction()).assertIsFocused().performTextInput("Keyboard test")
        compose.onNodeWithText("Keyboard test").assertIsDisplayed()
        compose.onNodeWithText("Done").performClick()
        compose.onNodeWithText("Try the keyboard").assertDoesNotExist()
    }

    @Test
    fun savedMeetingNotesOnlyShowTheTranscriptForTheCurrentAccount() {
        val user = mutableStateOf(AuthUser("meeting-user", null, null))
        val baseUrl = "https://rearvy.example"
        compose.setContent {
            RearvyTheme {
                ScopedMeetingNotes(
                    currentOwner = MeetingNotesOwner(user.value.uid, baseUrl),
                    loadedOwner = MeetingNotesOwner("meeting-user", baseUrl),
                    notes = listOf(
                        SavedMeetingNote("note-fixture", "Meeting recording", 100L, listOf(MeetingTurn("Maria", "Team agreed to ship on Friday.")))
                    ),
                    error = null
                )
            }
        }

        compose.onNodeWithText("Meeting recording").performClick()
        compose.onNodeWithText("Team agreed to ship on Friday.").assertIsDisplayed()
        compose.runOnIdle { user.value = AuthUser("other-user", null, null) }
        compose.onNodeWithText("Team agreed to ship on Friday.").assertDoesNotExist()
    }
}
