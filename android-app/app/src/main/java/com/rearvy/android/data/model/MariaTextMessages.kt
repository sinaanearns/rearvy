package com.rearvy.android.data.model

import com.rearvy.android.R
import java.text.BreakIterator
import java.util.Locale

internal val giphyIdPattern = Regex("[a-zA-Z0-9]{1,64}")

enum class MariaReactionGif(val title: String, val resource: Int) {
    WAVE("Hello", R.drawable.maria_gif_wave),
    LAUGH("Haha", R.drawable.maria_gif_laugh),
    CELEBRATE("Nice!", R.drawable.maria_gif_celebrate)
}

private val greeting = Regex("^(hi|hey|hello)(?: there)?[,!] +(?=\\p{L})", RegexOption.IGNORE_CASE)
private val formattedText = Regex("(?m)^\\s*(?:[-*+] |\\d+[.)] |[#>|])|`|\\*\\*|https?://")

internal fun ChatMessageUi.mariaTextBubbles(): List<ChatMessageUi> {
    if (role != "assistant" || isStreaming || voiceNote || localVideo != null || tools.isNotEmpty() || gifDataUrl != null ||
        giphyGifId != null || text.isBlank() || text.length > 240 || formattedText.containsMatchIn(text)) {
        return listOf(this)
    }

    val paragraphs = text.trim().split(Regex("\\r?\\n\\s*\\r?\\n"))
    val chunks = if (paragraphs.size > 1) {
        paragraphs
    } else {
        val firstGreeting = greeting.find(text.trim())
        val remainder = text.trim().drop(firstGreeting?.value?.length ?: 0)
        val iterator = BreakIterator.getSentenceInstance(Locale.getDefault()).apply { setText(remainder) }
        buildList {
            firstGreeting?.value?.trim()?.trimEnd(',')?.let(::add)
            var start = iterator.first()
            var end = iterator.next()
            while (end != BreakIterator.DONE) {
                add(remainder.substring(start, end).trim())
                start = end
                end = iterator.next()
            }
        }
    }.filter(String::isNotBlank)
    if (chunks.size !in 1..4) return listOf(this)

    val reaction = when {
        "🎉" in text || "🥳" in text -> MariaReactionGif.CELEBRATE
        "😂" in text || "🤣" in text -> MariaReactionGif.LAUGH
        "👋" in text && text.length < 100 -> MariaReactionGif.WAVE
        else -> null
    }
    val bubbles = chunks.mapIndexed { index, chunk ->
        if (index == 0) copy(text = chunk) else copy(
            id = "$id:bubble:$index", savedId = "$savedId:bubble:$index", text = chunk
        )
    }
    return if (reaction == null) bubbles else bubbles + copy(
        id = "$id:reaction-gif", savedId = "$savedId:reaction-gif", text = "", reactionGif = reaction
    )
}
