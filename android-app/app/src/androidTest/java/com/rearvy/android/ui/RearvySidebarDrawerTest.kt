package com.rearvy.android.ui

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.semantics.SemanticsActions
import com.rearvy.android.ui.theme.RearvyTheme
import com.rearvy.android.viewmodel.ChatUiState
import java.util.concurrent.atomic.AtomicReference
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class RearvySidebarDrawerTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun profileMenuOpensTheApiKeyScreen() {
        val destination = AtomicReference<RearvyRoute?>()
        compose.setContent {
            RearvyTheme {
                RearvySidebarDrawer(
                    drawerOpen = true,
                    currentRoute = RearvyRoute.CHAT,
                    chatState = ChatUiState(),
                    displayName = "Test account",
                    userEmail = null,
                    initials = "TA",
                    onNavigate = destination::set,
                    onSelectProject = {},
                    onOpenChat = {},
                    onRefreshChats = {},
                    onPinChat = { _, _ -> },
                    onRenameChat = {},
                    onDeleteChat = {},
                    onNewProject = {},
                    onSignOut = {}
                )
            }
        }

        for (label in listOf("More", "Library", "Meetings", "Trading")) {
            compose.onNodeWithText(label).assertDoesNotExist()
        }
        compose.onNodeWithText("Settings").assertDoesNotExist()
        compose.onNodeWithContentDescription("Account menu").performClick()
        val apiKey = compose.onNodeWithText("API key").assertIsDisplayed()
        val settings = compose.onNodeWithText("Settings").assertIsDisplayed()
        assertTrue(settings.fetchSemanticsNode().boundsInRoot.top >= apiKey.fetchSemanticsNode().boundsInRoot.bottom)
        apiKey.performSemanticsAction(SemanticsActions.OnClick) { it() }
        assertEquals(RearvyRoute.API_KEYS, destination.get())
    }
}
