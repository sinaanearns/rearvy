package com.rearvy.android

import com.rearvy.android.data.model.ChatToolContent
import com.rearvy.android.data.model.MarketCandle
import com.rearvy.android.data.model.decodeChatToolContent
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatToolContentTest {
    @Test
    fun marketQuoteAndExistingTradingResultAreRenderable() {
        val quote = Json.parseToJsonElement("""{"symbol":"reliance.ns","timeframe":"D1"}""")
        val signal = Json.parseToJsonElement("""{"opinion":{"symbol":"BTC/USD","timeframe":"H1","action":"Buy","entry":100}}""")
        assertEquals(ChatToolContent.MarketChart("RELIANCE.NS", "D1", null, null, null, null), decodeChatToolContent("getMarketChart", quote))
        assertEquals(ChatToolContent.MarketChart("BTC/USD", "H1", "Buy", 100.0, null, null), decodeChatToolContent("getTradingOpinion", signal))
        assertNull(decodeChatToolContent("getMarketChart", Json.parseToJsonElement("""{"symbol":"AAPL","error":"unavailable"}""")))
    }

    @Test
    fun calendarSeparatesNoEventsFromLookupFailure() {
        val list = Json.parseToJsonElement("""{"ok":true,"events":[{"summary":"Planning","start":"2026-12-07T15:30:00+05:30"}]}""")
        assertEquals(ChatToolContent.Calendar(listOf(ChatToolContent.Calendar.Event("Planning", "2026-12-07T15:30:00+05:30"))), decodeChatToolContent("getCalendarEvents", list))
        assertEquals(ChatToolContent.Calendar(emptyList()), decodeChatToolContent("getCalendarEvents", Json.parseToJsonElement("""{"ok":true,"events":[]}""")))
        assertNull(decodeChatToolContent("getCalendarEvents", Json.parseToJsonElement("""{"ok":false,"events":[]}""")))
    }

    @Test
    fun chartRejectsInvalidProviderValues() {
        val candle = MarketCandle(1_720_000_000, open = 10.0, high = 14.0, low = 8.0, close = 12.0)
        assertTrue(candle.isValid())
        assertFalse(candle.copy(close = Double.NaN).isValid())
        assertFalse(candle.copy(high = 11.0).isValid())
    }
}
