package com.rearvy.android.ui.screens

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.unit.dp
import com.rearvy.android.data.model.ClaudeConnection
import com.rearvy.android.data.model.RearvyModelsCatalog
import com.rearvy.android.ui.theme.RearvyTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class ChatModelPickerTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun freeBadgeUsesTheServerAllowanceAndProviderAccountsAreReachable() {
        val free = mutableStateOf(true)
        val linked = mutableStateOf(false)
        var manageCalls = 0
        var selectedModel: String? = null
        compose.setContent {
            val freeAllowance by free
            val claudeLinked by linked
            RearvyTheme {
                Box(Modifier.height(380.dp)) {
                    ChatModelPicker(
                        selectedModel = "auto",
                        freeAllowance = freeAllowance,
                        claude = ClaudeConnection(available = true, linked = claudeLinked, canManage = true),
                        checkingClaude = false,
                        browserError = null,
                        thinkingMode = false,
                        onSelect = { selectedModel = it },
                        onManageClaude = { manageCalls++ },
                        onOpenProvider = {},
                        onToggleThinking = {}
                    )
                }
            }
        }

        compose.onNodeWithText("Free").assertIsDisplayed()
        compose.runOnIdle { free.value = false }
        compose.onNodeWithText("Free").assertDoesNotExist()
        compose.onNodeWithText("Official").assertIsDisplayed()

        compose.onNode(hasScrollAction()).performScrollToNode(hasText("Claude"))
        compose.onNodeWithText("Link your Claude organization").performClick()
        compose.runOnIdle {
            assertEquals(1, manageCalls)
            linked.value = true
        }
        compose.onNodeWithText("Claude").performClick()
        compose.runOnIdle { assertEquals(RearvyModelsCatalog.LINKED_CLAUDE, selectedModel) }

        compose.onNode(hasScrollAction()).performScrollToNode(hasText("ChatGPT"))
        compose.onNodeWithText("ChatGPT").assertIsDisplayed().assertHasNoClickAction()
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("Account linking requires OpenAI partner approval"))
        compose.onNodeWithText("Account linking requires OpenAI partner approval").assertIsDisplayed()
    }
}
