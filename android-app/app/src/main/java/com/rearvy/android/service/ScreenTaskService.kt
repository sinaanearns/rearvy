package com.rearvy.android.service

import android.accessibilityservice.AccessibilityService
import android.app.KeyguardManager
import android.content.Intent
import android.os.PowerManager
import android.os.SystemClock
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import com.rearvy.android.RearvyApplication
import kotlinx.coroutines.*

internal data class ScreenSample(val count: Int, val fingerprint: Int, val matched: Boolean, val state: String? = null)
private val stateHints = listOf("error", "failed", "offline", "loading", "ready", "completed", "done")

internal suspend fun sampleStep(
    context: android.content.Context, step: ScreenStep, pkg: String,
    windows: () -> List<AccessibilityWindowInfo>, valid: () -> Boolean
): ScreenSample? {
    if (step.op != ScreenOp.OPEN) return withContext(Dispatchers.Default) {
        check(valid())
        inspectApp(windows(), pkg, step, valid)
    }
    val intent = context.packageManager.getLaunchIntentForPackage(pkg) ?: error("No launch intent")
    check(valid())
    context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    // Do not replay an open request if Android delays or refuses the transition.
    repeat(20) {
        delay(400)
        check(valid())
        val visible = withContext(Dispatchers.Default) {
            windows().any { it.type == AccessibilityWindowInfo.TYPE_APPLICATION &&
                it.root?.let { root -> root.isVisibleToUser && root.packageName?.toString() == pkg } == true }
        }
        if (visible) return ScreenSample(0, 0, true)
    }
    error("The requested app did not become visible.")
}

// Never return screen text to chat. A partial tree cannot establish a unique click target.
internal fun inspectApp(
    windows: List<AccessibilityWindowInfo>, pkg: String, step: ScreenStep, allowed: () -> Boolean,
    requireSingleForeground: Boolean = false,
): ScreenSample? {
    // Non-focusable anchored tooltips are children of the same app window.
    if (requireSingleForeground && foregroundTaskRoot(windows, pkg) == null) return null
    val roots = windows.filter { it.type == AccessibilityWindowInfo.TYPE_APPLICATION &&
        (it.parent == null || it.isFocused || it.isActive) }
        .mapNotNull { it.root }.filter { it.packageName?.toString() == pkg }
    // During activity transitions Android briefly exposes both windows. Wait for one.
    if (roots.size != 1) return null
    val queue = ArrayDeque<AccessibilityNodeInfo>()
    queue.add(roots.single())
    var count = 0
    var visited = 0
    var fingerprint = 1
    var hint = stateHints.size
    val targets = mutableSetOf<AccessibilityNodeInfo>()
    while (queue.isNotEmpty()) {
        check(++visited <= 600) { "Screen is too complex." }
        val node = queue.removeFirst()
        if (node.packageName?.toString() != pkg || !node.isVisibleToUser || node.isPassword || node.isEditable) continue
        for (value in listOf(node.text, node.contentDescription)) {
            val label = value?.toString()?.trim()?.takeIf { it.length in 1..120 } ?: continue
            count++
            fingerprint = 31 * fingerprint + label.hashCode()
            val index = stateHints.indexOf(label.lowercase())
            if (index >= 0) hint = minOf(hint, index)
            if (label.equals(step.label, true)) targets.add(node)
        }
        check(node.childCount + queue.size + visited <= 600) { "Screen is too complex." }
        for (i in 0 until node.childCount) node.getChild(i)?.let(queue::add)
    }
    if (step.op == ScreenOp.CLICK && targets.isNotEmpty()) {
        // A tab can expose both its content description and a nested text label.
        val button = targets.map { node ->
            check(node.refresh() && node.isVisibleToUser && !node.isPassword && !node.isEditable &&
                listOf(node.text, node.contentDescription).any { it?.toString()?.trim().equals(step.label, true) })
            generateSequence(node) { it.parent }.take(4).firstOrNull { it.isClickable }
                ?: error("Control is not clickable.")
        }.distinct().singleOrNull() ?: error("Multiple controls match.")
        check(button.packageName?.toString() == pkg && button.isEnabled && button.isVisibleToUser &&
            !button.isEditable && !button.isPassword && !button.isCheckable && allowed())
        check(button.performAction(AccessibilityNodeInfo.ACTION_CLICK)) { "Android rejected the click." }
    }
    return ScreenSample(count, fingerprint, targets.isNotEmpty(), stateHints.getOrNull(hint))
}

private fun foregroundTaskRoot(windows: List<AccessibilityWindowInfo>, pkg: String): AccessibilityNodeInfo? =
    windows.singleOrNull { it.type == AccessibilityWindowInfo.TYPE_APPLICATION && it.isActive && it.isFocused }
        ?.root?.takeIf { it.packageName?.toString() == pkg && it.isVisibleToUser }

