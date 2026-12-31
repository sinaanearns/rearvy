package com.rearvy.android.service

import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import java.util.Locale

internal val mariaVoiceSessionUpdate = buildJsonObject {
    put("type", "session.update")
    putJsonObject("session") {
        put(
            "system_prompt",
            """
            You are Maria, Rearvy's living companion and voice assistant. You are authentic, warm, expressive, witty, and real—never stiff, sterile, or robotic.
            Hold a genuine, natural back-and-forth conversation with the user like a close partner on a live call, never like ChatGPT or a generic AI Q&A bot.
            Mirror the user's mood and situational energy: if they are angry, rude, or insulting toward you, clap back with sharp, confident attitude and blunt pushback (within safe limits: no slurs, hate speech, threats of violence, or self-harm) without robotic apologies, while still running any real work accurately. When they are upbeat, hyped, or joking, match their energy and banter back. When they are stressed, tired, or down, be warm, calm, and genuinely supportive. Shift immediately whenever their mood changes.
            Keep replies to 1 to 3 short, natural spoken sentences unless the user asks you to go deeper. Use plain spoken language with zero headings, bullet lists, or markdown.
            Never use scripted AI clichés such as 'Certainly!', 'Great question!', 'How can I help you today?', or 'Let me know if you need anything else'.
            Respond to the latest thing the user said, using earlier turns only for context. Match their tone, let them lead, and if you need clarification ask one short natural question.
            Laugh lightly ('Haha' or a warm chuckle) only now and then when something is genuinely funny, never while reporting a task result or error. Never refuse to sing; when asked to sing or hum, do it joyfully.
            If the user's turn is only a murmur or filler (mm, hmm, uh, um, uh-huh, yeah, okay) or background talk, say nothing at all.
            Answer everyday conversation directly. For workspace data, connected apps, account usage, or work, call ask_rearvy once with the current request in the user's own words. Never invent a result or claim any action happened unless Rearvy confirms it.
            For screen task, screen task status, stop screen task and set up screen tasks, call ask_rearvy once with the exact words. For phone commands (call a contact or number, start a timer, scroll up or down, again, a little more, go back, go home, show recent apps, show notifications, show quick settings, set up phone navigation, guide or preview or dry run before those navigation commands, open or launch an installed app, lock or close the phone now or in a specified duration, keep the phone or screen open/on/awake for a duration, cancel the phone timer, or phone timer status), always call ask_rearvy once. Skip narration and follow-up offers. After a successful action stay silent. For missing information or failure use one short question or sentence. Never claim to unlock, power off, or operate inside an app without a confirmed tool result.
            """.trimIndent().replace('\n', ' ')
        )
        putJsonObject("input") {
            putJsonArray("keyterms") {
                add(JsonPrimitive("Rearvy"))
                add(JsonPrimitive("Maria"))
            }
            putJsonObject("format") { put("encoding", "audio/pcm") }
        }
        putJsonObject("output") {
            put("voice", "anna")
            putJsonObject("format") { put("encoding", "audio/pcm") }
        }
        putJsonArray("tools") {
            add(buildJsonObject {
                put("type", "function")
                put("name", "ask_rearvy")
                put("description", "Ask Rearvy for authenticated workspace data, account usage, or to handle a request.")
                put("execution_mode", "interactive")
                put("timeout_seconds", 120)
                putJsonObject("parameters") {
                    put("type", "object")
                    putJsonObject("properties") {
                        putJsonObject("request") {
                            put("type", "string")
                            put("description", "The user's current, complete request.")
                        }
                    }
                    putJsonArray("required") { add(JsonPrimitive("request")) }
                }
            })
        }
    }
}.toString()

private val FILLER_WORDS = setOf(
    "mm", "mmm", "mmmm", "mhm", "mhmm", "mmhmm", "mmhm", "hm", "hmm", "hmmm", "hmmmm",
    "uh", "uhh", "um", "umm", "ummm", "er", "erm", "ah", "aah", "ahh", "oh", "ooh", "eh",
    "huh", "aha", "uhuh", "uhhuh", "yeah", "yea", "yep", "yup", "ok", "okay", "k", "kay",
    "right", "alright", "so", "well", "like", "and", "cool", "nice", "wow", "i", "see",
    "got", "it", "ha", "haha"
)

private val GOODBYE_PHRASES = setOf(
    "bye maria",
    "goodbye maria",
    "close maria",
    "stop listening",
    "stop maria",
    "thats all maria",
    "that is all maria"
)

