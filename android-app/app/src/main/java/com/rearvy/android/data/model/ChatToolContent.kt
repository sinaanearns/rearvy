package com.rearvy.android.data.model

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull

sealed interface ChatToolContent {
    data class MarketChart(
        val symbol: String,
        val timeframe: String,
        val action: String?,
        val entry: Double?,
        val stopLoss: Double?,
        val takeProfit: Double?
    ) : ChatToolContent

    data class Calendar(val events: List<Event>) : ChatToolContent {
        data class Event(val title: String, val start: String)
    }
}

@Serializable
data class MarketCandlesResponse(
    val candles: List<MarketCandle>,
    val sourceLabel: String
)

@Serializable
data class MarketCandle(
    val time: Long,
    val open: Double,
    val high: Double,
    val low: Double,
    val close: Double
) {
    fun isValid(): Boolean = time in 1..253402300799 &&
        listOf(open, high, low, close).all { it.isFinite() } &&
        low <= minOf(open, close) && high >= maxOf(open, close)
}

private val marketSymbol = Regex("[A-Z0-9./=_-]{1,24}")

internal fun decodeChatToolContent(toolName: String, output: JsonElement?): ChatToolContent? {
    val result = output as? JsonObject ?: return null
    if ((result["ok"] as? JsonPrimitive)?.booleanOrNull == false || result.text("error") != null) return null

    return when (toolName) {
        "getMarketChart", "getTradingOpinion", "getBestTradeOpportunity" -> {
            val candidate = if (toolName == "getBestTradeOpportunity") result["bestTrade"] as? JsonObject ?: return null else result
            val opinion = candidate["opinion"] as? JsonObject ?: candidate
            val symbol = opinion.text("symbol")?.uppercase()?.takeIf(marketSymbol::matches) ?: return null
            ChatToolContent.MarketChart(
                symbol, opinion.text("timeframe") ?: "D1",
                opinion.text("action")?.takeIf { it == "Buy" || it == "Sell" || it == "Hold" },
                opinion.price("entry"), opinion.price("stopLoss"), opinion.price("takeProfit")
            )
        }
        "getCalendarEvents" -> {
            val events = result["events"] as? JsonArray ?: return null
            ChatToolContent.Calendar(events.take(25).mapNotNull { value ->
                val event = value as? JsonObject ?: return@mapNotNull null
                val start = event.text("start") ?: return@mapNotNull null
                val title = event.text("summary")?.take(160) ?: "Untitled event"
                ChatToolContent.Calendar.Event(title, start)
            })
        }
        else -> null
    }
}

private fun JsonObject.text(key: String): String? =
    (this[key] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }

private fun JsonObject.price(key: String): Double? =
    (this[key] as? JsonPrimitive)?.doubleOrNull?.takeIf { it.isFinite() && it > 0 }
