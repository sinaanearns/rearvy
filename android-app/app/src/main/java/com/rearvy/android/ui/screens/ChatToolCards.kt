package com.rearvy.android.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.rearvy.android.data.model.ChatToolContent
import com.rearvy.android.data.model.MarketCandle
import com.rearvy.android.data.model.MarketCandlesResponse
import com.rearvy.android.ui.theme.RearvyColors
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay

private val chartBackground = Color(0xFF020617)
private val chartBorder = Color(0xFF1E293B)
private val chartText = Color(0xFFCBD5E1)
private val axisText = Color(0xFF94A3B8)
private val upCandle = Color(0xFF26A69A)
private val downCandle = Color(0xFFEF5350)
private val resolutions = listOf("1m", "5m", "15m", "1h", "4h", "1d", "1w", "1M", "all")
private val initialResolution = mapOf("M15" to "15m", "M30" to "15m", "H1" to "1h", "H4" to "4h", "D1" to "1d", "W1" to "1w")

@Composable
internal fun ChatMarketChart(
    chart: ChatToolContent.MarketChart,
    loadCandles: suspend (String, String) -> MarketCandlesResponse
) {
    var resolution by rememberSaveable(chart.symbol, chart.timeframe) {
        mutableStateOf(initialResolution[chart.timeframe] ?: "1d")
    }
    var request by remember { mutableIntStateOf(0) }
    var response by remember(chart.symbol, resolution) { mutableStateOf<MarketCandlesResponse?>(null) }
    var failed by remember(chart.symbol, resolution, request) { mutableStateOf(false) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle, chart.symbol, resolution, request) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                try {
                    val market = loadCandles(chart.symbol, resolution)
                    val candles = market.candles.filter(MarketCandle::isValid).distinctBy { it.time }.sortedBy { it.time }
                    check(candles.isNotEmpty())
                    response = market.copy(candles = candles)
                    failed = false
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    failed = true
                }
                delay(if (resolution in listOf("1d", "1w", "1M", "all")) 60_000L else 15_000L)
            }
        }
    }

    Column(
        modifier = Modifier.fillMaxWidth().background(chartBackground).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text("Live Chart (${chart.symbol})", color = chartText, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
            chart.action?.let { action ->
                val tint = when (action) { "Buy" -> upCandle; "Sell" -> downCandle; else -> chartText }
                Text(action, color = tint, fontSize = 12.sp)
            }
        }
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            resolutions.forEach { option ->
                val selected = option == resolution
                val border = if (selected) Color(0xFF22D3EE) else chartBorder
                Text(
                    text = if (option == "all") "All years" else option,
                    color = if (selected) Color(0xFFA5F3FC) else chartText,
                    fontSize = 11.sp,
                    modifier = Modifier.clip(CircleShape).background(border.copy(alpha = 0.2f))
                        .border(1.dp, border, CircleShape).semantics { this.selected = selected }
                        .clickable(role = Role.Button) { resolution = option }
                        .padding(horizontal = 11.dp, vertical = 8.dp)
                )
            }
        }
        val market = response
        if (market != null) {
            CandlestickPlot(market.candles, chart, resolution)
            val last = market.candles.last()
            val timestamp = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.SHORT)
                .withZone(ZoneId.systemDefault()).format(Instant.ofEpochSecond(last.time))
            Text("${market.sourceLabel} · ${formatMarketPrice(last.close)} · $timestamp", color = axisText, fontSize = 11.sp)
        }
        if (failed || market == null) {
            Box(
                Modifier.fillMaxWidth().height(if (market == null) 120.dp else 32.dp),
                contentAlignment = Alignment.Center
            ) {
                if (failed) TextButton(onClick = { request++ }) { Text("Market data unavailable · Retry") }
                else Text("Loading market candles…", color = chartText, fontSize = 12.sp)
            }
        }
    }
}

private fun formatMarketPrice(value: Double): String = NumberFormat.getNumberInstance().apply {
    maximumFractionDigits = if (value < 1.0) 8 else 2
}.format(value)

