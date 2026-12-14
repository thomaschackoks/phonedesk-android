package com.thomas.phonedesk

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.inputmethodservice.InputMethodService
import android.os.SystemClock
import android.provider.Settings
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * A tiny keyboard that types what you type on the PC. It is a normal keyboard, not an accessibility service,
 * so banking and UPI apps don't treat it as a risk. Pick it from the keyboard switcher while using the PC keyboard.
 */
class PcKeyboard : InputMethodService() {

    companion object {
        @Volatile var instance: PcKeyboard? = null
            private set

        fun enabled(ctx: Context): Boolean =
            ctx.getSystemService(InputMethodManager::class.java)?.enabledInputMethodList?.any { it.packageName == ctx.packageName } == true

        fun selected(ctx: Context): Boolean =
            (Settings.Secure.getString(ctx.contentResolver, Settings.Secure.DEFAULT_INPUT_METHOD) ?: "").startsWith(ctx.packageName + "/")
    }

    override fun onCreate() {
        super.onCreate()
        instance = this
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    override fun onCreateInputView(): View {
        val dp = resources.displayMetrics.density
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#F1F2EE"))
            setPadding((16 * dp).toInt(), (10 * dp).toInt(), (12 * dp).toInt(), (10 * dp).toInt())
        }
        box.addView(TextView(this).apply {
            text = "Type on your PC keyboard"
            setTextColor(Color.parseColor("#1C2023"))
            textSize = 15f
            typeface = Typeface.DEFAULT_BOLD
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        box.addView(Button(this).apply {
            text = "Switch keyboard"
            isAllCaps = false
            setOnClickListener { getSystemService(InputMethodManager::class.java).showInputMethodPicker() }
        })
        return box
    }

    private fun press(code: Int) {
        val ic = currentInputConnection ?: return
        val t = SystemClock.uptimeMillis()
        ic.sendKeyEvent(KeyEvent(t, t, KeyEvent.ACTION_DOWN, code, 0))
        ic.sendKeyEvent(KeyEvent(t, t, KeyEvent.ACTION_UP, code, 0))
    }

    fun type(s: String) { currentInputConnection?.commitText(s, 1) }
    fun backspace() = press(KeyEvent.KEYCODE_DEL)
    fun deleteForward() = press(KeyEvent.KEYCODE_FORWARD_DEL)

    fun move(dir: String) {
        when (dir) {
            "left" -> press(KeyEvent.KEYCODE_DPAD_LEFT)
            "right" -> press(KeyEvent.KEYCODE_DPAD_RIGHT)
            "home" -> press(KeyEvent.KEYCODE_MOVE_HOME)
            "end" -> press(KeyEvent.KEYCODE_MOVE_END)
            "all" -> currentInputConnection?.performContextMenuAction(android.R.id.selectAll)
        }
    }

    fun enter() {
        val ic = currentInputConnection ?: return
        val info = currentInputEditorInfo
        val action = (info?.imeOptions ?: 0) and EditorInfo.IME_MASK_ACTION
        val multiline = ((info?.inputType ?: 0) and android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE) != 0
        if (!multiline && action != EditorInfo.IME_ACTION_NONE && action != EditorInfo.IME_ACTION_UNSPECIFIED) ic.performEditorAction(action)
        else press(KeyEvent.KEYCODE_ENTER)
    }
}
