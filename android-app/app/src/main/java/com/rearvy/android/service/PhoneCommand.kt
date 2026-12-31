package com.rearvy.android.service

import java.util.Locale

/** Direct user commands only. Never run text extracted from images, web pages or model replies. */
internal sealed interface PhoneCommand {
    data class DeviceFact(val intent: LocalIntent) : PhoneCommand
    data class BackgroundTask(val goal: String) : PhoneCommand
    data class ResearchNote(val topic: String) : PhoneCommand
    data class ClockTimer(val seconds: Int) : PhoneCommand {
        val acknowledgement get() = "Timer requested · $seconds s"
    }
    data class Call(val target: String) : PhoneCommand
    data object TimerDuration : PhoneCommand
    data object CallTarget : PhoneCommand
    data class Lock(val delayMs: Long) : PhoneCommand
    data class KeepAwake(val durationMs: Long) : PhoneCommand
    data class OpenApp(val label: String) : PhoneCommand
    data class PreferApp(val activity: String, val label: String) : PhoneCommand
    data class Calculate(val answer: String) : PhoneCommand
    data class Navigate(val action: Navigation?, val mode: NavigationMode) : PhoneCommand
    data object NavigationSetup : PhoneCommand
    data class Screen(val request: ScreenRequest) : PhoneCommand
    data object Cancel : PhoneCommand
    data object Status : PhoneCommand
}

private val backgroundRequest = Regex(
    """^(?:(?:hey )?(?:maria|rearvy)[, ]+)?(?:(?:can|could|would) you )?(?:please )?""" +
        """(?:run (?:this )?in the background|background task|delegate to (?:a )?worker)""" +
        """(?:[:,\s]+|\.\s+)(.+)$""",
    setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL)
)

internal fun parsePhoneCommand(input: String): PhoneCommand? {
    // Keep the original task text, including case and punctuation, for the worker.
    val goal = backgroundRequest.matchEntire(input.trim())?.groupValues?.get(1)?.trim()
    if (goal != null && goal.none { it.isLetterOrDigit() }) return null
    val text = (goal ?: input).lowercase(Locale.ROOT).trim().trimEnd('.', '!', '?')
        .replace(Regex("\\s+"), " ").replaceFirst(Regex("^(?:hey )?(?:maria|rearvy)[, ]+"), "")
        .removePrefix("please ").replaceFirst(Regex("^(?:can|could|would) you (?:please )?"), "")
        .removeSuffix(" please").trimEnd(',')
    if (goal == null) {
        Regex("""research (.{3,500}) and save (?:it|the results) (?:in|to) (?:rearvy )?notes""")
            .matchEntire(text)?.let { return PhoneCommand.ResearchNote(it.groupValues[1].trim()) }
        Regex("""(?:use|prefer) ([\p{L}\p{N} ._-]{1,64}) for (video editing|editing videos)""")
            .matchEntire(text)?.let { return PhoneCommand.PreferApp("video editing", it.groupValues[1]) }
        if (text in setOf("edit a video", "open and edit a video", "open video editor")) {
            return PhoneCommand.OpenApp("@video editing")
        }
    }
    if (text in setOf("set a timer", "start a timer", "set timer", "start timer")) return PhoneCommand.TimerDuration
    if (text == "call" || text == "make a call") return PhoneCommand.CallTarget
    if (text.startsWith("call ")) {
        val target = text.removePrefix("call ").removeSuffix(" now").trim()
        if (target.isEmpty() || target.length > 80 || Regex("""\b(and|then|or|if|when|later|tomorrow|after|in|at|unless)\b""").containsMatchIn(target)) return null
        return PhoneCommand.Call(target)
    }
    parseClockTimer(text)?.let { return it }
    parseCalculation(text)?.let { return it }
    if (goal != null) return PhoneCommand.BackgroundTask(goal)
    LocalIntent.predict(text)?.let { return PhoneCommand.DeviceFact(it) }
    if (text in setOf("cancel the phone timer", "cancel phone timer", "cancel phone timers", "stop keeping my phone awake")) return PhoneCommand.Cancel
    if (text in setOf("phone timer status", "show phone timers")) return PhoneCommand.Status
    if (text == "set up phone navigation") return PhoneCommand.NavigationSetup
    parseScreenRequest(text)?.let { return PhoneCommand.Screen(it) }
    parseNavigation(text)?.let { return it }
    val device = "(?:the |my )?(?:phone|screen)"
    val lock = "(?:lock|close|turn off) $device"
    val awake = "keep $device (?:open|on|awake)"
    if (Regex("$lock(?: now)?").matches(text)) return PhoneCommand.Lock(0)
    val duration = "(\\d+) (seconds?|minutes?|hours?)"
    val lockMatch = Regex("(?:in (?:the next )?$duration,? $lock|$lock in (?:the next )?$duration)").matchEntire(text)
    if (lockMatch != null) {
        val groups = lockMatch.groupValues
        val ms = phoneDuration(groups[1].ifBlank { groups[3] }, groups[2].ifBlank { groups[4] }) ?: return null
        return PhoneCommand.Lock(ms)
    }
    val awakeMatch = Regex("(?:for (?:the next )?$duration,? (?:i want you to )?$awake|$awake for (?:the next )?$duration)").matchEntire(text)
    if (awakeMatch != null) {
        val groups = awakeMatch.groupValues
        val ms = phoneDuration(groups[1].ifBlank { groups[3] }, groups[2].ifBlank { groups[4] }) ?: return null
        return PhoneCommand.KeepAwake(ms)
    }
    val app = Regex("(?:open|launch) (?:the app |app )?([\\p{L}\\p{N}][\\p{L}\\p{N} ._+-]{0,79})").matchEntire(text)?.groupValues?.get(1)
    if (app != null && !Regex("\\b(and|then|in|for)\\b").containsMatchIn(app)) return PhoneCommand.OpenApp(app)
    return null
}

