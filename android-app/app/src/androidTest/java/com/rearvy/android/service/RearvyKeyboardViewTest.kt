package com.rearvy.android.service

import android.graphics.drawable.GradientDrawable
import android.graphics.Rect
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.Button
import androidx.test.platform.app.InstrumentationRegistry
import com.rearvy.android.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RearvyKeyboardViewTest {
    @Test
    fun mariaSitsAbovePAndSwitchesBetweenBlueAndRedAlongsideTypingKeys() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        instrumentation.runOnMainSync {
            val context = instrumentation.targetContext
            val typed = StringBuilder()
            var dictating = false
            lateinit var keyboard: RearvyKeyboardView
            keyboard = RearvyKeyboardView(
                context, { typed.append(it) }, { typed.deleteCharAt(typed.lastIndex) }, {},
                toggleDictation = {
                    dictating = !dictating
                    keyboard.renderDictation(true, dictating, false, R.string.dictation_ready)
                },
                cancelDictation = {}, changeKeyboard = {}
            )
            keyboard.startEditor(EditorInfo().apply { inputType = InputType.TYPE_CLASS_TEXT }, caps = false)
            keyboard.renderDictation(true, false, false, R.string.dictation_ready)
            keyboard.measure(View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED))
            keyboard.layout(0, 0, keyboard.measuredWidth, keyboard.measuredHeight)

            val maria = keyboard.descendants().first {
                it.contentDescription == context.getString(R.string.dictation_record)
            } as ViewGroup
            val p = keyboard.descendants().filterIsInstance<Button>().first { it.text == "p" }
            val orb = maria.getChildAt(0)
            val idleColors = (orb.background as GradientDrawable).colors!!.toList()
            val pBounds = keyboard.boundsOf(p)
            val mariaBounds = keyboard.boundsOf(maria)
            assertEquals(pBounds.exactCenterX(), mariaBounds.exactCenterX(), 2f)
            assertTrue(mariaBounds.bottom <= pBounds.top)

            p.performClick()
            maria.performClick()
            assertTrue(dictating)
            assertTrue(idleColors != (orb.background as GradientDrawable).colors!!.toList())
            assertEquals(context.getString(R.string.dictation_finish), maria.contentDescription)
            p.performClick()
            maria.performClick()
            assertFalse(dictating)
            assertEquals(idleColors, (orb.background as GradientDrawable).colors!!.toList())
            assertEquals("pp", typed.toString())

        }
    }

    private fun ViewGroup.boundsOf(child: View): Rect = Rect().also {
        child.getDrawingRect(it)
        offsetDescendantRectToMyCoords(child, it)
    }

    private fun ViewGroup.descendants(): Sequence<View> = sequence {
        for (index in 0 until childCount) {
            val child = getChildAt(index)
            yield(child)
            if (child is ViewGroup) yieldAll(child.descendants())
        }
    }
}
