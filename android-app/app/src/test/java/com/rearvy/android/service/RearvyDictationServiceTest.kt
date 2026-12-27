package com.rearvy.android.service

import android.text.InputType
import android.view.inputmethod.EditorInfo
import com.rearvy.android.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RearvyDictationServiceTest {
    @Test
    fun insertsIntoAnAcceptingEditorWithoutTouchingClipboard() {
        val result = deliverDictationTranscript("Hello Maria", {
            assertEquals("Hello Maria", it)
            true
        }, { error("The clipboard should be untouched") })
        assertEquals(R.string.dictation_inserted, result)
    }

    @Test
    fun copiesWhenThereIsNoAcceptingEditor() {
        val result = deliverDictationTranscript("Hello Maria", { false }, {
            assertEquals("Hello Maria", it)
            true
        })
        assertEquals(R.string.dictation_copied, result)
    }

    @Test
    fun acceptsOrdinaryTextFields() {
        assertTrue(acceptsDictation(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE))
        assertTrue(acceptsDictation(InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS))
    }

    @Test
    fun rejectsPasswordsIncludingVisibleAndWebVariants() {
        for (variation in listOf(
            InputType.TYPE_TEXT_VARIATION_PASSWORD,
            InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD,
            InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD
        )) {
            assertFalse(acceptsDictation(InputType.TYPE_CLASS_TEXT or variation))
        }
    }

    @Test
    fun rejectsNumericPhoneAndUnknownEditors() {
        for (type in listOf(InputType.TYPE_CLASS_NUMBER, InputType.TYPE_CLASS_PHONE, InputType.TYPE_NULL)) {
            assertFalse(acceptsDictation(type))
        }
    }

    @Test
    fun rejectsEditorsThatRequestPrivateInput() {
        assertFalse(acceptsDictation(InputType.TYPE_CLASS_TEXT, EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING))
    }
}
