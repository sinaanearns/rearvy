package com.rearvy.android.ui

import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Apps
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.rearvy.android.data.model.DailyAiUsage
import com.rearvy.android.ui.components.MariaGlobeOrb
import com.rearvy.android.ui.components.mariaSpeechScale
import com.rearvy.android.ui.components.UsageProgressArc
import com.rearvy.android.ui.theme.RearvyColors
import com.rearvy.android.viewmodel.MariaUiState
import kotlin.math.roundToInt

private val TabSpacing = 8.dp
private val TabHeight = 48.dp

@Composable
internal fun RearvyBottomBar(
    currentRoute: RearvyRoute,
    mariaState: MariaUiState,
    isOffline: Boolean,
    dailyUsage: DailyAiUsage? = null,
    onNavigate: (RearvyRoute) -> Unit
) {
    val remaining = dailyUsage?.remainingFraction
    val allowanceDescription = remaining?.let {
        if (it > 0f && it < 0.01f) "Less than 1% of daily AI allowance remaining"
        else "${(it * 100).roundToInt()}% of daily AI allowance remaining"
    } ?: dailyUsage?.takeIf { it.status == "tracked" }?.used?.let { "$it AI requests today" }
    val selectedPosition = when (currentRoute) {
        RearvyRoute.CHAT -> 0f
        RearvyRoute.APPS -> 1f
        else -> null
    }
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val navigate by rememberUpdatedState(onNavigate)
    var dragPosition by remember { mutableStateOf<Float?>(null) }
    val animatedPosition by animateFloatAsState(
        targetValue = dragPosition ?: selectedPosition ?: 0.5f,
        animationSpec = if (dragPosition != null) snap() else spring(
            dampingRatio = Spring.DampingRatioNoBouncy,
            stiffness = Spring.StiffnessMediumLow
        ),
        label = "Workspace tab highlight"
    )

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .background(RearvyColors.Background)
            .navigationBarsPadding()
            .padding(horizontal = 12.dp, vertical = 4.dp),
        contentAlignment = Alignment.Center
    ) {
        Row(
            modifier = Modifier
                .widthIn(max = 304.dp)
                .fillMaxWidth()
                .selectableGroup()
                .testTag("workspace_tabs")
                .drawBehind {
                    if (selectedPosition != null || dragPosition != null) {
                        val position = (dragPosition ?: animatedPosition).coerceIn(0f, 1f)
                        drawTabHighlight(if (rtl) 1f - position else position)
                    }
                }
                .pointerInput(currentRoute, rtl) {
                    val direction = if (rtl) -1f else 1f
                    var startPosition = 0f
                    try {
                        detectHorizontalDragGestures(
                            onDragStart = { down ->
                                startPosition = selectedPosition ?: if ((down.x - size.width / 2f) * direction < 0f) 0f else 1f
                                dragPosition = if (selectedPosition == null) startPosition else animatedPosition
                            },
                            onDragEnd = {
                                val target = if ((dragPosition ?: startPosition) < 0.5f) 0f else 1f
                                dragPosition = null
                                if (target != startPosition) {
                                    navigate(if (target == 0f) RearvyRoute.CHAT else RearvyRoute.APPS)
                                }
                            },
                            onDragCancel = { dragPosition = null }
                        ) { _, delta ->
                            val travel = (size.width + TabSpacing.toPx()) / 2f
                            val position = dragPosition ?: startPosition
                            dragPosition = (position + (delta * direction / travel)).coerceIn(0f, 1f)
                        }
                    } finally {
                        dragPosition = null
                    }
                },
            horizontalArrangement = Arrangement.spacedBy(TabSpacing)
        ) {
            WorkspaceTab(
                "Chat", currentRoute == RearvyRoute.CHAT, { onNavigate(RearvyRoute.CHAT) },
                detail = allowanceDescription
            ) {
                Box(contentAlignment = Alignment.Center) {
                    if (remaining != null) {
                        UsageProgressArc(
                            progress = 1f - remaining,
                            color = RearvyColors.EmeraldHealthy,
                            modifier = Modifier.size(30.dp).testTag("chat_tab_usage_ring")
                        )
                    }
                    MariaGlobeOrb(
                        modifier = Modifier.testTag("chat_tab_maria_orb").mariaSpeechScale(mariaState),
                        size = 22.dp,
                        isListening = mariaState.isListening,
                        isSpeaking = mariaState.isSpeaking,
                        isBusy = mariaState.isVoiceConnecting || mariaState.isThinking,
                        isOffline = isOffline
                    )
                }
            }
            WorkspaceTab("Apps", currentRoute == RearvyRoute.APPS, { onNavigate(RearvyRoute.APPS) }) { tint ->
                Icon(Icons.Filled.Apps, contentDescription = null, tint = tint, modifier = Modifier.size(22.dp))
            }
        }
    }
}

private fun DrawScope.drawTabHighlight(position: Float) {
    val gap = TabSpacing.toPx()
    val tabWidth = (size.width - gap) / 2f
    if (tabWidth <= 0f) return

    // Keep the glass smaller than the touch target, even while it stretches.
    val stretch = 4f * position * (1f - position)
    val width = minOf(tabWidth, 80.dp.toPx() + 12.dp.toPx() * stretch)
    val height = 34.dp.toPx() - 3.dp.toPx() * stretch
    val centerX = tabWidth / 2f + (tabWidth + gap) * position
    val top = (size.height - height) / 2f
    val left = centerX - width / 2f
    val corner = CornerRadius(height / 2f)

    drawRoundRect(
        brush = Brush.verticalGradient(
            colors = listOf(RearvyColors.SidebarAccent, RearvyColors.InputBg),
            startY = top,
            endY = top + height
        ),
        topLeft = Offset(left, top),
        size = Size(width, height),
        cornerRadius = corner
    )
    drawRoundRect(
        brush = Brush.radialGradient(
            colors = listOf(RearvyColors.SkyDawnTop.copy(alpha = 0.19f), Color.Transparent),
            center = Offset(centerX + width * (position - 0.5f) * 0.4f, top),
            radius = width * 0.56f
        ),
        topLeft = Offset(left, top),
        size = Size(width, height),
        cornerRadius = corner
    )
    val rim = 1.dp.toPx()
    drawRoundRect(
        brush = Brush.verticalGradient(
            colors = listOf(Color.White.copy(alpha = 0.28f), RearvyColors.BorderGlass),
            startY = top,
            endY = top + height
        ),
        topLeft = Offset(left + rim / 2f, top + rim / 2f),
        size = Size(width - rim, height - rim),
        cornerRadius = CornerRadius((height - rim) / 2f),
        style = Stroke(rim)
    )
}

@Composable
private fun RowScope.WorkspaceTab(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    detail: String? = null,
    icon: @Composable (Color) -> Unit
) {
    Box(
        modifier = Modifier
            .weight(1f)
            .height(TabHeight)
            .clip(CircleShape)
            .selectable(selected = selected, role = Role.Tab, onClick = onClick)
            .semantics {
                contentDescription = label
                if (detail != null) stateDescription = detail
            },
        contentAlignment = Alignment.Center
    ) {
        icon(if (selected) RearvyColors.TextPrimary else RearvyColors.TextMuted)
    }
}
