package com.thomas.phonedesk

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView

/** "Share → Send to PC": sends the shared files to the paired PC's Downloads\PhoneDesk folder. */
class ShareActivity : Activity() {
    private lateinit var label: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val ui = Ui(this)
        val card = ui.card().apply { gravity = Gravity.CENTER_HORIZONTAL; minimumWidth = ui.dp(280) }
        card.addView(ProgressBar(this).apply { isIndeterminate = true }, LinearLayout.LayoutParams(ui.dp(36), ui.dp(36)))
        label = ui.text("Sending to your PC…", 15f, bold = true).apply { gravity = Gravity.CENTER }
        card.addView(label, ui.lp(top = 14))
        setContentView(card)
        setFinishOnTouchOutside(false)

        val uris = sharedUris(intent)
        if (uris.isEmpty()) { finish(); return }
        if (!Link.isConnected) {
            // Try to connect first, then send.
            LinkService.start(this)
            label.text = "Connecting to your PC…"
        }
        Thread {
            var waited = 0
            while (!Link.isConnected && waited < 8000) { Thread.sleep(250); waited += 250 }
            if (!Link.isConnected) {
                runOnUiThread { label.text = "Your PC isn't connected. Open PhoneDesk on the PC and try again."; finishLater(2500) }
            } else {
                val sent = LinkService.sendFiles(this, uris) { i, n -> runOnUiThread { label.text = "Sending $i of $n…" } }
                runOnUiThread {
                    label.text = if (sent == uris.size) "Sent to ${Link.pc?.name ?: "your PC"}" else "Sent $sent of ${uris.size}"
                    finishLater(1100)
                }
            }
        }.start()
    }

    private fun finishLater(ms: Long) { label.postDelayed({ finish() }, ms) }

    @Suppress("DEPRECATION")
    private fun sharedUris(i: Intent): List<Uri> {
        val out = ArrayList<Uri>()
        when (i.action) {
            Intent.ACTION_SEND -> {
                val u: Uri? = if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java) else i.getParcelableExtra(Intent.EXTRA_STREAM)
                if (u != null) out.add(u)
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                val l: ArrayList<Uri>? = if (Build.VERSION.SDK_INT >= 33) i.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java) else i.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
                if (l != null) out.addAll(l)
            }
        }
        return out
    }
}
