package com.thomas.phonedesk

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Context
import android.content.Intent
import android.graphics.Path
import android.graphics.Point
import android.hardware.display.DisplayManager
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.DisplayMetrics
import android.view.Display
import android.view.KeyEvent
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import kotlin.math.max
import kotlin.math.min

/**
 * Lets the PC tap, swipe, type and press system buttons on this phone.
 * The user switches it on once in Settings › Accessibility.
 */
class ControlService : AccessibilityService() {

    companion object {
        @Volatile var instance: ControlService? = null
            private set

        fun isOn() = instance != null

        /** Real screen size in pixels, matching what the screen capture sees. */
        fun screenSize(ctx: Context): Point {
            return if (Build.VERSION.SDK_INT >= 30) {
                val b = ctx.getSystemService(WindowManager::class.java).maximumWindowMetrics.bounds
                Point(b.width(), b.height())
            } else {
                val d = ctx.getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY)
                val m = DisplayMetrics()
                @Suppress("DEPRECATION") d.getRealMetrics(m)
                Point(m.widthPixels, m.heightPixels)
            }
        }
    }

    override fun onServiceConnected() {
        instance = this
        LinkService.statusChanged(this)
    }

    override fun onUnbind(intent: Intent?): Boolean {
        instance = null
        LinkService.statusChanged(this)
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        instance = null
        super.onDestroy()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}

    // ---------- Gestures (x, y are 0..1 of the screen) ----------
    private fun px(x: Double, y: Double): Pair<Float, Float> {
        val s = screenSize(this)
        return Pair((x.coerceIn(0.0, 1.0) * (s.x - 1)).toFloat(), (y.coerceIn(0.0, 1.0) * (s.y - 1)).toFloat())
    }

    private fun gesture(path: Path, durationMs: Long) {
        val stroke = GestureDescription.StrokeDescription(path, 0, max(1L, durationMs))
        dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
    }

    fun tap(x: Double, y: Double) {
        val (a, b) = px(x, y)
        gesture(Path().apply { moveTo(a, b) }, 40L)
    }

    fun longPress(x: Double, y: Double) {
        val (a, b) = px(x, y)
        gesture(Path().apply { moveTo(a, b) }, 650L)
    }

    fun swipe(x1: Double, y1: Double, x2: Double, y2: Double, ms: Long) {
        val (a, b) = px(x1, y1)
        val (c, d) = px(x2, y2)
        gesture(Path().apply { moveTo(a, b); lineTo(c, d) }, ms.coerceIn(60L, 3000L))
    }

    /** Mouse wheel: a short swipe. dy > 0 scrolls down (content moves up). */
    fun scroll(x: Double, y: Double, dy: Double) {
        val dist = (dy.coerceIn(-1.0, 1.0)) * 0.35
        val y2 = (y - dist).coerceIn(0.02, 0.98)
        swipe(x, y, x, y2, 180L)
    }

    // ---------- Buttons ----------
    fun key(name: String): Boolean {
        val am = getSystemService(AudioManager::class.java)
        return when (name) {
            "back" -> performGlobalAction(GLOBAL_ACTION_BACK)
            "home" -> performGlobalAction(GLOBAL_ACTION_HOME)
            "recents" -> performGlobalAction(GLOBAL_ACTION_RECENTS)
            "notifications" -> performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS)
            "quick" -> performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS)
            "power" -> performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN)
            "powermenu" -> performGlobalAction(GLOBAL_ACTION_POWER_DIALOG)
            "screenshot" -> performGlobalAction(GLOBAL_ACTION_TAKE_SCREENSHOT)
            "volup" -> { am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_RAISE, AudioManager.FLAG_SHOW_UI); true }
            "voldown" -> { am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_LOWER, AudioManager.FLAG_SHOW_UI); true }
            "mute" -> { am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_TOGGLE_MUTE, AudioManager.FLAG_SHOW_UI); true }
            "playpause" -> media(am, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE)
            "next" -> media(am, KeyEvent.KEYCODE_MEDIA_NEXT)
            "prev" -> media(am, KeyEvent.KEYCODE_MEDIA_PREVIOUS)
            else -> false
        }
    }

    private fun media(am: AudioManager, code: Int): Boolean {
        val t = SystemClock.uptimeMillis()
        am.dispatchMediaKeyEvent(KeyEvent(t, t, KeyEvent.ACTION_DOWN, code, 0))
        am.dispatchMediaKeyEvent(KeyEvent(t, t, KeyEvent.ACTION_UP, code, 0))
        return true
    }

    // ---------- Typing into the focused text field ----------
    private fun focusedField(): AccessibilityNodeInfo? {
        val root = rootInActiveWindow ?: return null
        val n = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return null
        return if (n.isEditable) n else null
    }

    private fun currentText(n: AccessibilityNodeInfo): String =
        if (n.isShowingHintText) "" else (n.text?.toString() ?: "")

    // Android reports a field's text a moment after we change it. When keys arrive quickly, reading the field
    // again would give the old text and lose characters, so for a short while we trust what we last wrote.
    private var lastText: String? = null
    private var lastCursor = 0
    private var lastAt = 0L
    private var lastField = ""

    private fun fieldId(n: AccessibilityNodeInfo): String = "${n.windowId}|${n.viewIdResourceName}|${n.className}|${n.hintText}"

    private class Edit(val text: String, val from: Int, val to: Int)

    private fun readEdit(n: AccessibilityNodeInfo): Edit {
        try { n.refresh() } catch (_: Exception) {}
        val id = fieldId(n)
        if (lastText != null && id == lastField && SystemClock.uptimeMillis() - lastAt < 900) {
            return Edit(lastText!!, lastCursor, lastCursor)
        }
        val cur = currentText(n)
        var a = n.textSelectionStart
        var b = n.textSelectionEnd
        if (a < 0 || a > cur.length) a = cur.length
        if (b < 0 || b > cur.length) b = cur.length
        return Edit(cur, min(a, b), max(a, b))
    }

    private fun setText(n: AccessibilityNodeInfo, text: String, cursor: Int, to: Int = cursor) {
        val args = Bundle()
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
        n.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        val sel = Bundle()
        sel.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, cursor)
        sel.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, to)
        n.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, sel)
        lastText = text; lastCursor = cursor; lastAt = SystemClock.uptimeMillis(); lastField = fieldId(n)
    }

    fun type(s: String) {
        val n = focusedField() ?: return
        val e = readEdit(n)
        setText(n, e.text.substring(0, e.from) + s + e.text.substring(e.to), e.from + s.length)
    }

    fun backspace() {
        val n = focusedField() ?: return
        val e = readEdit(n)
        if (e.from != e.to) setText(n, e.text.substring(0, e.from) + e.text.substring(e.to), e.from)
        else if (e.from > 0) setText(n, e.text.substring(0, e.from - 1) + e.text.substring(e.from), e.from - 1)
    }

    fun deleteForward() {
        val n = focusedField() ?: return
        val e = readEdit(n)
        if (e.from != e.to) setText(n, e.text.substring(0, e.from) + e.text.substring(e.to), e.from)
        else if (e.from < e.text.length) setText(n, e.text.substring(0, e.from) + e.text.substring(e.from + 1), e.from)
    }

    /** Arrow keys, Home, End and Select all inside the focused text field. */
    fun move(dir: String) {
        val n = focusedField() ?: return
        val e = readEdit(n)
        val len = e.text.length
        when (dir) {
            "left" -> { val c = if (e.from != e.to) e.from else maxOf(0, e.from - 1); setText(n, e.text, c) }
            "right" -> { val c = if (e.from != e.to) e.to else minOf(len, e.to + 1); setText(n, e.text, c) }
            "home" -> setText(n, e.text, 0)
            "end" -> setText(n, e.text, len)
            "all" -> setText(n, e.text, 0, len)
        }
    }

    fun enter() {
        val n = focusedField() ?: return
        lastText = null
        if (Build.VERSION.SDK_INT >= 30) {
            n.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
        } else {
            type("\n")
        }
    }
}