private fun taskNodes(root: AccessibilityNodeInfo, pkg: String): List<AccessibilityNodeInfo>? {
    val queue = ArrayDeque(listOf(root))
    val result = mutableListOf<AccessibilityNodeInfo>()
    var visited = 0
    while (queue.isNotEmpty()) {
        val node = queue.removeFirst()
        if (++visited > 600) return null
        if (node.packageName?.toString() != pkg || !node.isVisibleToUser || node.isPassword || node.isEditable) continue
        result.add(node)
        if (node.childCount + queue.size + visited > 600) return null
        for (i in 0 until node.childCount) node.getChild(i)?.let(queue::add)
    }
    return result
}

// Only known navigation labels leave the device. Text, account details, and editable fields stay local.
internal fun observePhoneTask(windows: List<AccessibilityWindowInfo>, app: PhoneTaskApp): PhoneTaskScreen? {
    val root = foregroundTaskRoot(windows, app.packageName) ?: return null
    val nodes = taskNodes(root, app.packageName) ?: return null
    val controls = mutableSetOf<String>()
    val headings = mutableSetOf<String>()
    val selected = mutableSetOf<String>()
    for (node in nodes) {
        val labels = listOfNotNull(node.text?.toString(), node.contentDescription?.toString())
            .filter { it in app.labels }
        if (labels.isEmpty()) continue
        val button = generateSequence(node) { it.parent }.take(4).firstOrNull { it.isClickable }
        if (button != null && button.isEnabled && !button.isCheckable) controls.addAll(labels)
        if (node.isSelected || button?.isSelected == true) selected.addAll(labels)
        if (button == null) headings.addAll(labels)
    }
    // An observed link elsewhere on the screen is insufficient completion evidence.
    return PhoneTaskScreen(app, controls, (headings - controls) + selected, nodes.count { it.isScrollable } == 1)
}

internal fun scrollPhoneTask(
    windows: List<AccessibilityWindowInfo>, app: PhoneTaskApp, direction: String, valid: () -> Boolean,
): Boolean {
    val root = foregroundTaskRoot(windows, app.packageName) ?: return false
    val node = taskNodes(root, app.packageName)?.singleOrNull { it.isScrollable } ?: return false
    val action = if (direction == "down") AccessibilityNodeInfo.ACTION_SCROLL_FORWARD else AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
    return valid() && node.refresh() && node.isVisibleToUser && node.isEnabled && node.performAction(action)
}

internal suspend fun runScreenSteps(
    steps: List<ScreenStep>,
    allowed: () -> Boolean,
    sample: suspend (ScreenStep) -> ScreenSample?,
    progress: (String) -> Unit,
    now: () -> Long = SystemClock::elapsedRealtime
): String {
    val deadline = now() + 90_000
    for ((index, step) in steps.withIndex()) {
        var last: Int? = null
        var changes = 0
        while (true) {
            currentCoroutineContext().ensureActive()
            if (!allowed()) return "Screen task stopped."
            if (now() >= deadline) return if (step.op == ScreenOp.WATCH && last != null)
                "Watch ended after $changes changes." else "Screen task timed out at step ${index + 1}."
            val result = sample(step)
            if (step.op != ScreenOp.WATCH && result?.matched == true) break
            if (result == null) progress("Waiting for ${step.app} to be visible.")
            else {
                if (last != null && last != result.fingerprint) changes++
                last = result.fingerprint
                val hint = result.state?.let { " Detected “$it”." }.orEmpty()
                progress("Watching ${step.app}. ${result.count} labels, $changes changes. Step ${index + 1} of ${steps.size}.$hint")
            }
            delay(1200)
        }
        if (index < steps.lastIndex) delay(550)
    }
    return "Screen task completed ${steps.size} steps."
}

