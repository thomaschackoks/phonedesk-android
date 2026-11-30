package com.thomas.phonedesk

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView

/** Tiny helpers for building the screens in code, in the same style as the PC app. */
class Ui(private val ctx: Context) {
    fun dp(v: Int): Int = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), ctx.resources.displayMetrics).toInt()
    fun color(id: Int): Int = ctx.getColor(id)

    fun rounded(fill: Int, radiusDp: Int, stroke: Int? = null): GradientDrawable =
        GradientDrawable().apply {
            setColor(fill)
            cornerRadius = dp(radiusDp).toFloat()
            if (stroke != null) setStroke(dp(1), stroke)
        }

    fun lp(top: Int = 0, bottom: Int = 0, w: Int = ViewGroup.LayoutParams.MATCH_PARENT, h: Int = ViewGroup.LayoutParams.WRAP_CONTENT): LinearLayout.LayoutParams =
        LinearLayout.LayoutParams(w, h).apply { topMargin = dp(top); bottomMargin = dp(bottom) }

    fun column(): LinearLayout = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }

    fun row(): LinearLayout = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }

    fun card(radius: Int = 26): LinearLayout = column().apply {
        background = rounded(color(R.color.surface), radius)
        setPadding(dp(20), dp(20), dp(20), dp(20))
    }

    fun text(s: CharSequence, sizeSp: Float = 14f, bold: Boolean = false, colorId: Int = R.color.ink): TextView =
        TextView(ctx).apply {
            this.text = s
            setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
            setTextColor(color(colorId))
            if (bold) typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            setLineSpacing(0f, 1.15f)
        }

    /** Pill button. Primary = accent fill, otherwise a quiet surface button. */
    fun button(label: String, primary: Boolean = false, onClick: () -> Unit): TextView =
        text(label, 15f, bold = true, colorId = if (primary) R.color.accent_ink else R.color.ink).apply {
            gravity = Gravity.CENTER
            minHeight = dp(52)
            setPadding(dp(20), 0, dp(20), 0)
            val bg = rounded(color(if (primary) R.color.accent else R.color.raise), 26)
            background = RippleDrawable(ColorStateList.valueOf(0x22000000), bg, null)
            isClickable = true
            isFocusable = true
            setOnClickListener { onClick() }
        }

    /** Small status chip: "On" in green, or an action label in the accent colour. */
    fun chip(label: String, on: Boolean): TextView =
        text(label, 12.5f, bold = true, colorId = if (on) R.color.ok else R.color.accent_ink).apply {
            gravity = Gravity.CENTER
            setPadding(dp(12), dp(6), dp(12), dp(6))
            background = rounded(if (on) (color(R.color.ok) and 0x00FFFFFF) or 0x22000000 else color(R.color.accent), 14)
        }

    /** A feature tile: icon, optional status chip (green when [live], otherwise an action), title, one line of description. */
    fun tile(iconRes: Int, title: String, sub: String, status: String? = null, live: Boolean = false, onClick: () -> Unit): LinearLayout = column().apply {
        setPadding(dp(16), dp(16), dp(16), dp(16))
        val bg = rounded(color(R.color.raise), 22)
        background = RippleDrawable(ColorStateList.valueOf(0x22000000), bg, null)
        isClickable = true
        isFocusable = true
        setOnClickListener { onClick() }
        val badge = android.widget.FrameLayout(ctx).apply { background = rounded(color(R.color.bg), 14) }
        badge.addView(android.widget.ImageView(ctx).apply { setImageResource(iconRes) },
            android.widget.FrameLayout.LayoutParams(dp(24), dp(24), Gravity.CENTER))
        val top = row()
        top.addView(badge, LinearLayout.LayoutParams(dp(44), dp(44)))
        top.addView(View(ctx), LinearLayout.LayoutParams(0, 1, 1f))
        if (status != null) top.addView(chip(status, live))
        addView(top, lp(bottom = 12))
        addView(text(title, 15f, bold = true))
        addView(text(sub, 12.5f, colorId = R.color.muted))
    }

    fun spacer(h: Int): View = View(ctx).apply { layoutParams = LinearLayout.LayoutParams(1, dp(h)) }
}
