package com.rearvy.android.ui

import androidx.compose.material3.DrawerState
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.compose.ui.unit.LayoutDirection
import com.rearvy.android.data.model.DailyAiUsage
import com.rearvy.android.ui.theme.RearvyTheme
import com.rearvy.android.viewmodel.MariaUiState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test

class RearvyBottomBarTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun mariaLogoRingFillsAsTheDailyAllowanceRunsOut() {
        var usage by mutableStateOf(DailyAiUsage(limit = 100, remaining = 50))
        compose.setContent {
            RearvyTheme {
                RearvyBottomBar(RearvyRoute.CHAT, MariaUiState(), false, dailyUsage = usage) {}
            }
        }

        val chat = compose.onNodeWithContentDescription("Chat")
        val ring = compose.onNodeWithTag("chat_tab_usage_ring", useUnmergedTree = true)
        fun greenPixels(): Int {
            val pixels = ring.captureToImage().toPixelMap()
            return (0 until pixels.height).sumOf { y ->
                (0 until pixels.width).count { x ->
                    val pixel = pixels[x, y]
                    pixel.green > pixel.red + 0.2f && pixel.green > pixel.blue + 0.1f
                }
            }
        }

        assertEquals("50% of daily AI allowance remaining", chat.fetchSemanticsNode().config[SemanticsProperties.StateDescription])
        val partial = greenPixels()
        assertTrue(partial > 0)
        compose.runOnIdle { usage = usage.copy(remaining = 0) }
        assertEquals("0% of daily AI allowance remaining", chat.fetchSemanticsNode().config[SemanticsProperties.StateDescription])
        assertTrue(greenPixels() > partial)
    }

    @Test
    fun primaryTabsAreAccessibleFromSecondaryRoutesAndFollowSelection() {
        var currentRoute by mutableStateOf(RearvyRoute.SETTINGS)
        compose.setContent {
            RearvyTheme {
                RearvyBottomBar(
                    currentRoute = currentRoute,
                    mariaState = MariaUiState(),
                    isOffline = false,
                    onNavigate = { currentRoute = it }
                )
            }
        }

        val chat = compose.onNodeWithContentDescription("Chat").assertIsDisplayed()
        compose.onNode(
            hasTestTag("chat_tab_maria_orb") and hasAnyAncestor(hasContentDescription("Chat")),
            useUnmergedTree = true
        ).assertIsDisplayed()
        val apps = compose.onNodeWithContentDescription("Apps").assertIsDisplayed()
        chat.assertIsNotSelected()
        apps.assertIsNotSelected()

        apps.performClick().assertIsSelected()
        chat.performClick().assertIsSelected()
        apps.assertIsNotSelected()
    }

    @Test
    fun theHighlightFollowsTheDragAndChangesTabsOnRelease() {
        var currentRoute by mutableStateOf(RearvyRoute.CHAT)
        val drawer = DrawerState(DrawerValue.Closed)
        compose.setContent {
            RearvyTheme {
                ModalNavigationDrawer(
                    drawerState = drawer,
                    drawerContent = { ModalDrawerSheet { Text("Workspace menu") } }
                ) {
                    RearvyBottomBar(currentRoute, MariaUiState(), false) { currentRoute = it }
                }
            }
        }

        val tabs = compose.onNodeWithTag("workspace_tabs")
        val chat = compose.onNodeWithContentDescription("Chat").assertIsSelected()
        val apps = compose.onNodeWithContentDescription("Apps").assertIsNotSelected()
        val restingPixels = tabs.captureToImage().toPixelMap()
        val centerX = restingPixels.width / 2
        val centerY = restingPixels.height / 2

        tabs.performTouchInput {
            down(Offset(width * 0.25f, center.y))
            moveTo(center)
        }
        chat.assertIsSelected()
        val draggingPixels = tabs.captureToImage().toPixelMap()
        assertTrue(draggingPixels[centerX, centerY].blue > restingPixels[centerX, centerY].blue)

        tabs.performTouchInput {
            moveTo(Offset(width * 0.75f, center.y))
            cancel()
        }
        chat.assertIsSelected()

        tabs.performTouchInput {
            down(Offset(width * 0.25f, center.y))
            moveTo(Offset(width * 0.75f, center.y))
        }
        chat.assertIsSelected()
        tabs.performTouchInput { up() }
        apps.assertIsSelected()
        compose.runOnIdle { assertTrue(drawer.isClosed) }

        tabs.performTouchInput {
            swipe(start = Offset(width * 0.75f, center.y), end = Offset(width * 0.25f, center.y))
        }
        chat.assertIsSelected()
    }

    @Test
    fun swipesFollowTheVisualTabOrderInRightToLeftLayouts() {
        var currentRoute by mutableStateOf(RearvyRoute.CHAT)
        compose.setContent {
            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                RearvyTheme {
                    RearvyBottomBar(currentRoute, MariaUiState(), false) { currentRoute = it }
                }
            }
        }

        compose.onNodeWithTag("workspace_tabs").performTouchInput {
            swipe(start = Offset(width * 0.75f, center.y), end = Offset(width * 0.25f, center.y))
        }
        compose.onNodeWithContentDescription("Apps").assertIsSelected()
    }
}
