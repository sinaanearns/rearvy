package com.rearvy.android.service

import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.serialization.Serializable
import kotlin.coroutines.coroutineContext

@Serializable
internal data class PhoneDecision(val action: String, val target: String? = null)

internal data class PhoneTaskApp(val name: String, val packageName: String, val labels: Set<String>)

internal data class PhoneTaskScreen(
    val app: PhoneTaskApp, val controls: Set<String>, val landmarks: Set<String>, val scrollable: Boolean,
) {
    fun describe() = "${app.name}. Available controls: ${controls.joinToString()}. " +
        "Current page headings or selected tabs: ${landmarks.joinToString()}. Scrollable: $scrollable."
}

internal val phoneTaskApps = listOf(
    PhoneTaskApp("Settings", "com.android.settings", setOf(
        "Settings", "Battery", "Battery usage", "Display", "Display size and text", "Storage",
        "Sound & vibration", "Wallpaper & style", "About phone", "Android version"
    )),
    PhoneTaskApp("Clock", "com.google.android.deskclock", setOf("Clock", "Stopwatch", "Timer", "Alarm", "Bedtime")),
)

private val deviceRequest = Regex("""\b(?:phone|settings|clock|stopwatch|battery usage|display settings|calculator|app|capcut|notes|scroll)\b""",
    RegexOption.IGNORE_CASE)
private val actionRequest = Regex("""\b(?:open|launch|switch|go|show|bring|find|check|start|stop|navigate|look|take|put|save|write|install|download|edit|scroll|tap)\b""",
    RegexOption.IGNORE_CASE)
private val adviceRequest = Regex("""^(?:how|why|what|where|when|which|explain)\b""", RegexOption.IGNORE_CASE)

internal fun mayBePhoneTask(text: String) = text.length in 1..1000 &&
    !adviceRequest.containsMatchIn(text.trimStart()) &&
    deviceRequest.containsMatchIn(text) && actionRequest.containsMatchIn(text)

internal fun orderedPhoneApps(goal: String, apps: List<PhoneTaskApp>): List<PhoneTaskApp> {
    if (!Regex("\\bthen\\b", RegexOption.IGNORE_CASE).containsMatchIn(goal)) return emptyList()
    return apps.mapNotNull { app ->
        Regex("\\b${Regex.escape(app.name)}\\b", RegexOption.IGNORE_CASE).find(goal)?.let { it.range.first to app }
    }.sortedBy { it.first }.map { it.second }
}

// A model can select from local actions. It cannot invoke arbitrary Android intents or send input.
internal suspend fun executePhoneTask(
    apps: List<PhoneTaskApp>,
    valid: () -> Boolean,
    decide: suspend (state: String, history: String) -> PhoneDecision,
    open: suspend (PhoneTaskApp) -> Unit,
    observe: suspend (PhoneTaskApp) -> PhoneTaskScreen?,
    click: suspend (PhoneTaskApp, String) -> Boolean,
    scroll: suspend (PhoneTaskApp, String) -> Boolean,
    settle: suspend () -> Unit = { delay(650) },
    orderedApps: List<PhoneTaskApp> = emptyList(),
    goal: String = "",
): String? {
    var app: PhoneTaskApp? = null
    val history = mutableListOf<String>()
    val opened = mutableSetOf<PhoneTaskApp>()
    suspend fun readScreen(app: PhoneTaskApp): PhoneTaskScreen? {
        repeat(4) {
            if (!valid()) return null
            observe(app)?.let { return it }
            settle()
        }
        return null
    }
    repeat(8) {
        coroutineContext.ensureActive()
        if (!valid()) return "Phone task stopped."
        val activeApp = app
        val screen = if (activeApp == null) null else readScreen(activeApp)
            ?: return "Phone task stopped when the foreground app changed."
        val remaining = orderedApps.filterNot { it in opened }
        val state = "Installed apps: ${apps.joinToString { it.name }}. " +
            (if (remaining.isNotEmpty()) "Explicitly requested apps still to visit in order: ${remaining.joinToString { it.name }}. " +
                "Return done at the current app's objective so the phone can continue to the next app. " else "") +
            (screen?.describe() ?: "No task app is open.")
        val decision = decide(state, history.joinToString("\n"))
        coroutineContext.ensureActive()
        if (!valid()) return "Phone task stopped."
        // Recheck after inference. A user may have navigated while the model was deciding.
        if (activeApp != null) {
            val latest = readScreen(activeApp)
            if (latest == null) return "Phone task stopped when the foreground app changed."
            // Android can deliver an older tree while a navigation animation completes.
            // Discard the stale action and plan again against the current screen.
            if (latest != screen) return@repeat
        }
        val requested = activeApp?.labels.orEmpty().filter { label ->
            !label.equals(activeApp?.name, true) &&
                Regex("\\b${Regex.escape(label)}\\b", RegexOption.IGNORE_CASE).containsMatchIn(goal)
        }.maxByOrNull { it.length }
        val predicted = decision.target?.trim().orEmpty()
        // A model sometimes mistakes a visible menu entry for the destination.
        // If the user explicitly named that entry, navigate and verify again.
        val navigateToRequested = decision.action == "done" && requested != null &&
            screen?.landmarks?.contains(requested) != true && screen?.controls?.contains(requested) == true
        val target = if (navigateToRequested) requested.orEmpty() else predicted
        when (if (navigateToRequested) "click" else decision.action) {
            "chat" -> return if (history.isEmpty()) null else "Phone task stopped before completion."
            "blocked" -> return "I couldn’t complete that with the available phone controls."
            "done" -> {
                val confirmed = screen?.landmarks?.firstOrNull {
                    it.equals(target, true) && (requested == null || it == requested)
                }
                    ?: return "I couldn’t verify the result on this screen."
                if (remaining.isNotEmpty()) {
                    history.add("Verified $confirmed in ${activeApp?.name}.")
                    val destination = remaining.first()
                    open(destination)
                    app = destination
                    opened.add(destination)
                    history.add("Opened ${destination.name}.")
                    settle()
                    return@repeat
                }
                return if (history.isNotEmpty()) "Showing $confirmed in ${activeApp?.name}."
                else "I couldn’t verify the phone task."
            }
            "open" -> {
                val destination = apps.singleOrNull { it.name.equals(target, true) }
                    ?: return "That app is unavailable for this task."
                if (destination == app) return "The requested app is already open."
                if (activeApp != null && remaining.isNotEmpty()) {
                    return "I couldn’t verify the current step before switching apps."
                }
                if (remaining.isNotEmpty() && destination != remaining.first()) {
                    return "Phone task stopped because the requested app order couldn’t be verified."
                }
                open(destination)
                app = destination
                opened.add(destination)
                history.add("Opened ${destination.name}.")
            }
            "click" -> {
                if (screen == null || activeApp == null) return "No task app is open."
                val label = screen.controls.singleOrNull { it.equals(target, true) }
                    ?: return "The requested control isn’t visible."
                val entry = "In ${activeApp.name}, tapped $label."
                if (entry in history || !click(activeApp, label)) return "Couldn’t open $label in ${activeApp.name}."
                history.add(entry)
            }
            "scroll" -> {
                if (activeApp == null || screen?.scrollable != true || target !in setOf("up", "down") ||
                    !scroll(activeApp, target)) return "The screen couldn’t scroll in that direction."
                history.add("Scrolled $target in ${activeApp.name}.")
            }
            else -> return "I didn’t receive a supported phone action."
        }
        settle()
    }
    return "Phone task stopped before I could verify completion."
}
