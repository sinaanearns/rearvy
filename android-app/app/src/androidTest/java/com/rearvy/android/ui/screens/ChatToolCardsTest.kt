package com.rearvy.android.ui.screens

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.rearvy.android.data.model.ChatToolContent
import com.rearvy.android.data.model.MarketCandle
import com.rearvy.android.data.model.MarketCandlesResponse
import com.rearvy.android.ui.theme.RearvyTheme
import java.util.concurrent.CopyOnWriteArrayList
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

class ChatToolCardsTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun chartShowsCandlesAndReloadsAtTheSelectedInterval() {
        val requests = CopyOnWriteArrayList<Pair<String, String>>()
        compose.setContent {
            RearvyTheme {
                ChatMarketChart(ChatToolContent.MarketChart("AAPL", "D1", null, null, null, null)) { symbol, interval ->
                    requests.add(symbol to interval)
                    MarketCandlesResponse(
                        listOf(MarketCandle(1_784_339_200, 180.0, 185.0, 179.0, 184.0)),
                        "Fixture exchange"
                    )
                }
            }
        }
        compose.onNodeWithText("Live Chart (AAPL)").assertIsDisplayed()
        compose.waitUntil(5_000) { requests.isNotEmpty() }
        assertEquals("AAPL" to "1d", requests.first())
        compose.onNodeWithContentDescription("AAPL candlestick chart", substring = true).assertIsDisplayed()
        compose.onNodeWithText("15m").performClick()
        compose.waitUntil(5_000) { ("AAPL" to "15m") in requests }
    }

    @Test
    fun calendarShowsUpcomingEventInsideTheCard() {
        compose.setContent {
            RearvyTheme {
                ChatCalendarCard(ChatToolContent.Calendar(
                    listOf(ChatToolContent.Calendar.Event("Planning sync", "2026-12-07T15:30:00+05:30"))
                ))
            }
        }
        compose.onNodeWithText("Calendar").assertIsDisplayed()
        compose.onNodeWithText("Planning sync").assertIsDisplayed()
    }
}
