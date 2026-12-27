package com.rearvy.android.service

internal enum class ScreenOp { WATCH, WAIT, CLICK, OPEN }
internal data class ScreenStep(val op: ScreenOp, val app: String, val label: String = "")

internal sealed interface ScreenRequest {
    data object Stop : ScreenRequest
    data object Status : ScreenRequest
    data object Setup : ScreenRequest
    data object Help : ScreenRequest
    data class Run(val steps: List<ScreenStep>) : ScreenRequest
}

private val appName = Regex("""[\p{L}\p{N}][\p{L}\p{N} ._+-]{0,63}""")
// Explicit screen commands can target app-specific controls. Keep consequential
// actions and credential controls outside this navigation path.
internal fun isNavigationTarget(label: String): Boolean {
    val normalized = label.lowercase().trim()
    return normalized.isNotEmpty() && normalized.length <= 80 &&
        !Regex("""\b(pay|buy|purchase|checkout|send|call|delete|erase|install|uninstall|allow|permission|password|pin|approve|confirm|transfer|subscribe|publish|submit|sign in|log in)\b""")
            .containsMatchIn(normalized)
}

internal fun parseScreenRequest(text: String): ScreenRequest? {
    when (text) {
        "stop screen task", "stop watching screen" -> return ScreenRequest.Stop
        "screen task status" -> return ScreenRequest.Status
        "set up screen tasks" -> return ScreenRequest.Setup
        "screen task" -> return ScreenRequest.Help
    }
    if (!text.startsWith("screen task ") && !text.startsWith("screen task, ")) return null
    val parts = text.removePrefix("screen task").trimStart(',', ' ').split(Regex(",? then "))
    if (parts.size !in 1..6) return ScreenRequest.Help
    val steps = parts.map { part ->
        val step = when {
            part.startsWith("watch ") && parts.size == 1 -> ScreenStep(ScreenOp.WATCH, part.drop(6))
            part.startsWith("open ") -> ScreenStep(ScreenOp.OPEN, part.drop(5))
            else -> {
                val match = Regex("""(wait for|click|tap) (.{1,80}) in (.+)""").matchEntire(part) ?: return ScreenRequest.Help
                val (verb, label, app) = match.destructured
                val op = if (verb == "wait for") ScreenOp.WAIT else ScreenOp.CLICK
                if (op == ScreenOp.CLICK && !isNavigationTarget(label)) return ScreenRequest.Help
                ScreenStep(op, app, label)
            }
        }
        if (!appName.matches(step.app) || " and " in step.app) return ScreenRequest.Help
        step
    }
    return ScreenRequest.Run(steps)
}
