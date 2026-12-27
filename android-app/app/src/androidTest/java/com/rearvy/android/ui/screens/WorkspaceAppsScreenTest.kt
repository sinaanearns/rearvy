package com.rearvy.android.ui.screens

import android.net.Uri
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.rearvy.android.data.model.ConnectedIntegration
import com.rearvy.android.ui.theme.RearvyTheme
import com.rearvy.android.viewmodel.WorkspaceHubUiState
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class WorkspaceAppsScreenTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun listsMultipleGoogleConnectionsAndAddsAccountsForTheSelectedProvider() {
        val selected = mutableListOf<AccountProvider?>()
        compose.setContent {
            RearvyTheme {
                WorkspaceAppsScreen(
                    state = WorkspaceHubUiState(
                        integrations = listOf(
                            ConnectedIntegration("yt-1", "youtube", "Studio channel", "active"),
                            ConnectedIntegration("yt-2", "youtube", "Personal channel", "active"),
                            ConnectedIntegration("gm-1", "gmail", "work@example.com", "active"),
                            ConnectedIntegration("gm-2", "gmail", "personal@example.com", "attention"),
                            ConnectedIntegration("store", "shopify", "Store", "active")
                        )
                    ),
                    onRefresh = {},
                    onManageAccounts = { selected.add(it) },
                    onOpenSite = {},
                    onDeleteSite = {}
                )
            }
        }

        compose.onNodeWithText("Apps that work through Rearvy").assertDoesNotExist()
        compose.onNodeWithText("CONNECTOR CATALOG").assertDoesNotExist()
        compose.onNodeWithText("Glims").assertIsDisplayed()
        compose.onNodeWithContentDescription("Open Glims Reels").assertIsDisplayed()
        listOf("Studio channel", "Personal channel", "work@example.com", "personal@example.com", "Shopify").forEach {
            compose.onNodeWithText(it).assertIsDisplayed()
        }
        compose.onNodeWithText("ATTENTION").assertIsDisplayed()
        compose.onNodeWithContentDescription("Add YouTube account").performClick()
        compose.onNodeWithContentDescription("Add Gmail account").performClick()
        compose.onNodeWithText("Manage accounts").performClick()
        compose.runOnIdle {
            assertEquals(listOf(AccountProvider.YOUTUBE, AccountProvider.GMAIL, null), selected)
        }
    }

    @Test
    fun accountLinksPreserveTheSelectedProviderThroughBrowserSignIn() {
        val link = workspaceAccountsUri("https://rearvy.example/", AccountProvider.GMAIL)
        assertEquals("rearvy.example", link.host)
        assertEquals("/login", link.path)
        val destination = Uri.parse(requireNotNull(link.getQueryParameter("redirect")))
        assertEquals("/settings", destination.path)
        assertEquals("accounts", destination.getQueryParameter("tab"))
        assertEquals("gmail", destination.getQueryParameter("connect"))
    }

    @Test
    fun glimsCardOpensTheGlimsWebAppFromTheConfiguredOrigin() {
        val opened = mutableListOf<String>()
        compose.setContent {
            RearvyTheme {
                WorkspaceAppsScreen(
                    state = WorkspaceHubUiState(),
                    baseUrl = "https://www.rearvy.com/",
                    onRefresh = {},
                    onManageAccounts = {},
                    onOpenSite = { opened.add(it) },
                    onDeleteSite = {}
                )
            }
        }

        compose.onNodeWithText("Glims").assertIsDisplayed()
        compose.onNodeWithContentDescription("Open Glims").performClick()
        compose.runOnIdle {
            assertEquals(listOf("https://www.rearvy.com/glims"), opened)
        }
    }
}