@Composable
private fun CandlestickPlot(candles: List<MarketCandle>, chart: ChatToolContent.MarketChart, resolution: String) {
    val shape = RoundedCornerShape(8.dp)
    val measurer = rememberTextMeasurer()
    val count = 42
    val maxOffset = (candles.size - count).coerceAtLeast(0)
    var offset by rememberSaveable(chart.symbol, resolution) { mutableIntStateOf(0) }
    val end = candles.size - offset.coerceIn(0, maxOffset)
    val visible = candles.subList((end - count).coerceAtLeast(0), end)
    var selectedTime by remember(chart.symbol, resolution) { mutableStateOf<Long?>(null) }
    val selected = visible.firstOrNull { it.time == selectedTime }
    val description = "${chart.symbol} candlestick chart, ${formatMarketPrice(visible.last().close)} last visible close"
    Canvas(
        Modifier.fillMaxWidth().height(220.dp).clip(shape).border(1.dp, chartBorder, shape)
            .semantics { contentDescription = description }
            .pointerInput(visible) {
                detectTapGestures { point ->
                    val width = (size.width - 68.dp.toPx()).coerceAtLeast(1f)
                    val index = (point.x / width * visible.size).toInt()
                    val candle = visible.getOrNull(index)
                    selectedTime = candle?.time?.takeUnless { it == selectedTime }
                }
            }
            .pointerInput(maxOffset) {
                var drag = 0f
                detectHorizontalDragGestures(onDragStart = {
                    selectedTime = null
                    drag = 0f
                }) { change, amount ->
                    change.consume()
                    drag += amount
                    val step = size.width.toFloat() / count
                    val bars = (drag / step).toInt()
                    if (bars != 0) {
                        offset = (offset + bars).coerceIn(0, maxOffset)
                        drag -= bars * step
                    }
                }
            }
    ) {
        val chartWidth = (size.width - 68.dp.toPx()).coerceAtLeast(1f)
        val chartHeight = size.height - 24.dp.toPx()
        val topInset = 10.dp.toPx()
        val low = visible.minOf { it.low }
        val high = visible.maxOf { it.high }
        val padding = maxOf((high - low) * 0.04, high * 0.0002)
        val upper = high + padding
        val lower = low - padding
        val step = chartWidth / visible.size
        val labelStyle = TextStyle(color = axisText, fontSize = 9.sp)
        fun y(value: Double) = topInset + ((upper - value) / (upper - lower)).toFloat() * (chartHeight - topInset)

        for (line in 0..4) {
            val price = upper - (upper - lower) * line / 4
            val y = y(price)
            drawLine(chartBorder, Offset(0f, y), Offset(chartWidth, y))
            drawText(measurer, formatMarketPrice(price), style = labelStyle,
                topLeft = Offset(chartWidth + 4.dp.toPx(), (y - 6.dp.toPx()).coerceAtLeast(0f)))
        }
        val dateStyle = DateTimeFormatter.ofPattern(
            if (resolution in listOf("1m", "5m", "15m", "1h")) "HH:mm" else "MMM d"
        ).withZone(ZoneId.systemDefault())
        for (index in listOf(0, visible.lastIndex / 2, visible.lastIndex).distinct()) {
            val x = (index + 0.5f) * step
            drawLine(chartBorder, Offset(x, topInset), Offset(x, chartHeight))
            val time = dateStyle.format(Instant.ofEpochSecond(visible[index].time))
            drawText(measurer, time, style = labelStyle,
                topLeft = Offset((x - 16.dp.toPx()).coerceIn(0f, (chartWidth - 32.dp.toPx()).coerceAtLeast(0f)), chartHeight + 4.dp.toPx()))
        }
        visible.forEachIndexed { index, candle ->
            val x = (index + 0.5f) * step
            val color = if (candle.close >= candle.open) upCandle else downCandle
            drawLine(color, Offset(x, y(candle.high)), Offset(x, y(candle.low)), strokeWidth = 1.dp.toPx())
            val open = y(candle.open)
            val close = y(candle.close)
            drawRect(color, Offset(x - step * 0.3f, minOf(open, close)), Size(step * 0.6f, maxOf(1.dp.toPx(), kotlin.math.abs(close - open))))
        }
        val levels = listOf(chart.entry to Color(0xFF3B82F6), chart.stopLoss to downCandle, chart.takeProfit to upCandle)
        levels.forEachIndexed { index, (value, color) ->
            if (value != null && value in lower..upper) {
                val y = y(value)
                drawLine(color, Offset(0f, y), Offset(chartWidth, y), 1.dp.toPx(),
                    pathEffect = if (index == 0) null else PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx())))
            }
        }
        if (selected != null) {
            val x = (visible.indexOf(selected) + 0.5f) * step
            val y = y(selected.close)
            val dashed = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 4.dp.toPx()))
            drawLine(axisText, Offset(x, topInset), Offset(x, chartHeight), pathEffect = dashed)
            drawLine(axisText, Offset(0f, y), Offset(chartWidth, y), pathEffect = dashed)
        }
    }
    if (selected != null) {
        Text(
            "O ${formatMarketPrice(selected.open)}   H ${formatMarketPrice(selected.high)}   " +
                "L ${formatMarketPrice(selected.low)}   C ${formatMarketPrice(selected.close)}",
            color = axisText,
            fontSize = 11.sp
        )
    }
}

@Composable
internal fun ChatCalendarCard(calendar: ChatToolContent.Calendar) {
    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("Calendar", color = RearvyColors.TextPrimary, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
        if (calendar.events.isEmpty()) {
            Text("No events in this time range.", color = RearvyColors.TextMuted, fontSize = 12.sp)
        }
        calendar.events.forEach { event ->
            Column {
                Text(event.title, color = RearvyColors.TextPrimary, fontSize = 13.sp)
                Text(formatCalendarStart(event.start), color = RearvyColors.TextSecondary, fontSize = 12.sp)
            }
        }
    }
}

private fun formatCalendarStart(start: String): String = runCatching {
    if (start.length == 10) LocalDate.parse(start).format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM))
    else OffsetDateTime.parse(start).atZoneSameInstant(ZoneId.systemDefault())
        .format(DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT))
}.getOrDefault(start)