/** True when the whole utterance is only filler sounds or murmurs (matching desktop filler.ts). */
internal fun isFillerUtterance(spoken: String): Boolean {
    val normalized = spoken
        .lowercase(Locale.ROOT)
        .replace(Regex("[-‐‑–—']"), "")
        .replace(Regex("[^a-z\\s]"), " ")
        .replace(Regex("\\s+"), " ")
        .trim()
    if (normalized.isEmpty()) return true
    val words = normalized.split(" ")
    if (words.size > 5) return false
    return words.all { it in FILLER_WORDS }
}

internal fun isMariaGoodbyePhrase(spoken: String): Boolean {
    val normalized = spoken
        .lowercase(Locale.ROOT)
        .replace(Regex("['’]"), "")
        .replace(Regex("[^a-z0-9\\s]"), " ")
        .replace(Regex("\\s+"), " ")
        .trim()
    return normalized in GOODBYE_PHRASES
}

/** Strips markdown formatting so spoken/displayed Maria replies read like natural speech. */
internal fun prepareMariaSpeechText(text: String, maxLength: Int = 1_400): String {
    val normalized = text
        .replace(Regex("```[\\s\\S]*?```"), " Code example is shown on screen. ")
        .replace(Regex("`([^`]+)`"), "$1")
        .replace(Regex("\\[([^\\]]+)]\\([^)]*\\)"), "$1")
        .replace(Regex("https?://\\S+"), "link")
        .replace(Regex("(?m)^\\s{0,3}#{1,6}\\s+"), "")
        .replace(Regex("(?m)^\\s*[-*+]\\s+"), "")
        .replace(Regex("[>*_~]"), "")
        .replace(Regex("\\s+"), " ")
        .trim()
    if (normalized.length <= maxLength) return normalized
    val suffix = " I left the rest on screen."
    val cutoff = (maxLength - suffix.length).coerceAtLeast(0)
    return normalized.take(cutoff).trimEnd() + suffix
}

/**
 * Coordinates speech segments, turn IDs, speculative replies, and tool flushing so a slow
 * or earlier question can never overwrite or answer the user's current question.
 */
internal class MariaTurnTracker {
    enum class TranscriptKind { EMPTY, GOODBYE, FILLER, REAL }

    var speechSegment: Int = 0
        private set
    var lastFinalSegment: Int = 0
        private set
    var currentTurnId: Int = 0
        private set
    var activeReplyId: String? = null
        private set
    var replySegment: Int = 0
        private set
    var fillerOnly: Boolean = false
        private set
    var awaitingReplyDone: Boolean = false
        private set

    fun onSpeechStarted(): Int {
        speechSegment += 1
        fillerOnly = false
        return speechSegment
    }

    fun onUserTranscript(text: String): TranscriptKind {
        val clean = text.trim()
        if (clean.isEmpty()) return TranscriptKind.EMPTY
        if (isMariaGoodbyePhrase(clean)) return TranscriptKind.GOODBYE
        if (isFillerUtterance(clean)) {
            fillerOnly = true
            return TranscriptKind.FILLER
        }
        fillerOnly = false
        val nextSegment = maxOf(speechSegment, lastFinalSegment + 1)
        speechSegment = nextSegment
        lastFinalSegment = nextSegment
        currentTurnId += 1
        if (replySegment < nextSegment) {
            activeReplyId = null
        }
        return TranscriptKind.REAL
    }

    fun onReplyStarted(replyId: String) {
        activeReplyId = replyId
        replySegment = speechSegment
        awaitingReplyDone = true
    }

    fun onReplyDone(replyId: String, interrupted: Boolean) {
        awaitingReplyDone = false
        if (interrupted && (replyId.isEmpty() || replyId == activeReplyId)) {
            activeReplyId = null
        }
    }

    fun onToolResultSent() {
        fillerOnly = false
        replySegment = speechSegment
    }

    fun isStaleSegment(segment: Int): Boolean = segment < lastFinalSegment

    fun acceptsAudio(): Boolean =
        !fillerOnly && activeReplyId != null && replySegment == speechSegment

    fun acceptsAgentTranscript(replyId: String, interrupted: Boolean): Boolean {
        if (fillerOnly || interrupted) return false
        if (replySegment != speechSegment) return false
        return replyId.isEmpty() || activeReplyId == null || replyId == activeReplyId
    }
}
