package com.rearvy.android.service

import kotlin.math.sqrt

/** Nearest-example cosine classifier, restricted to read-only phone facts. */
internal enum class LocalIntent(vararg val examples: String) {
    BATTERY("battery", "battery level", "how much charge is left", "how much battery do i have", "battery percentage", "remaining battery"),
    TIME("what time is it", "current time", "time now", "tell me the time", "local time"),
    DATE("what is the date today", "what day is it", "today's date", "current date", "what day is today"),
    STORAGE("how much storage is left", "free disk space", "available storage", "how much space do i have left"),
    CHARGING("is my phone charging", "am i plugged in", "charging status");

    companion object {
        private val tokens = Regex("[a-z0-9']+")
        private val stop = setOf("the", "is", "it", "my", "phone", "do", "me", "i", "a", "on", "please", "can", "you")
        private fun features(text: String) = tokens.findAll(text.lowercase()).map { it.value }.filterNot { it in stop }.toSet()
        private val samples by lazy { entries.flatMap { intent -> intent.examples.map { intent to features(it) } } }

        fun predict(text: String): LocalIntent? {
            if (text.length !in 3..90) return null
            val words = features(text)
            if (words.isEmpty()) return null
            if (words.none { it in anchors }) return null
            val matches = samples.map { (intent, example) ->
                intent to words.count { it in example } / sqrt((words.size * example.size).toDouble())
            }
            val best = matches.maxBy { it.second }
            if (best.second < .84 || matches.any { it.first != best.first && it.second > best.second - .12 }) return null
            return best.first
        }
        private val anchors = setOf("time", "date", "day", "today's", "battery", "charge", "charging",
            "storage", "space", "plugged")
    }
}
