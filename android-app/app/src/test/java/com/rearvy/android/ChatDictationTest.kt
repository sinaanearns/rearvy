package com.rearvy.android

import com.rearvy.android.viewmodel.appendDictation
import org.junit.Assert.assertEquals
import org.junit.Test

class ChatDictationTest {
    @Test
    fun transcriptionStartsAnEmptyDraft() {
        assertEquals("Hello, Maria.", appendDictation("", "Hello, Maria."))
    }

    @Test
    fun transcriptionKeepsTypedTextAndExistingWhitespace() {
        assertEquals("First thought. Second thought.", appendDictation("First thought.", "Second thought."))
        assertEquals("First thought.\nSecond thought.", appendDictation("First thought.\n", "Second thought."))
    }
}
