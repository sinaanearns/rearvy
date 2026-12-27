package com.rearvy.android.service

internal enum class Navigation(val phrase: String, val guide: String) {
    DOWN("scroll down", "Swipe up in the middle of the page."),
    UP("scroll up", "Swipe down in the middle of the page."),
    BACK("go back", "Use Android’s Back button or swipe inward from the edge."),
    HOME("go home", "Tap Home or swipe up from the bottom edge."),
    RECENTS("show recent apps", "Tap Overview or swipe up from the bottom and hold."),
    SHADE("show notifications", "Swipe down from the top edge."),
    QUICK("show quick settings", "Swipe down from the top edge with two fingers.")
}

internal enum class NavigationMode { DRIVE, GUIDE, PREVIEW }

internal fun parseNavigation(text: String): PhoneCommand.Navigate? {
    val mode = when {
        text.startsWith("guide ") -> NavigationMode.GUIDE
        text.startsWith("preview ") || text.startsWith("dry run ") -> NavigationMode.PREVIEW
        else -> NavigationMode.DRIVE
    }
    val phrase = when (mode) {
        NavigationMode.GUIDE -> text.removePrefix("guide ")
        NavigationMode.PREVIEW -> text.removePrefix(if (text.startsWith("preview ")) "preview " else "dry run ")
        NavigationMode.DRIVE -> text.removePrefix("drive ")
    }.removePrefix("please ")
    val action = Navigation.entries.firstOrNull { it.phrase == phrase }
    if (action == null && phrase !in setOf("again", "a little more", "scroll again")) return null
    return PhoneCommand.Navigate(action, mode)
}

// Only successful scroll gestures can be repeated, and only briefly by their owner.
internal class ScrollMemory {
    private var owner: String? = null
    private var direction: Navigation? = null
    private var at = 0L

    fun record(uid: String, action: Navigation, now: Long) {
        owner = uid
        direction = action.takeIf { it == Navigation.UP || it == Navigation.DOWN }
        at = now
    }

    fun recent(uid: String, now: Long): Navigation? =
        direction?.takeIf { uid == owner && now - at in 0..15_000L }
}
