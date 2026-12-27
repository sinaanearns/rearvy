package com.rearvy.android.ui.components

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import com.rearvy.android.viewmodel.MariaUiState
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rearvy.android.R
import com.rearvy.android.data.model.DailyAiUsage
import com.rearvy.android.ui.theme.RearvyColors
import kotlin.math.cos
import kotlin.math.sin

private val dawnGradient = listOf(
    RearvyColors.SkyDawnTop, RearvyColors.SkyDawnUpper, RearvyColors.SkyDawnLower, RearvyColors.SkyDawnBottom
)
private val duskGradient = listOf(
    RearvyColors.SkyDuskTop, RearvyColors.SkyDuskUpper, RearvyColors.SkyDuskLower, RearvyColors.SkyDuskBottom
)

@Composable
fun RearvyBrandLogo(
    modifier: Modifier = Modifier,
    showText: Boolean = true,
    iconSize: Dp = 32.dp,
    textColor: Color = RearvyColors.TextPrimary,
    textSize: TextUnit = 19.sp
) {
    Row(
        modifier = modifier,
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Image(
            painter = painterResource(id = R.drawable.rearvy_logo),
            contentDescription = "Rearvy",
            modifier = Modifier
                .size(iconSize)
                .clip(RoundedCornerShape(8.dp)),
            contentScale = ContentScale.Crop
        )
        if (showText) {
            Text(
                text = "Rearvy",
                color = textColor,
                fontSize = textSize,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.2).sp
            )
        }
    }
}

@Composable
fun RearvySurfaceCard(
    modifier: Modifier = Modifier,
    cornerRadius: Dp = RearvyColors.RadiusMd,
    borderColor: Color = RearvyColors.BorderSubtle,
    containerColor: Color = RearvyColors.Card,
    onClick: (() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit
) {
    val shape = RoundedCornerShape(cornerRadius)
    Surface(
        modifier = modifier.then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier),
        shape = shape,
        color = containerColor,
        border = BorderStroke(1.dp, borderColor)
    ) {
        Column(modifier = Modifier.padding(14.dp), content = content)
    }
}

@Composable
fun RearvySkyGlassCard(
    modifier: Modifier = Modifier,
    cornerRadius: Dp = RearvyColors.RadiusMd,
    onClick: (() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit
) {
    val shape = RoundedCornerShape(cornerRadius)
    Box(
        modifier = modifier
            .clip(shape)
            .background(
                brush = Brush.verticalGradient(
                    colors = listOf(RearvyColors.SkyGlassTop, RearvyColors.SkyGlassBottom)
                )
            )
            .border(1.dp, RearvyColors.BorderGlass, shape)
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
    ) {
        Column(modifier = Modifier.padding(16.dp), content = content)
    }
}

@Composable
fun RearvySkyBackground(
    isOffline: Boolean = false,
    modifier: Modifier = Modifier,
    content: @Composable BoxScope.() -> Unit
) {
    val transition = rememberInfiniteTransition(label = "skyDrift")
    val drift by transition.animateFloat(
        initialValue = 0f,
        targetValue = (2f * Math.PI).toFloat(),
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 28_000, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "cloudPhase"
    )

    val gradientColors = if (isOffline) {
        dawnGradient
    } else {
        listOf(
            RearvyColors.SkyNoonTop,
            RearvyColors.SkyNoonUpper,
            RearvyColors.SkyNoonLower,
            RearvyColors.SkyNoonBottom
        )
    }

    Box(
        modifier = modifier.background(Brush.verticalGradient(gradientColors))
    ) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val w = size.width
            val h = size.height
            if (!isOffline) {
                // Match .rearvy-sky radial atmospheric wisps
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(Color.White.copy(alpha = 0.28f), Color.Transparent),
                        center = Offset(w * 0.5f + cos(drift) * w * 0.06f, h * 0.08f),
                        radius = w * 0.68f
                    ),
                    center = Offset(w * 0.5f + cos(drift) * w * 0.06f, h * 0.08f),
                    radius = w * 0.68f
                )
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(Color(0xFFA0DEFF).copy(alpha = 0.28f), Color.Transparent),
                        center = Offset(w * 0.12f + sin(drift) * w * 0.05f, h * 0.24f),
                        radius = w * 0.52f
                    ),
                    center = Offset(w * 0.12f + sin(drift) * w * 0.05f, h * 0.24f),
                    radius = w * 0.52f
                )
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(Color(0xFF9266EC).copy(alpha = 0.28f), Color.Transparent),
                        center = Offset(w * 0.90f - cos(drift) * w * 0.05f, h * 0.78f),
                        radius = w * 0.62f
                    ),
                    center = Offset(w * 0.90f - cos(drift) * w * 0.05f, h * 0.78f),
                    radius = w * 0.62f
                )
            }
        }
        content()
    }
}

