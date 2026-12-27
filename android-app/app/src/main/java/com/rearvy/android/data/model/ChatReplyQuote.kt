package com.rearvy.android.data.model

private const val MAX_QUOTE_LENGTH = 240
private val quoteWhitespace = Regex("\\s+")

enum class ChatReplyAuthor(val label: String) {
    MARIA("Maria"), YOU("You")
}

data class ChatReplyQuote(val author: ChatReplyAuthor, val excerpt: String) {
    // Keep the quote readable in clients that display the existing message text as Markdown.
    internal fun withReply(text: String): String {
        val heading = "> Replying to ${author.label}: $excerpt"
        return if (text.isEmpty()) heading else "$heading\n\n$text"
    }

    internal companion object {
        private val heading = Regex("""\A> Replying to (Maria|You): ([^\r\n]{1,$MAX_QUOTE_LENGTH})(?:\r?\n\r?\n|\z)""")

        fun split(text: String): Pair<ChatReplyQuote?, String> {
            val match = heading.find(text) ?: return null to text
            val author = ChatReplyAuthor.entries.first { it.label == match.groupValues[1] }
            return ChatReplyQuote(author, match.groupValues[2]) to text.substring(match.range.last + 1)
        }
    }
}

internal fun ChatMessageUi.toReplyQuote(): ChatReplyQuote? {
    if (isStreaming) return null
    val author = when (role) {
        "assistant" -> ChatReplyAuthor.MARIA
        "user" -> ChatReplyAuthor.YOU
        else -> return null
    }
    val preview = text.replace(quoteWhitespace, " ").trim()
        .ifEmpty { if (gifDataUrl != null || giphyGifId != null || reactionGif != null) "GIF" else return null }
    val excerpt = if (preview.length <= MAX_QUOTE_LENGTH) preview else {
        preview.take(MAX_QUOTE_LENGTH - 1).dropLastWhile { it.isHighSurrogate() }.trimEnd() + "…"
    }
    return ChatReplyQuote(author, excerpt)
}
