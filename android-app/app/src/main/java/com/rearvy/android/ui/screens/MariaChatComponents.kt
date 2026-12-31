package com.rearvy.android.ui.screens

import android.content.Context
import android.os.Build
import android.util.Base64
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import coil.decode.GifDecoder
import coil.decode.ImageDecoderDecoder
import coil.request.ImageRequest
import com.rearvy.android.data.model.ChatReplyQuote
import com.rearvy.android.ui.theme.RearvyColors
import com.rearvy.android.util.CHAT_GIF_PREFIX
import com.rearvy.android.util.MAX_CHAT_GIF_BYTES
import com.rearvy.android.util.isChatGif
import com.rearvy.android.viewmodel.AppUiState
import com.rearvy.android.viewmodel.MariaUiState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.nio.ByteBuffer
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

@Composable
internal fun MariaChatStatus(
    appState: AppUiState,
    mariaState: MariaUiState
) {
    val status = when {
        mariaState.isVoiceConnecting -> "Connecting…"
        mariaState.isSpeaking -> "Speaking…"
        mariaState.isListening -> "Listening…"
        mariaState.isThinking && mariaState.isVoiceSessionActive -> "Thinking…"
        mariaState.isVoiceSessionActive -> "Voice assistant active"
        mariaState.isMeetingRecording -> "Recording a meeting"
        mariaState.errorMessage != null -> mariaState.errorMessage
        appState.isOffline -> "Offline"
        else -> null
    }
    if (status.isNullOrBlank()) return
    Text(
        text = status,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 5.dp),
        color = RearvyColors.TextMuted,
        fontSize = 12.sp,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis
    )
}

@Composable
internal fun ChatReplyExcerpt(quote: ChatReplyQuote, modifier: Modifier = Modifier) {
    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(Modifier.width(2.dp).height(30.dp).background(RearvyColors.TextMuted))
        Column(Modifier.weight(1f, fill = false)) {
            Text(
                "Replying to ${quote.author.label}",
                color = RearvyColors.TextPrimary,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold
            )
            Text(
                quote.excerpt,
                color = RearvyColors.TextMuted,
                fontSize = 12.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

internal fun chatLocalDate(instant: Instant?): LocalDate? = instant?.atZone(ZoneId.systemDefault())?.toLocalDate()

@Composable
internal fun ChatDayDivider(instant: Instant) {
    val label = remember(instant) {
        val localTime = instant.atZone(ZoneId.systemDefault())
        val date = when (localTime.toLocalDate()) {
            LocalDate.now() -> "Today"
            LocalDate.now().minusDays(1) -> "Yesterday"
            else -> DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).format(localTime)
        }
        "$date · ${DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT).format(localTime)}"
    }
    Box(Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 2.dp), contentAlignment = Alignment.Center) {
        Text(label, color = RearvyColors.TextMuted, fontSize = 12.sp)
    }
}

internal enum class ChatReaction(val emoji: String, val label: String, val quick: Boolean = false) {
    HEART("🩷", "Love", quick = true),
    THUMBS_UP("👍", "Like", quick = true),
    THUMBS_DOWN("👎", "Dislike", quick = true),
    LAUGH("😂", "Laugh", quick = true),
    EXCLAMATION("‼\uFE0E", "Double exclamation", quick = true),
    CHECK("✔\uFE0E", "Check mark", quick = true),
    WINK("😉", "Wink"),
    WOW("😮", "Surprised"),
    SAD("😢", "Sad"),
    FIRE("🔥", "Fire"),
    ANGRY("😡", "Angry"),
    EYE_ROLL("🙄", "Eye roll"),
    SMIRK("😏", "Smirk");

    companion object {
        fun fromWire(raw: String?): ChatReaction? {
            val trimmed = raw?.trim()?.takeIf { it.isNotEmpty() } ?: return null
            val stripped = trimmed.replace("\uFE0E", "").replace("\uFE0F", "")
            entries.firstOrNull {
                it.name.equals(trimmed, ignoreCase = true) ||
                    it.emoji == trimmed ||
                    it.emoji.replace("\uFE0E", "").replace("\uFE0F", "") == stripped
            }?.let { return it }
            return when (stripped.lowercase()) {
                "❤", "♥", "💗", "💖", "💕", "😍", "🥰", "love" -> HEART
                "like" -> THUMBS_UP
                "dislike" -> THUMBS_DOWN
                "🤣", "😆", "😹", "laugh", "haha" -> LAUGH
                "‼", "❗", "!!" -> EXCLAMATION
                "✔", "✅" -> CHECK
                "wink" -> WINK
                "🤯", "😲", "😳", "wow" -> WOW
                "😭", "😔", "😞", "💔", "sad" -> SAD
                "🎉", "🥳", "🙌", "fire" -> FIRE
                "🤬", "😤", "😠", "💢", "angry", "mad" -> ANGRY
                "😒", "😑", "eyeroll", "eye_roll", "unamused" -> EYE_ROLL
                "smirk" -> SMIRK
                else -> null
            }
        }
    }
}

/** A person's reactions are private to this Android installation. */
internal class ChatReactions(context: Context, baseUrl: String, userId: String) {
    private val preferences = context.getSharedPreferences("rearvy_chat_reactions", Context.MODE_PRIVATE)
    private val prefix = "$baseUrl\n$userId\n"

    operator fun get(messageId: String): ChatReaction? = preferences.getString(prefix + messageId, null)?.let { stored ->
        ChatReaction.fromWire(stored)
    }

    operator fun set(messageId: String, reaction: ChatReaction?) {
        preferences.edit().putString(prefix + messageId, reaction?.name).apply()
    }

    fun getAssistant(messageId: String): ChatReaction? =
        preferences.getString("${prefix}assistant:$messageId", null)?.let { ChatReaction.fromWire(it) }

    fun setAssistant(messageId: String, reaction: ChatReaction?) {
        preferences.edit().putString("${prefix}assistant:$messageId", reaction?.name).apply()
    }
}

@Composable
internal fun AnimatedChatGif(dataUrl: String, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    var failed by remember(dataUrl) { mutableStateOf(false) }
    var loaded by remember(dataUrl) { mutableStateOf(false) }
    val request by produceState<ImageRequest?>(null, context, dataUrl) {
        value = null
        value = withContext(Dispatchers.Default) {
            val payload = dataUrl.removePrefix(CHAT_GIF_PREFIX)
            val maxBase64Length = ((MAX_CHAT_GIF_BYTES + 2) / 3) * 4
            if (payload.length > maxBase64Length) return@withContext null
            val bytes = runCatching { Base64.decode(payload, Base64.NO_WRAP) }.getOrNull() ?: return@withContext null
            if (!isChatGif(bytes)) return@withContext null
            ImageRequest.Builder(context)
                .data(ByteBuffer.wrap(bytes))
                .decoderFactory(if (Build.VERSION.SDK_INT >= 28) ImageDecoderDecoder.Factory() else GifDecoder.Factory())
                .build()
        }
        if (value == null) failed = true
    }
    Box(modifier.clip(RoundedCornerShape(RearvyColors.RadiusMd)), contentAlignment = Alignment.Center) {
        if (failed) {
            Text("GIF unavailable", color = RearvyColors.TextMuted, fontSize = 12.sp)
        } else {
            AsyncImage(
                model = request,
                contentDescription = "Animated GIF".takeIf { loaded },
                modifier = Modifier.fillMaxSize(),
                contentScale = ContentScale.Fit,
                onSuccess = { loaded = true },
                onError = { if (request != null) failed = true }
            )
        }
    }
}