// Scale only the artwork, keeping touch targets fixed.
internal fun mariaOrbScale(state: MariaUiState): Float =
    if (state.isListening && state.micAmplitude >= 0.015f) 1.16f else 1f

@Composable
internal fun Modifier.mariaSpeechScale(state: MariaUiState): Modifier {
    val target = mariaOrbScale(state)
    val scale by animateFloatAsState(
        targetValue = target,
        animationSpec = tween(durationMillis = if (target > 1f) 100 else 260),
        label = "Maria orb speech"
    )
    return graphicsLayer {
        scaleX = scale
        scaleY = scale
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun MariaGlobeOrb(
    modifier: Modifier = Modifier,
    size: Dp = 148.dp,
    isListening: Boolean = false,
    isSpeaking: Boolean = false,
    isBusy: Boolean = false,
    isOffline: Boolean = false,
    gradient: List<Color>? = null,
    onLongClick: (() -> Unit)? = null,
    onClick: (() -> Unit)? = null
) {
    val transition = rememberInfiniteTransition(label = "mariaOrb")
    val duration = when {
        isListening || isBusy -> 2200
        isSpeaking -> 3000
        else -> 7000
    }
    val phase by transition.animateFloat(
        initialValue = 0f,
        targetValue = (2f * Math.PI).toFloat(),
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = duration, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "orbPhase"
    )
    val ripple by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1600, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "orbRipple"
    )

    val interactionModifier = when {
        onLongClick != null || onClick != null -> Modifier.combinedClickable(
            onClick = { onClick?.invoke() },
            onLongClick = onLongClick
        )
        else -> Modifier
    }
    Box(
        modifier = modifier
            .size(size + if (size < 40.dp) 0.dp else 32.dp)
            .then(interactionModifier),
        contentAlignment = Alignment.Center
    ) {
        if (!isOffline && size >= 40.dp && (isListening || isSpeaking || isBusy)) {
            Canvas(modifier = Modifier.fillMaxSize()) {
                val baseRadius = size.toPx() / 2f
                val maxExpand = 16.dp.toPx()
                drawCircle(
                    color = RearvyColors.MariaVoiceBar.copy(alpha = (1f - ripple) * 0.48f),
                    radius = baseRadius + ripple * maxExpand,
                    style = Stroke(width = 2.dp.toPx())
                )
                val secondPhase = (ripple + 0.5f) % 1f
                drawCircle(
                    color = RearvyColors.SkyDawnTop.copy(alpha = (1f - secondPhase) * 0.35f),
                    radius = baseRadius + secondPhase * maxExpand,
                    style = Stroke(width = 1.5.dp.toPx())
                )
            }
        }

        val orbColors = gradient ?: if (isOffline) dawnGradient else duskGradient

        val scaleBreath = if (isOffline || size < 40.dp) 1f else 1f + sin(phase) * 0.028f
        Canvas(
            modifier = Modifier
                .size(size * scaleBreath)
                .clip(CircleShape)
                .border(
                    width = 1.dp,
                    color = if (isOffline) Color.White.copy(alpha = 0.14f) else Color.White.copy(alpha = 0.36f),
                    shape = CircleShape
                )
        ) {
            val r = this.size.minDimension / 2f
            drawCircle(
                brush = Brush.verticalGradient(orbColors),
                radius = r
            )
            val cx = center.x + cos(phase) * r * 0.25f
            val cy = center.y * 0.72f + sin(phase) * r * 0.14f
            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(
                        Color.White.copy(alpha = if (isOffline) 0.08f else 0.42f),
                        Color.Transparent
                    ),
                    center = Offset(cx, cy),
                    radius = r * 0.75f
                ),
                center = Offset(cx, cy),
                radius = r * 0.75f
            )
        }
    }
}

