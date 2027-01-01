package com.thomas.phonedesk

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Color
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import org.json.JSONObject

/**
 * Use the PC from the phone: trackpad, keyboard and the PC's screen, inside the app.
 * Asks the paired PC for its control page over the existing connection, so there's no QR code to scan.
 */
class RemoteActivity : Activity() {
    companion object {
        const val EXTRA_VIEW = "view" // "pad", "keys" or "screen"
        const val EXTRA_PORT = "port"
        const val EXTRA_TOKEN = "token"
        /** True while this screen exists, so a second one isn't opened on top of it. */
        @Volatile var isOpen = false
        @Volatile var waiting: ((JSONObject) -> Unit)? = null
    }

    private lateinit var web: WebView
    private lateinit var status: TextView
    private val main = Handler(Looper.getMainLooper())

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        RemoteActivity.isOpen = true
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val ui = Ui(this)
        val root = FrameLayout(this)
        root.setBackgroundColor(ui.color(R.color.bg))
        web = WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (request.isForMainFrame) showStatus("Couldn't open the PC controls. Check that PhoneDesk is open on the PC.")
                }
            }
        }
        root.addView(web, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        status = ui.text("Connecting to your PC…", 15f, colorId = R.color.muted).apply { gravity = Gravity.CENTER; setPadding(ui.dp(32), 0, ui.dp(32), 0) }
        root.addView(status, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        setContentView(root)

        val view = intent.getStringExtra(EXTRA_VIEW) ?: "pad"
        if (!Link.isConnected) { showStatus("Your PC isn't connected. Open PhoneDesk on the PC first."); return }
        val port = intent.getIntExtra(EXTRA_PORT, 0)
        val token = intent.getStringExtra(EXTRA_TOKEN)
        if (port > 0 && !token.isNullOrEmpty()) { open(JSONObject().put("port", port).put("token", token), view); return }
        waiting = { o -> main.post { open(o, view) } }
        Link.send(Link.msg("remote-open", "view" to view))
        main.postDelayed({ if (waiting != null) showStatus("Your PC didn't answer. Update PhoneDesk on the PC and try again.") }, 6000)
    }

    private fun open(o: JSONObject, view: String) {
        waiting = null
        val host = Link.pc?.host ?: return showStatus("Your PC isn't connected.")
        val port = if (host == Discovery.BRIDGE_HOST) Discovery.BRIDGE_PORT else o.optInt("port", 7777)
        val url = "http://$host:$port/?k=${o.optString("token")}&app=1#$view"
        status.visibility = android.view.View.GONE
        web.loadUrl(url)
    }

    private fun showStatus(t: String) {
        status.text = t
        status.visibility = android.view.View.VISIBLE
    }

    override fun onResume() { super.onResume(); Visible.count.incrementAndGet() }

    override fun onPause() { Visible.count.decrementAndGet(); super.onPause() }

    override fun onDestroy() {
        RemoteActivity.isOpen = false
        waiting = null
        web.destroy()
        super.onDestroy()
    }
}
