package com.rearvy.android.ui.screens

import android.animation.ValueAnimator
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.StartOffset
import androidx.compose.animation.core.StartOffsetType
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.rearvy.android.data.model.ChatMessageUi
import com.rearvy.android.data.model.mariaTextBubbles
import com.rearvy.android.ui.theme.RearvyColors
import kotlinx.coroutines.delay

@Composable
internal fun rememberMariaTranscript(
    messages: List<ChatMessageUi>,
    onPresented: (String) -> Unit,
    showFirstImmediately: Boolean = false
): List<ChatMessageUi> {
    val latest = messages.lastOrNull() ?: return emptyList()
    val earlier = messages.dropLast(1)
    val history = remember(earlier) { earlier.flatMap(ChatMessageUi::mariaTextBubbles) }
    val bubbles = remember(latest) { latest.mariaTextBubbles() }
    if (!latest.paceMariaReply || latest.tools.isNotEmpty()) return history + bubbles

    val typing = latest.copy(id = "${latest.id}:typing", text = "", isStreaming = true)
    if (latest.isStreaming) return history + typing
    if (latest.text.isBlank()) return history
    val finishPresentation by rememberUpdatedState(onPresented)
    if (!ValueAnimator.areAnimatorsEnabled()) {
        LaunchedEffect(latest.id) { finishPresentation(latest.id) }
        return history + bubbles
    }
    val initialCount = if (showFirstImmediately && bubbles.isNotEmpty()) 1 else 0
    val visibleCount by key(latest.id) {
        produceState(initialCount, bubbles, initialCount) {
            for (index in initialCount until bubbles.size) {
                val bubble = bubbles[index]
                delay((280L + bubble.text.length * 12L).coerceAtMost(950L))
                value = index + 1
            }
            finishPresentation(latest.id)
        }
    }
    return history + bubbles.take(visibleCount) + listOfNotNull(
        typing.takeIf { !showFirstImmediately && visibleCount < bubbles.size }
    )
}

@Composable
internal fun MariaTypingIndicator() {
    val transition = if (ValueAnimator.areAnimatorsEnabled()) rememberInfiniteTransition(label = "Maria typing") else null
    Row(
        modifier = Modifier.height(20.dp).semantics { contentDescription = "Maria is typing" },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp)
    ) {
        repeat(3) { index ->
            val alpha = transition?.animateFloat(
                initialValue = 0.35f,
                targetValue = 1f,
                animationSpec = infiniteRepeatable(
                    animation = tween(380),
                    repeatMode = RepeatMode.Reverse,
                    initialStartOffset = StartOffset(index * 130, StartOffsetType.FastForward)
                ),
                label = "Typing dot"
            )
            Box(
                Modifier.size(6.dp)
                    .graphicsLayer { this.alpha = alpha?.value ?: 1f }
                    .background(RearvyColors.TextSecondary, CircleShape)
            )
        }
    }
}
