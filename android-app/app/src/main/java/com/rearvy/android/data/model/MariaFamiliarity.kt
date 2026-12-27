package com.rearvy.android.data.model

internal enum class MariaFamiliarity(val wireValue: String, val welcomeText: String) {
    NEW("new", "Hey, I’m Maria.\n\nWhat’s on your mind?"),
    RETURNING("returning", "Hey, good to see you.\n\nHow’s your day going?"),
    FAMILIAR("familiar", "Hey!\n\nWhat’s happening today?");

    companion object {
        const val UNINTRODUCED = -1
        const val FAMILIAR_TURNS = 5

        fun fromProgress(progress: Int): MariaFamiliarity = when {
            progress >= FAMILIAR_TURNS -> FAMILIAR
            progress >= 0 -> RETURNING
            else -> NEW
        }
    }
}
