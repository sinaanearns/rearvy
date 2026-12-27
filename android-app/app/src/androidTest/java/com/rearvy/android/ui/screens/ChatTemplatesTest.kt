package com.rearvy.android.ui.screens

import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.lifecycle.viewmodel.compose.viewModel
import com.rearvy.android.RearvyApplication
import com.rearvy.android.data.model.ChatMessageUi
import com.rearvy.android.data.model.MariaFamiliarity
import com.rearvy.android.data.model.ToolCallUi
import com.rearvy.android.data.network.GiphyCatalog
import com.rearvy.android.ui.theme.RearvyTheme
import com.rearvy.android.viewmodel.AppUiState
import com.rearvy.android.viewmodel.ChatUiState
import com.rearvy.android.viewmodel.ChatViewModel
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class ChatTemplatesTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun approvalsAppearInTheConversationWithoutAComposerSwitch() {
        val approval = ToolCallUi(
            toolCallId = "phone-call-test",
            toolName = "Phone call",
            question = "Call Sam?",
            isPendingApproval = true
        )
        compose.setContent {
            val app = LocalContext.current.applicationContext as RearvyApplication
            val chat: ChatViewModel = viewModel(factory = ChatViewModel.Factory(app.container))
            RearvyTheme {
                ChatScreen(
                    appState = AppUiState(),
                    chatState = ChatUiState(messages = listOf(
                        ChatMessageUi("user", "user", "Call Sam"),
                        ChatMessageUi("assistant", "assistant", "", tools = listOf(approval))
                    )),
                    chatViewModel = chat,
                    onOpenKnowledge = {},
                    onRefreshUsageAndAlerts = {}
                )
            }
        }
        compose.onNodeWithText("Choose model").assertIsDisplayed()
        compose.onNodeWithText("Approvals on").assertDoesNotExist()
        compose.onNodeWithText("Approvals off").assertDoesNotExist()
        compose.onNodeWithText("Call Sam?").assertIsDisplayed()
        compose.onNodeWithText("Approve").assertIsDisplayed()
        compose.onNodeWithText("Deny").assertIsDisplayed()
    }

    @Test
    fun sendingBeforeTheWelcomeSuppressesTheGreetingWithoutStarters() {
        val state = mutableStateOf(ChatUiState(mariaWelcome = ChatMessageUi(
            "welcome", "assistant", MariaFamiliarity.NEW.welcomeText, paceMariaReply = true
        )))
        compose.mainClock.autoAdvance = false
        compose.setContent {
            val app = LocalContext.current.applicationContext as RearvyApplication
            val chat: ChatViewModel = viewModel(factory = ChatViewModel.Factory(app.container))
            val modelState by chat.uiState.collectAsState()
            RearvyTheme {
                ChatScreen(
                    appState = AppUiState(),
                    chatState = state.value.copy(isMariaWelcomeRevealed = modelState.isMariaWelcomeRevealed),
                    chatViewModel = chat,
                    onOpenKnowledge = {},
                    onRefreshUsageAndAlerts = {}
                )
            }
        }

        compose.onNodeWithText("What’s next?").assertDoesNotExist()
        compose.mainClock.advanceTimeBy(3_000)
        compose.runOnIdle {
            state.value = state.value.copy(messages = listOf(ChatMessageUi("first", "user", "Hello Maria")))
        }
        compose.mainClock.advanceTimeBy(5_000)
        compose.onNodeWithText("Hey, I’m Maria.").assertDoesNotExist()
        compose.onNodeWithText("Hello Maria").assertIsDisplayed()
        compose.mainClock.autoAdvance = true
    }

    @Test
    fun mariaShowsTypingBeforeDeliveringSeparateBubblesAndGif() {
        val reply = ChatMessageUi("reply", "assistant", "", isStreaming = true, paceMariaReply = true)
        val state = mutableStateOf(ChatUiState(messages = listOf(ChatMessageUi("user", "user", "I did it!"), reply)))
        compose.setContent {
            val app = LocalContext.current.applicationContext as RearvyApplication
            val chat: ChatViewModel = viewModel(factory = ChatViewModel.Factory(app.container))
            RearvyTheme {
                ChatScreen(
                    appState = AppUiState(), chatState = state.value, chatViewModel = chat,
                    onOpenKnowledge = {}, onRefreshUsageAndAlerts = {}
                )
            }
        }

        compose.onNodeWithContentDescription("Maria is typing").assertIsDisplayed()
        compose.mainClock.autoAdvance = false
        compose.runOnIdle {
            state.value = state.value.copy(messages = listOf(state.value.messages.first(), reply.copy(
                text = "That’s great 🎉\n\nHow does it feel?", isStreaming = false
            )))
        }
        compose.mainClock.advanceTimeBy(550)
        compose.onNodeWithText("That’s great 🎉").assertIsDisplayed()
        compose.onNodeWithContentDescription("Maria is typing").assertIsDisplayed()
        compose.onNodeWithText("How does it feel?").assertDoesNotExist()
        compose.mainClock.advanceTimeBy(1300)
        compose.onNodeWithText("How does it feel?").assertIsDisplayed()
        compose.onNodeWithContentDescription("Maria is typing").assertDoesNotExist()
        compose.mainClock.autoAdvance = true
        compose.onNodeWithContentDescription("Nice!").assertIsDisplayed()
    }

    @Test
    fun gifSearchOpensWithoutTheHeaderRow() {
        compose.setContent {
            RearvyTheme {
                ChatGifPicker(onDismiss = {}, onSelectGiphy = {})
            }
        }

        val search = compose.onNodeWithText("Search GIFs").assertIsDisplayed()
        compose.onNodeWithText("Reactions").assertDoesNotExist()
        compose.onNodeWithText("GIPHY").assertDoesNotExist()
        compose.onNodeWithText("On this device").assertDoesNotExist()
        if (GiphyCatalog.available) {
            val credit = compose.onNodeWithContentDescription("Powered by GIPHY").assertIsDisplayed()
            assertTrue(credit.fetchSemanticsNode().boundsInRoot.top > search.fetchSemanticsNode().boundsInRoot.bottom)
        }
    }

}
