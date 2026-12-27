package com.rearvy.android.service

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.annotation.StringRes
import androidx.compose.ui.graphics.toArgb
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.rearvy.android.R
import com.rearvy.android.ui.theme.RearvyColors
import kotlin.math.roundToInt

internal class RearvyKeyboardView(
    context: Context,
    private val type: (String) -> Unit,
    private val backspace: () -> Unit,
    private val enter: () -> Unit,
    toggleDictation: () -> Unit,
    cancelDictation: () -> Unit,
    changeKeyboard: () -> Unit
) : LinearLayout(context) {
    private enum class Page { LETTERS, SYMBOLS, MORE_SYMBOLS, NUMBERS }

    private var page = Page.LETTERS
    private var shifted = false
    private var fieldAction = EditorInfo.IME_ACTION_NONE
    private val keys = LinearLayout(context).apply { orientation = VERTICAL }
    private val status = TextView(context).apply {
        setTextColor(RearvyColors.TextSecondary.toArgb())
        setTextSize(12f)
        gravity = Gravity.CENTER_VERTICAL
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }
    private val cancel = key(context.getString(R.string.dictation_cancel), onClick = cancelDictation)
    private val orb = View(context).apply {
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
    }
    private val dictation = FrameLayout(context).apply {
        isFocusable = true
        setOnClickListener { toggleDictation() }
        addView(orb, FrameLayout.LayoutParams(dp(27), dp(27), Gravity.CENTER))
        orb.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    init {
        orientation = VERTICAL
        setBackgroundColor(RearvyColors.Sidebar.toArgb())
        setPadding(dp(4), dp(2), dp(4), dp(4))
        ViewCompat.setOnApplyWindowInsetsListener(this) { view, insets ->
            val bottom = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
            view.setPadding(dp(4), dp(2), dp(4), dp(4) + bottom)
            insets
        }
        addView(row().apply {
            addView(key("⌨", R.string.dictation_switch, onClick = changeKeyboard), LayoutParams(0, dp(42), 1f))
            addView(status, LayoutParams(0, LayoutParams.MATCH_PARENT, 6f))
            addView(cancel, LayoutParams(0, dp(42), 2f))
            addView(dictation, LayoutParams(0, dp(42), 1f))
        })
        addView(keys)
        rebuildKeys()
    }

    fun startEditor(info: EditorInfo?, caps: Boolean) {
        val inputClass = info?.inputType?.and(InputType.TYPE_MASK_CLASS)
        page = when (inputClass) {
            InputType.TYPE_CLASS_NUMBER, InputType.TYPE_CLASS_PHONE, InputType.TYPE_CLASS_DATETIME -> Page.NUMBERS
            else -> Page.LETTERS
        }
        fieldAction = info?.imeOptions?.and(EditorInfo.IME_MASK_ACTION) ?: EditorInfo.IME_ACTION_NONE
        shifted = caps
        rebuildKeys()
    }

    fun renderDictation(available: Boolean, recording: Boolean, processing: Boolean, @StringRes message: Int) {
        status.setText(message)
        dictation.visibility = if (available) View.VISIBLE else View.INVISIBLE
        dictation.isEnabled = !processing
        dictation.contentDescription = context.getString(
            if (recording) R.string.dictation_finish else R.string.dictation_record
        )
        cancel.visibility = if (available && (recording || processing)) View.VISIBLE else View.INVISIBLE
        orb.background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            gradientType = GradientDrawable.RADIAL_GRADIENT
            gradientRadius = dp(24).toFloat()
            setGradientCenter(0.27f, 0.23f)
            colors = if (recording) {
                intArrayOf(0xFFFFACA9.toInt(), RearvyColors.RedCritical.toArgb(), 0xFF570D1C.toInt())
            } else {
                intArrayOf(0xFFD2E5FF.toInt(), 0xFF608DFF.toInt(), 0xFF142453.toInt())
            }
        }
    }

    private fun rebuildKeys() {
        keys.removeAllViews()
        val rows = when (page) {
            Page.LETTERS -> listOf("qwertyuiop", "asdfghjkl", "zxcvbnm")
            Page.SYMBOLS -> listOf("1234567890", "@#\$%&-+()/", "*\"':;!?")
            Page.MORE_SYMBOLS -> listOf("~`|•√π÷×¶∆", "£¢€¥^°={}\\", "_©®<>[]")
            Page.NUMBERS -> listOf("123", "456", "789", "+0-")
        }
        rows.forEachIndexed { index, characters ->
            keys.addView(row().apply {
                if (page == Page.LETTERS && index == 1) addView(View(context), LayoutParams(0, 1, .5f))
                if (page != Page.NUMBERS && index == 2) {
                    val label = when (page) {
                        Page.LETTERS -> if (shifted) "⬆" else "⇧"
                        Page.SYMBOLS -> "=\\<"
                        else -> "?123"
                    }
                    addKey(key(label, if (page == Page.LETTERS) R.string.keyboard_shift else R.string.keyboard_symbols) {
                        when (page) {
                            Page.LETTERS -> shifted = !shifted
                            Page.SYMBOLS -> page = Page.MORE_SYMBOLS
                            else -> page = Page.SYMBOLS
                        }
                        rebuildKeys()
                    }, 1.5f)
                }
                for (character in characters) {
                    val value = if (page == Page.LETTERS && shifted) character.uppercase() else character.toString()
                    addKey(key(value) {
                        type(value)
                        if (page == Page.LETTERS && shifted) {
                            shifted = false
                            rebuildKeys()
                        }
                    })
                }
                if (page == Page.LETTERS && index == 1) addView(View(context), LayoutParams(0, 1, .5f))
                if (page != Page.NUMBERS && index == 2) addKey(key("⌫", R.string.keyboard_delete, onClick = backspace), 1.5f)
            })
        }
        keys.addView(row().apply {
            if (page == Page.NUMBERS) {
                addKey(key("*") { type("*") })
                addKey(key("#") { type("#") })
                addKey(key(".") { type(".") })
                addKey(key("⌫", R.string.keyboard_delete, onClick = backspace))
            } else {
                addKey(key(if (page == Page.LETTERS) "?123" else "ABC", R.string.keyboard_layout) {
                    page = if (page == Page.LETTERS) Page.SYMBOLS else Page.LETTERS
                    shifted = false
                    rebuildKeys()
                }, 1.5f)
                addKey(key(",") { type(",") })
                addKey(key(context.getString(R.string.keyboard_space)) { type(" ") }, 5f)
                addKey(key(".") { type(".") })
            }
            val action = when (fieldAction) {
                EditorInfo.IME_ACTION_DONE -> R.string.keyboard_done
                EditorInfo.IME_ACTION_GO -> R.string.keyboard_go
                EditorInfo.IME_ACTION_NEXT -> R.string.keyboard_next
                EditorInfo.IME_ACTION_PREVIOUS -> R.string.keyboard_previous
                EditorInfo.IME_ACTION_SEARCH -> R.string.keyboard_search
                EditorInfo.IME_ACTION_SEND -> R.string.keyboard_send
                else -> R.string.keyboard_enter
            }
            addKey(key(if (action == R.string.keyboard_enter) "↵" else "✓", action, onClick = enter), 1.5f)
        })
    }

    private fun row() = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }

    private fun LinearLayout.addKey(key: Button, weight: Float = 1f) {
        addView(key, LayoutParams(0, dp(48), weight).apply { setMargins(dp(2), dp(2), dp(2), dp(2)) })
    }

    private fun key(label: String, @StringRes description: Int? = null, onClick: () -> Unit) =
        Button(context).apply {
            text = label
            description?.let { contentDescription = context.getString(it) }
            isAllCaps = false
            textSize = if (label.length == 1) 19f else 12f
            setTextColor(RearvyColors.TextPrimary.toArgb())
            minWidth = 0
            minHeight = 0
            minimumWidth = 0
            minimumHeight = 0
            setPadding(0, 0, 0, 0)
            stateListAnimator = null
            background = RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), GradientDrawable().apply {
                cornerRadius = dp(7).toFloat()
                setColor(RearvyColors.CardElevated.toArgb())
            }, null)
            setOnClickListener { onClick() }
        }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).roundToInt()
}