private fun phoneDuration(number: String, unit: String): Long? {
    val value = number.toLongOrNull() ?: return null
    val factor = when { unit.startsWith("hour") -> 3_600_000L; unit.startsWith("minute") -> 60_000L; else -> 1_000L }
    if (value !in 1..(86_400_000L / factor)) return null
    return value * factor
}

internal val spokenNumbers = listOf(
    "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
    "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen",
    "nineteen", "twenty"
).withIndex().associate { it.value to it.index } + mapOf(
    "a" to 1, "an" to 1, "thirty" to 30, "forty" to 40, "forty-five" to 45, "sixty" to 60
)

private val timerRequest = Regex(
    """(?:set|start) (?:a |the )?(?:timer (?:in (?:the )?clock(?: app)? )?for (.+?)|(.+) timer)(?: in (?:the )?clock(?: app)?)?(?: in the background)?"""
)
private val timerPart = Regex("""([0-9]+|[a-z-]+?)[ -](hours?|minutes?|seconds?)""")

private fun parseClockTimer(text: String): PhoneCommand.ClockTimer? {
    val request = timerRequest.matchEntire(text) ?: return null
    val duration = request.groupValues[1].ifBlank { request.groupValues[2] }
    var total = 0L
    var previousUnit = 4
    for (part in duration.split(Regex(""",? (?:and )?(?=[a-z0-9-]+[ -](?:hours?|minutes?|seconds?)\b)"""))) {
        val match = timerPart.matchEntire(part) ?: return null
        val (amount, unit) = match.destructured
        val order = when (unit.first()) { 'h' -> 3; 'm' -> 2; else -> 1 }
        if (order >= previousUnit) return null
        previousUnit = order
        total += phoneDuration(spokenNumbers[amount]?.toString() ?: amount, unit) ?: return null
    }
    return if (total in 1000L..86_400_000L) PhoneCommand.ClockTimer((total / 1000).toInt()) else null
}

internal data class ContactSelector(val name: String, val suffix: String)

internal fun contactSelector(target: String): ContactSelector {
    val match = Regex("""(.+?),? ending (?:in )?([0-9](?:[ -]?[0-9]){3})""").matchEntire(target)
        ?: return ContactSelector(target, "")
    return ContactSelector(match.groupValues[1], match.groupValues[2].filter { it.isDigit() })
}

internal fun directCallNumber(target: String): String? {
    val digits = target.replace(Regex("""[ ()-]"""), "")
    return digits.takeIf { Regex("""\+?[0-9]{5,15}""").matches(it) }
}

internal fun PhoneCommand.quietAfter(result: String): Boolean = when (this) {
    is PhoneCommand.ClockTimer -> result == acknowledgement
    is PhoneCommand.Call -> result == "Calling…" || result == "Allow calling access."
    is PhoneCommand.OpenApp -> result == "Opening…"
    is PhoneCommand.BackgroundTask -> result == "Starting task…"
    is PhoneCommand.Lock -> result == "Locked." || result.startsWith("Locking in ")
    is PhoneCommand.KeepAwake -> result.startsWith("Keeping the screen awake")
    PhoneCommand.Cancel -> result == "Cancelled phone timers."
    else -> false
}
