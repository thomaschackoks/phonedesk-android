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
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.DisplayMetrics
import android.view.Display
import android.view.KeyEvent
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import kotlin.math.max

/**
 * Lets the PC tap, swipe and press system buttons on this phone. It cannot read the screen.
 * Banking apps treat any running accessibility service as a risk, so this one switches itself off after a few
 * idle minutes; the person turns it on again in Settings › Accessibility when they want to control the phone.
 * Typing from the PC goes through [PcKeyboard], which is not an accessibility service.
 */
class ControlService : AccessibilityService() {

    companion object {
        @Volatile var instance: ControlService? = null
            private set

        /** Minutes of no use after which the service turns itself off. */
        const val IDLE_OFF_MS = 3 * 60_000L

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

    private val handler = Handler(Looper.getMainLooper())
    private var lastUse = SystemClock.uptimeMillis()
    private val idleCheck = object : Runnable {
        override fun run() {
            if (instance !== this@ControlService) return
            if (SystemClock.uptimeMillis() - lastUse >= IDLE_OFF_MS) {
                try { disableSelf() } catch (_: Exception) {}
            } else handler.postDelayed(this, 20_000L)
        }
    }

    /** Called on every action so the idle timer restarts. */
    private fun used() { lastUse = SystemClock.uptimeMillis() }

    override fun onServiceConnected() {
        instance = this
        used()
        handler.removeCallbacks(idleCheck)
        handler.postDelayed(idleCheck, 20_000L)
        LinkService.statusChanged(this)
    }

    override fun onUnbind(intent: Intent?): Boolean {
        handler.removeCallbacks(idleCheck)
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
        used()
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
        used()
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
}
