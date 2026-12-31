package com.rearvy.android

import com.rearvy.android.ui.screens.ChatReaction
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ChatReactionTest {
    @Test
    fun `fromWire resolves emojis, enum names, common aliases, and rejects unknown or blank`() {
        assertEquals(ChatReaction.THUMBS_UP, ChatReaction.fromWire("👍"))
        assertEquals(ChatReaction.HEART, ChatReaction.fromWire("HEART"))
        assertEquals(ChatReaction.ANGRY, ChatReaction.fromWire("angry"))
        assertEquals(ChatReaction.ANGRY, ChatReaction.fromWire("mad"))
        assertEquals(ChatReaction.EYE_ROLL, ChatReaction.fromWire("eye_roll"))
        assertEquals(ChatReaction.SMIRK, ChatReaction.fromWire("smirk"))
        assertEquals(ChatReaction.ANGRY, ChatReaction.fromWire(" 😡 "))

        assertNull(ChatReaction.fromWire(null))
        assertNull(ChatReaction.fromWire("   "))
        assertNull(ChatReaction.fromWire("unknown_emoji"))
    }
}