class ScreenTaskService : AccessibilityService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val container get() = (application as RearvyApplication).container
    private var job: Job? = null
    private var owner: String? = null
    private var status = "No screen task."
    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit
    override fun onServiceConnected() { connected = this }
    override fun onInterrupt() { stop() }
    override fun onUnbind(intent: Intent?): Boolean {
        stop()
        if (connected === this) connected = null
        return super.onUnbind(intent)
    }
    override fun onDestroy() {
        scope.cancel()
        if (connected === this) connected = null
        super.onDestroy()
    }

    private fun stop() {
        job?.cancel()
        job = null
        status = "Screen task stopped."
    }

    private fun allowed(uid: String) = connected === this && container.authManager.currentUser.value?.uid == uid &&
        !getSystemService(KeyguardManager::class.java).isKeyguardLocked &&
        getSystemService(PowerManager::class.java).isInteractive

    private suspend fun start(uid: String, steps: List<ScreenStep>): String {
        if (job?.isActive == true) return "Stop the current screen task first."
        val controls = PhoneControls(this)
        val packages = steps.map { it.app }.distinct().associateWith { app ->
            controls.findApps(app).singleOrNull()?.activityInfo?.packageName
                ?: return "Use an exact, unique launcher name for $app."
        }
        if (!allowed(uid) || job?.isActive == true) return "Unlock this phone and check your active screen task."
        owner = uid
        status = "Screen task started. Say stop screen task to cancel."
        job = scope.launch {
            val deadline = SystemClock.elapsedRealtime() + 90_000
            val valid = { isActive && allowed(uid) && SystemClock.elapsedRealtime() < deadline }
            try {
                status = runScreenSteps(steps, { allowed(uid) }, { step ->
                    sampleStep(this@ScreenTaskService, step, packages.getValue(step.app), { windows }, valid)
                }, { status = it })
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                status = "Screen task stopped. Check that the control is visible, unique and enabled."
            }
            if (allowed(uid)) container.mariaEngine.showToast(status)
        }
        return status
    }

    private suspend fun startGoal(uid: String, goal: String, currentTurn: () -> Boolean): String? {
        if (job?.isActive == true) return "A phone task is already running."
        if (!allowed(uid) || !currentTurn()) return "Unlock your phone to start the task."
        val origin = container.configStore.baseUrl.value
        val apps = phoneTaskApps.filter { packageManager.getLaunchIntentForPackage(it.packageName) != null }
        val ordered = orderedPhoneApps(goal, apps)
        val startState = "Installed apps: ${apps.joinToString { it.name }}. No task app is open." +
            (if (ordered.isNotEmpty()) " Requested app order: ${ordered.joinToString { it.name }}." else "")
        val initial = try {
            withTimeoutOrNull(15000) { container.repository.planPhoneAction(goal, startState, "") }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            null
        } ?: return "The phone planner is unavailable."
        if (initial.action == "chat") return null
        if (initial.action == "blocked") return "I couldn’t complete that with the available phone controls."
        if (initial.action != "open" || apps.none { it.name.equals(initial.target, true) }) {
            return "I couldn’t identify a supported app for this task."
        }
        if (!currentTurn() || !allowed(uid) || container.configStore.baseUrl.value != origin) return "Phone task stopped."
        if (job?.isActive == true) return "A phone task is already running."
        owner = uid
        status = "Phone task started. Say stop screen task to cancel."
        job = scope.launch {
            val taskScope = this
            val deadline = SystemClock.elapsedRealtime() + 65_000
            val valid = {
                taskScope.isActive && allowed(uid) && container.configStore.baseUrl.value == origin &&
                    SystemClock.elapsedRealtime() < deadline
            }
            var first: PhoneDecision? = initial
            status = try {
                withTimeoutOrNull(65_000) {
                    executePhoneTask(
                        apps = apps, valid = valid, orderedApps = ordered, goal = goal,
                        decide = { state, history ->
                            first?.also { first = null } ?: container.repository.planPhoneAction(goal, state, history)
                        },
                        open = { app ->
                            sampleStep(this@ScreenTaskService, ScreenStep(ScreenOp.OPEN, app.name),
                                app.packageName, { windows }, valid)
                        },
                        observe = { app -> withContext(Dispatchers.Default) { observePhoneTask(windows, app) } },
                        click = { app, label ->
                            withContext(Dispatchers.Default) {
                                inspectApp(windows, app.packageName, ScreenStep(ScreenOp.CLICK, app.name, label), valid,
                                    requireSingleForeground = true)?.matched == true
                            }
                        },
                        scroll = { app, direction ->
                            withContext(Dispatchers.Default) { scrollPhoneTask(windows, app, direction, valid) }
                        },
                    )
                } ?: "Phone task timed out."
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                "Phone task stopped. I couldn’t confirm the next action."
            }
            if (allowed(uid)) container.mariaEngine.showToast(status)
        }
        return status
    }

    companion object {
        private var connected: ScreenTaskService? = null
        internal suspend fun handleGoal(uid: String, text: String, currentTurn: () -> Boolean): String? =
            withContext(Dispatchers.Main.immediate) {
                if (!currentTurn() || !mayBePhoneTask(text)) return@withContext null
                connected?.startGoal(uid, text, currentTurn)
            }
        internal suspend fun handle(uid: String, request: ScreenRequest): String {
            if (request == ScreenRequest.Help) return "Try screen task open Clock then tap Timer in Clock."
            val service = connected ?: return "Say set up screen tasks to allow local reading of visible app labels and navigation clicks."
            if (request is ScreenRequest.Run) return service.start(uid, request.steps)
            if (service.owner != uid) return "No screen task."
            if (request == ScreenRequest.Stop) service.stop()
            return service.status
        }
    }
}
