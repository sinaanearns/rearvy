package com.rearvy.android.ui.screens

import android.content.Context
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.test.platform.app.InstrumentationRegistry
import com.rearvy.android.RearvyApplication
import com.rearvy.android.data.model.ChatMessageUi
import com.rearvy.android.data.model.MariaFamiliarity
import com.rearvy.android.ui.theme.RearvyTheme
import com.rearvy.android.viewmodel.AppUiState
import com.rearvy.android.viewmodel.ChatDictationState
import com.rearvy.android.viewmodel.ChatUiState
import com.rearvy.android.viewmodel.ChatViewModel
import java.util.UUID
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test

class ChatKeyboardShortcutTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun theComposerShowsShortcutsOutsideTheTrimmedToolsMenu() {
        val state = ChatUiState(showMariaWelcome = false)
        compose.setContent {
            val app = LocalContext.current.applicationContext as RearvyApplication
            val chat: ChatViewModel = viewModel(factory = ChatViewModel.Factory(app.container))
            RearvyTheme {
                ChatScreen(
                    appState = AppUiState(),
                    chatState = state,
                    chatViewModel = chat,
                    onOpenKnowledge = {},
                    onRefreshUsageAndAlerts = {}
                )
            }
        }

        compose.onNodeWithText("Choose model").assertIsDisplayed().assertHasClickAction()
        compose.onNodeWithText("Approvals on").assertDoesNotExist()
        compose.onNodeWithText("Approvals off").assertDoesNotExist()
        compose.onNodeWithContentDescription("Choose GIF").assertIsDisplayed()
        compose.onNodeWithContentDescription("Chat tools").performClick()
        compose.onNodeWithTag("composer-menu").assertIsDisplayed()
        compose.onNodeWithText("Attach image").assertIsDisplayed()
        compose.onNodeWithText("Remember").assertIsDisplayed()
        val inTools = hasAnyAncestor(hasTestTag("composer-menu"))
        for (label in listOf("Choose model", "Daily usage", "Approvals on", "Approvals off")) {
            compose.onAllNodes(inTools and hasText(label, substring = true)).assertCountEquals(0)
        }
        for (label in listOf("Employees", "Trading", "Make PDF", "Computer research", "All tools")) {
            compose.onNodeWithText(label).assertIsDisplayed().assertHasClickAction()
        }
        for (label in listOf("Improve prompt", "Attach GIF", "GIF reactions", "Daily usage", "Conversation starters", "Work in a folder", "Library", "Meetings")) {
            compose.onNodeWithText(label).assertDoesNotExist()
        }
    }

    @Test
    fun theMicrophoneShowsRecordingAndTranscriptionWithoutSendingTheDraft() {
        val state = mutableStateOf(ChatUiState(inputText = "Existing draft", showMariaWelcome = false))
        compose.setContent {
            val app = LocalContext.current.applicationContext as RearvyApplication
            val chat: ChatViewModel = viewModel(factory = ChatViewModel.Factory(app.container))
            RearvyTheme {
                ChatScreen(
                    appState = AppUiState(),
                    chatState = state.value,
                    chatViewModel = chat,
                    onOpenKnowledge = {},
                    onRefreshUsageAndAlerts = {}
                )
            }
        }

        compose.onNodeWithContentDescription("Dictate message").assertIsDisplayed().assertHasClickAction()
        compose.runOnIdle { state.value = state.value.copy(dictation = ChatDictationState.RECORDING) }
        compose.onNodeWithContentDescription("Stop dictation").assertIsDisplayed().assertHasClickAction()
        compose.onNodeWithContentDescription("Send message").assertIsNotEnabled()
        compose.runOnIdle { state.value = state.value.copy(dictation = ChatDictationState.TRANSCRIBING) }
        compose.onNodeWithContentDescription("Preparing your text…").assertIsDisplayed().assertIsNotEnabled()
        compose.onNodeWithText("Existing draft").assertIsDisplayed()
    }

    @Test
    fun theComposerOffersDictationInNewAndStreamingChats() {
        val state = mutableStateOf(ChatUiState())
        compose.setContent {
            val app = LocalContext.current.applicationContext as RearvyApplication
            val chat: ChatViewModel = viewModel(factory = ChatViewModel.Factory(app.container))
            RearvyTheme {
                ChatScreen(
                    appState = AppUiState(),
                    chatState = state.value,
                    chatViewModel = chat,
                    onOpenKnowledge = {},
                    onRefreshUsageAndAlerts = {}
                )
            }
        }

        val microphone = compose.onNodeWithContentDescription("Dictate message")
        microphone.assertIsDisplayed().assertHasClickAction()
        compose.runOnIdle {
            state.value = ChatUiState(activeChatId = "chat", isStreaming = true)
        }
        microphone.assertIsDisplayed().assertHasClickAction()
        compose.onNodeWithContentDescription("Open Rearvy Keyboard").assertDoesNotExist()
    }

    @Test
    fun swipingLeftQuotesTheWelcomeMessageAndCancelKeepsTheTypedText() {
        compose.setContent {
            val app = LocalContext.current.applicationContext as RearvyApplication
            val chat: ChatViewModel = viewModel(factory = ChatViewModel.Factory(app.container))
            val state by chat.uiState.collectAsState()
            RearvyTheme {
                ChatScreen(
                    appState = AppUiState(),
                    chatState = state.copy(mariaWelcome = WELCOME_MESSAGE, isMariaWelcomeRevealed = true),
                    chatViewModel = chat,
                    onOpenKnowledge = {},
                    onRefreshUsageAndAlerts = {}
                )
            }
        }

        val message = compose.onNodeWithText("What’s on your mind?")
        val replyPreview = compose.onNodeWithText("Replying to Maria")
        message.performTouchInput { swipeRight() }
        replyPreview.assertDoesNotExist()
        message.performTouchInput { swipeLeft() }
        replyPreview.assertIsDisplayed()
        compose.onNodeWithContentDescription("Love").assertDoesNotExist()

        compose.onNode(hasSetTextAction()).performTextInput("Can you help me plan today?")
        compose.onNodeWithContentDescription("Cancel reply").performClick()
        replyPreview.assertDoesNotExist()
        compose.onNodeWithText("Can you help me plan today?").assertIsDisplayed()
    }

    @Test
    fun theWelcomeBubblesKeepTheirReactionsWhenTheConversationStarts() {
        val state = mutableStateOf(ChatUiState(mariaWelcome = WELCOME_MESSAGE, isMariaWelcomeRevealed = true))
        compose.setContent {
            val app = LocalContext.current.applicationContext as RearvyApplication
            val chat: ChatViewModel = viewModel(factory = ChatViewModel.Factory(app.container))
            RearvyTheme {
                ChatScreen(
                    appState = AppUiState(),
                    chatState = state.value,
                    chatViewModel = chat,
                    onOpenKnowledge = {},
                    onRefreshUsageAndAlerts = {}
                )
            }
        }

        val greeting = compose.onNodeWithText("Hey, I’m Maria.")
        val prompt = compose.onNodeWithText("What’s on your mind?")
        greeting.assertIsDisplayed().performTouchInput { click() }
        compose.onNodeWithContentDescription("Love").assertDoesNotExist()
        greeting.performTouchInput { longClick() }
        compose.onNodeWithContentDescription("Love").performClick()
        compose.onNodeWithContentDescription("Love reaction").assertIsDisplayed()

        prompt.performTouchInput { longClick() }
        compose.onNodeWithContentDescription("Like").performClick()
        compose.onNodeWithContentDescription("Like reaction").assertIsDisplayed()

        compose.runOnIdle {
            state.value = state.value.copy(
                activeChatId = "new-chat",
                messages = listOf(ChatMessageUi("first-reply", "user", "Hello, Maria"))
            )
        }
        greeting.assertIsDisplayed()
        prompt.assertIsDisplayed()
        compose.onNodeWithText("Hello, Maria").assertIsDisplayed()
        compose.onNodeWithContentDescription("Love reaction").assertIsDisplayed()
        prompt.performTouchInput { longClick() }
        compose.onNodeWithContentDescription("Like").performClick()
        compose.onNodeWithContentDescription("Like reaction").assertDoesNotExist()
    }

    @Test
    fun chatExposesMariaAndDecodesGifsAndOffersMessageReactions() {
        var startedCall = false
        val conversationTitle = "How much did we do this month?"
        compose.setContent {
            val app = LocalContext.current.applicationContext as RearvyApplication
            val chat: ChatViewModel = viewModel(factory = ChatViewModel.Factory(app.container))
            RearvyTheme {
                ChatScreen(
                    appState = AppUiState(isOffline = false),
                    chatState = ChatUiState(
                        activeChatId = "chat-with-title",
                        activeChatTitle = conversationTitle,
                        messages = listOf(
                            ChatMessageUi("1", "assistant", "Hey there"),
                            ChatMessageUi("2", "user", "", gifDataUrl = ANIMATED_GIF)
                        ),
                        showMariaWelcome = false
                    ),
                    chatViewModel = chat,
                    onOpenKnowledge = {},
                    onRefreshUsageAndAlerts = {},
                    onToggleCall = { startedCall = true }
                )
            }
        }

        compose.onNodeWithText(conversationTitle).assertDoesNotExist()
        compose.onNodeWithText("Maria").assertIsDisplayed().assertHasNoClickAction()
        compose.onNodeWithContentDescription("Call Maria").performClick()
        compose.runOnIdle {
            check(startedCall)
        }
        compose.onNodeWithContentDescription("Choose GIF").assertHasClickAction()
        compose.waitUntil(5_000) {
            compose.onAllNodesWithContentDescription("Animated GIF").fetchSemanticsNodes().isNotEmpty()
        }
        compose.onNodeWithContentDescription("Animated GIF").assertIsDisplayed()

        val message = compose.onNodeWithText("Hey there")
        message.performTouchInput { longClick() }
        compose.onNodeWithContentDescription("Love").performClick()
        compose.onNodeWithContentDescription("Love reaction").assertIsDisplayed()
        message.performTouchInput { longClick() }
        compose.onNodeWithContentDescription("Laugh").performClick()
        compose.onNodeWithContentDescription("Love reaction").assertDoesNotExist()
        compose.onNodeWithContentDescription("Laugh reaction").assertIsDisplayed()

        message.performTouchInput { longClick() }
        compose.onNodeWithContentDescription("Dislike").assertIsDisplayed()
        compose.onNodeWithContentDescription("Double exclamation").assertIsDisplayed()
        compose.onNodeWithContentDescription("Check mark").assertIsDisplayed()
        compose.onNodeWithContentDescription("Wink").assertDoesNotExist()
        compose.onNodeWithContentDescription("More reactions").performClick()
        compose.onNodeWithContentDescription("Wink").assertIsDisplayed().performClick()
        val winkBadge = compose.onNodeWithContentDescription("Wink reaction")
        winkBadge.assertIsDisplayed()
        val badgeBounds = winkBadge.getBoundsInRoot()
        val messageBounds = message.getBoundsInRoot()
        check(badgeBounds.top < messageBounds.top && badgeBounds.right >= messageBounds.right)

        message.performTouchInput { longClick() }
        compose.onNodeWithContentDescription("More reactions").performClick()
        compose.onNodeWithContentDescription("Wink").performClick()
        winkBadge.assertDoesNotExist()
    }

    @Test
    fun savedReactionsAreScopedToTheAccountAndServer() {
        val context: Context = InstrumentationRegistry.getInstrumentation().targetContext
        val messageId = UUID.randomUUID().toString()
        val server = "https://rearvy.example"
        val reactions = ChatReactions(context, server, "alice")
        reactions[messageId] = ChatReaction.HEART
        assertEquals(ChatReaction.HEART, ChatReactions(context, server, "alice")[messageId])
        assertNull(ChatReactions(context, server, "bob")[messageId])
        assertNull(ChatReactions(context, "https://test.rearvy.example", "alice")[messageId])
        reactions[messageId] = null
        assertNull(ChatReactions(context, server, "alice")[messageId])
    }

    private companion object {
        val WELCOME_MESSAGE = ChatMessageUi("test-welcome", "assistant", MariaFamiliarity.NEW.welcomeText)

        const val ANIMATED_GIF = "data:image/gif;base64,R0lGODlhAgACAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAFAAAACwAAAAAAgACAAAIBgABCAQQEAAh+QQBFAABACwAAAAAAgACAIEAAP8AAAAAAAAAAAAIBgABCAQQEAA7"
    }
}