@Composable
fun MariaSpeakingWaveform(
    level: Float,
    modifier: Modifier = Modifier
) {
    val amplitude by animateFloatAsState(
        targetValue = level.coerceIn(0f, 1f),
        animationSpec = tween(durationMillis = if (level > 0f) 65 else 115),
        label = "microphone amplitude"
    )
    Row(
        modifier = modifier.height(16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(2.dp)
    ) {
        listOf(0.48f, 0.78f, 1f, 0.78f, 0.48f).forEach { scale ->
            Box(
                modifier = Modifier
                    .width(3.dp)
                    .height(2.dp + 14.dp * amplitude * scale)
                    .clip(CircleShape)
                    .background(RearvyColors.MariaVoiceBar)
            )
        }
    }
}

@Composable
fun WorkerPulseAvatar(
    name: String,
    isWorking: Boolean,
    modifier: Modifier = Modifier,
    size: Dp = 34.dp
) {
    val transition = rememberInfiniteTransition(label = "workerPulse")
    val ping by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1500, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "rvRing"
    )
    val initials = name.trim()
        .split(" ")
        .filter { it.isNotEmpty() }
        .take(2)
        .joinToString("") { it.first().uppercase() }
        .ifEmpty { "E" }

    Box(modifier = modifier.size(size + 6.dp), contentAlignment = Alignment.Center) {
        if (isWorking) {
            Canvas(modifier = Modifier.fillMaxSize()) {
                val baseRadius = size.toPx() / 2f
                drawCircle(
                    color = RearvyColors.SkyBlue.copy(alpha = (1f - ping) * 0.7f),
                    radius = baseRadius + ping * 5.dp.toPx(),
                    style = Stroke(width = 1.5.dp.toPx())
                )
            }
        }
        Box(
            modifier = Modifier
                .size(size)
                .clip(CircleShape)
                .background(RearvyColors.SidebarAccent)
                .border(
                    1.dp,
                    if (isWorking) RearvyColors.SkyBlue.copy(alpha = 0.7f) else RearvyColors.BorderSubtle,
                    CircleShape
                ),
            contentAlignment = Alignment.Center
        ) {
            Text(
                text = initials,
                color = if (isWorking) RearvyColors.SkyBlue else RearvyColors.TextPrimary,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold
            )
        }
    }
}

@Composable
fun DailyAiUsageRing(
    usage: DailyAiUsage?,
    modifier: Modifier = Modifier,
    size: Dp = 24.dp,
    onClick: (() -> Unit)? = null
) {
    val percent = usage?.remainingFraction
    val ringColor = when {
        percent == null -> RearvyColors.TextMuted.copy(alpha = 0.45f)
        percent <= 0.15f -> RearvyColors.RedCritical
        percent <= 0.35f -> RearvyColors.AmberWarning
        else -> RearvyColors.EmeraldHealthy
    }

    Box(
        modifier = modifier
            .size(size)
            .clip(CircleShape)
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier),
        contentAlignment = Alignment.Center
    ) {
        UsageProgressArc(
            progress = percent ?: 0f,
            color = ringColor,
            modifier = Modifier.fillMaxSize(),
            strokeWidth = 2.2.dp
        )
        val label = percent?.let { "${(it * 100).toInt()}" } ?: "Ã‚Â·"
        Text(
            text = label,
            color = RearvyColors.TextPrimary,
            fontSize = 8.sp,
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.Bold
        )
    }
}

@Composable
internal fun UsageProgressArc(
    progress: Float,
    color: Color,
    modifier: Modifier = Modifier,
    strokeWidth: Dp = 2.dp
) {
    Canvas(modifier.padding(2.dp)) {
        val stroke = Stroke(width = strokeWidth.toPx(), cap = StrokeCap.Round)
        drawArc(Color.White.copy(alpha = 0.16f), 0f, 360f, useCenter = false, style = stroke)
        if (progress > 0f) {
            drawArc(color, -90f, 360f * progress, useCenter = false, style = stroke)
        }
    }
}
