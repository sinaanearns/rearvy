package com.rearvy.android.ui.screens

import android.graphics.Paint
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AddReaction
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import com.rearvy.android.ui.theme.RearvyColors

internal val ChatReactionBadgeSize = 32.dp
private val ReactionBlue = Color(0xFF0798E7)
private val QuickReactions = ChatReaction.entries.filter { it.quick }
private val MoreReactions = ChatReaction.entries.filterNot { it.quick }

@Composable
internal fun ChatReactionPicker(
    reaction: ChatReaction?,
    alignToEnd: Boolean,
    onDismiss: () -> Unit,
    onSelect: (ChatReaction) -> Unit
) {
    var showMore by remember { mutableStateOf(false) }
    val gap = with(LocalDensity.current) { 6.dp.roundToPx() }
    val position = remember(alignToEnd, gap) { ReactionPickerPosition(alignToEnd, gap) }
    Popup(
        popupPositionProvider = position,
        onDismissRequest = onDismiss,
        properties = PopupProperties(focusable = true)
    ) {
        Surface(
            shape = RoundedCornerShape(26.dp),
            color = RearvyColors.Muted,
            border = BorderStroke(1.dp, RearvyColors.BorderInput),
            shadowElevation = 8.dp
        ) {
            Column(Modifier.padding(4.dp)) {
                Row(Modifier.horizontalScroll(rememberScrollState())) {
                    QuickReactions.forEach { choice -> ReactionButton(choice, reaction, onSelect) }
                    IconButton(
                        onClick = { showMore = !showMore },
                        modifier = Modifier.size(44.dp)
                    ) {
                        Icon(
                            Icons.Outlined.AddReaction,
                            contentDescription = if (showMore) "Fewer reactions" else "More reactions",
                            tint = RearvyColors.TextSecondary,
                            modifier = Modifier.size(21.dp)
                        )
                    }
                }
                if (showMore) {
                    Row(Modifier.horizontalScroll(rememberScrollState())) {
                        MoreReactions.forEach { choice -> ReactionButton(choice, reaction, onSelect) }
                    }
                }
            }
        }
    }
}

@Composable
private fun ReactionButton(choice: ChatReaction, reaction: ChatReaction?, onSelect: (ChatReaction) -> Unit) {
    val isSelected = choice == reaction
    IconButton(
        onClick = { onSelect(choice) },
        modifier = Modifier.size(44.dp)
            .background(if (isSelected) ReactionBlue.copy(alpha = 0.3f) else Color.Transparent, CircleShape)
            .semantics {
                contentDescription = choice.label
                selected = isSelected
            }
    ) {
        ReactionEmoji(choice, 23.sp)
    }
}

@Composable
internal fun ChatReactionBadge(reaction: ChatReaction, modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier.size(ChatReactionBadgeSize)
            .semantics { contentDescription = "${reaction.label} reaction" },
        shape = CircleShape,
        color = ReactionBlue,
        border = BorderStroke(1.dp, RearvyColors.Background)
    ) {
        Box(contentAlignment = Alignment.Center) {
            ReactionEmoji(reaction, 18.sp)
        }
    }
}

@Composable
private fun ReactionEmoji(reaction: ChatReaction, size: TextUnit) {
    val glyph = remember(reaction) {
        if (reaction == ChatReaction.HEART && !Paint().hasGlyph(reaction.emoji)) "💗" else reaction.emoji
    }
    val color = when (reaction) {
        ChatReaction.EXCLAMATION -> Color(0xFF68D8FF)
        ChatReaction.CHECK -> Color(0xFFB5E544)
        else -> Color.Unspecified
    }
    Text(
        text = glyph,
        modifier = Modifier.clearAndSetSemantics {},
        color = color,
        fontSize = size,
        fontWeight = FontWeight.Bold,
        lineHeight = size,
        maxLines = 1,
        softWrap = false
    )
}

private class ReactionPickerPosition(private val alignToEnd: Boolean, private val gap: Int) : PopupPositionProvider {
    override fun calculatePosition(
        anchorBounds: IntRect,
        windowSize: IntSize,
        layoutDirection: LayoutDirection,
        popupContentSize: IntSize
    ): IntOffset {
        val alignRight = alignToEnd == (layoutDirection == LayoutDirection.Ltr)
        val left = if (alignRight) anchorBounds.right - popupContentSize.width else anchorBounds.left
        val above = anchorBounds.top - gap - popupContentSize.height
        val below = anchorBounds.bottom + gap
        val maxY = (windowSize.height - popupContentSize.height).coerceAtLeast(0)
        val top = when {
            above >= 0 -> above
            below <= maxY -> below
            else -> 0
        }
        return IntOffset(
            left.coerceIn(0, (windowSize.width - popupContentSize.width).coerceAtLeast(0)),
            top.coerceIn(0, maxY)
        )
    }
}
