package com.thomas.phonedesk

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

class MainActivity : Activity(), Link.Listener {
    private lateinit var ui: Ui
    private lateinit var prefs: Prefs
    private lateinit var statusBox: LinearLayout
    private lateinit var pcsBox: LinearLayout
    private lateinit var permsBox: LinearLayout
    private lateinit var versionNote: TextView
    private var found: List<PcInfo> = emptyList()
    private var searching = false
    /** The last finished search found no PC. */
    private var foundNothing = false

    companion object { private const val REQ_FILES = 7; private const val REQ_PERMS = 8 }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ui = Ui(this)
        prefs = Prefs(this)

        val col = ui.column().apply { setPadding(ui.dp(20), ui.dp(28), ui.dp(20), ui.dp(32)) }
        col.addView(ui.text("PhoneDesk", 26f, bold = true))
        col.addView(ui.text("Use this phone from your PC", 14f, colorId = R.color.muted), ui.lp(bottom = 18))
        statusBox = ui.card(30)
        col.addView(statusBox, ui.lp())
        pcsBox = ui.column()
        col.addView(pcsBox, ui.lp(top = 22))
        col.addView(ui.text("Allow", 13f, bold = true, colorId = R.color.muted), ui.lp(top = 26, bottom = 8))
        permsBox = ui.column()
        col.addView(permsBox, ui.lp())
        versionNote = ui.text("", 12.5f, colorId = R.color.muted)
        col.addView(versionNote, ui.lp(top = 18))
        setContentView(ScrollView(this).apply { isFillViewport = true; addView(col) })
    }

    override fun onResume() {
        super.onResume()
        Visible.count.incrementAndGet()
        Link.addListener(this)
        if (prefs.pc != null && LinkService.running == null) LinkService.start(this)
        render()
        if (!Link.isConnected) search()
    }

    override fun onPause() {
        Visible.count.decrementAndGet()
        Link.removeListener(this)
        super.onPause()
    }

    override fun onLinkChanged() { render() }

    // ---------- Screen ----------
    private fun renderVersions() {
        val mine = LinkService.appVersion(this)
        val pcv = Link.pcVersion
        versionNote.text = if (pcv == null) "Phone app $mine" else "Phone app $mine · PC app $pcv"
        // Different builds can behave differently. Say so plainly.
        if (pcv != null && pcv != mine && Link.isConnected) {
            versionNote.text = "Phone app $mine, PC app $pcv. Install the latest version on both so they match."
            versionNote.setTextColor(ui.color(R.color.accent))
        } else versionNote.setTextColor(ui.color(R.color.muted))
    }

    private fun render() {
        renderVersions()
        renderStatus()
        renderPcs()
        renderPerms()
    }

    /** The status area is a plain column while connected (slim bar + tiles) and a card for every other state. */
    private fun styleStatusBox(card: Boolean) {
        if (card) {
            statusBox.background = ui.rounded(ui.color(R.color.surface), 30)
            statusBox.setPadding(ui.dp(20), ui.dp(20), ui.dp(20), ui.dp(20))
        } else {
            statusBox.background = null
            statusBox.setPadding(0, 0, 0, 0)
        }
    }

    private fun renderStatus() {
        statusBox.removeAllViews()
        val pcName = Link.pc?.name ?: prefs.pc?.name ?: "your PC"
        if (Link.state == Link.State.CONNECTED) {
            styleStatusBox(card = false)
            statusBox.gravity = Gravity.START
            renderConnected(pcName)
            return
        }
        styleStatusBox(card = true)
        statusBox.gravity = Gravity.CENTER_HORIZONTAL
        val art = ImageView(this).apply { setImageResource(R.drawable.illus_link); adjustViewBounds = true }
        statusBox.addView(art, LinearLayout.LayoutParams(ui.dp(260), LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = ui.dp(10) })

        fun title(t: String, sub: String) {
            statusBox.addView(ui.text(t, 20f, bold = true).apply { gravity = Gravity.CENTER }, ui.lp())
            statusBox.addView(ui.text(sub, 14f, colorId = R.color.muted).apply { gravity = Gravity.CENTER }, ui.lp(top = 4, bottom = 16))
        }

        when (Link.state) {
            Link.State.CONNECTING -> title("Connecting to $pcName…", "This takes a moment.")
            Link.State.PAIRING -> {
                statusBox.addView(ui.text(Link.pairCode ?: "····", 44f, bold = true, colorId = R.color.accent).apply {
                    gravity = Gravity.CENTER; letterSpacing = 0.25f
                }, ui.lp(bottom = 4))
                title("Confirm on $pcName", "Check that your PC shows the same number, then click Connect there.")
            }
            Link.State.DENIED -> title("$pcName didn't accept this phone", "Choose your PC below to try again.")
            else -> {
                // Only mention the VPN once a search has come back empty.
                val vpn = foundNothing && Net.wifi(this) != null && Net.vpnOn(this)
                if (vpn) {
                    title("Your VPN may be blocking the PC", "If your VPN app has a setting for local network (LAN) access or split tunneling, use it to let PhoneDesk through.\n\nNo such setting? Turn on Wireless debugging, then on the PC choose Connect over Wi-Fi and pair once. Or plug in a USB cable with USB debugging on. PhoneDesk then works with the VPN on.")
                    statusBox.addView(ui.button("Open Developer options") { openDeveloperOptions() }, ui.lp(bottom = 8))
                    statusBox.addView(ui.button("Open VPN settings") { openVpnSettings() }, ui.lp(bottom = if (prefs.pc != null) 8 else 0))
                    if (prefs.pc != null) statusBox.addView(ui.button("Forget this PC") { disconnect(forget = true) }, ui.lp())
                } else if (prefs.pc != null) {
                    val err = Link.friendlyError()
                    title("Looking for $pcName…", err ?: "Make sure PhoneDesk is open on the PC and both are on the same Wi-Fi.")
                    statusBox.addView(ui.button("Forget this PC") { disconnect(forget = true) }, ui.lp())
                } else {
                    title("Connect to your PC", "Open PhoneDesk on your PC. It shows up below when both are on the same Wi-Fi.")
                }
            }
        }
    }

    /** Slim "connected" bar on top, then one tile per feature. */
    private fun renderConnected(pcName: String) {
        val bar = ui.row().apply {
            setPadding(ui.dp(16), ui.dp(10), ui.dp(10), ui.dp(10))
            background = ui.rounded(ui.color(R.color.surface), 24)
        }
        bar.addView(View(this).apply { background = ui.rounded(ui.color(R.color.ok), 5) }, LinearLayout.LayoutParams(ui.dp(10), ui.dp(10)).apply { rightMargin = ui.dp(12) })
        val texts = ui.column()
        texts.addView(ui.text("Connected", 14f, bold = true))
        texts.addView(ui.text(pcName, 12.5f, colorId = R.color.muted).apply { maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END })
        bar.addView(texts, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        bar.addView(ui.text("Disconnect", 13f, bold = true).apply {
            gravity = Gravity.CENTER
            minHeight = ui.dp(40)
            setPadding(ui.dp(16), 0, ui.dp(16), 0)
            background = ui.rounded(ui.color(R.color.raise), 20)
            isClickable = true
            setOnClickListener { disconnect(forget = false) }
        })
        statusBox.addView(bar, ui.lp(bottom = 14))

        val svc = LinkService.running
        val mirroring = svc?.isMirroring == true
        val soundOn = svc?.isSoundOn == true
        val cameraOn = svc?.isCameraOn == true
        val audioOk = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        val cameraOk = checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        val notifOn = prefs.sendNotifications && NotifService.isOn(this)

        val tiles = listOf(
            ui.tile(R.drawable.ic_mirror, "Show on PC", "Mirror this phone's screen", if (mirroring) "On" else null, mirroring) {
                if (mirroring) startService(Intent(this, LinkService::class.java).setAction(LinkService.ACTION_STOP_SHARING))
                else Link.send(Link.msg("mirror-request"))
            },
            ui.tile(R.drawable.ic_sound, "Sound on PC", "Play this phone's audio on the PC", if (soundOn) "On" else if (!audioOk) "Allow" else null, soundOn) {
                when {
                    !audioOk -> requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQ_PERMS)
                    soundOn -> Link.send(Link.msg("stop", "what" to "audio"))
                    else -> Link.send(Link.msg("start", "what" to "audio"))
                }
            },
            ui.tile(R.drawable.ic_camera, "Camera on PC", "Use this phone as a webcam", if (cameraOn) "On" else if (!cameraOk) "Allow" else null, cameraOn) {
                when {
                    !cameraOk -> requestPermissions(arrayOf(Manifest.permission.CAMERA), REQ_PERMS)
                    cameraOn -> Link.send(Link.msg("stop", "what" to "camera"))
                    else -> Link.send(Link.msg("start", "what" to "camera", "front" to false))
                }
            },
            ui.tile(R.drawable.ic_keyboard, "PC keyboard", "Type on this phone from the PC") {
                Link.send(Link.msg("start", "what" to "keys"))
            },
            ui.tile(R.drawable.ic_trackpad, "Trackpad", "Use this phone as a mouse") { openRemote("pad") },
            ui.tile(R.drawable.ic_cast, "PC screen", "See and control the PC") { openRemote("screen") },
            ui.tile(R.drawable.ic_folder, "Send files", "To the PC's Downloads") { pickFiles() },
            ui.tile(R.drawable.ic_bell, "Notifications", "Show them on the PC", if (notifOn) "On" else null, notifOn) {
                if (!NotifService.isOn(this)) startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
                else { prefs.sendNotifications = !prefs.sendNotifications; render() }
            }
        )
        var k = 0
        while (k < tiles.size) {
            val r = ui.row().apply { gravity = Gravity.TOP }
            r.addView(tiles[k], LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f).apply { rightMargin = ui.dp(5) })
            r.addView(tiles[k + 1], LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f).apply { leftMargin = ui.dp(5) })
            statusBox.addView(r, ui.lp(bottom = 10))
            k += 2
        }
        statusBox.addView(dropZone(), ui.lp(bottom = 4))
    }

    private fun renderPcs() {
        pcsBox.removeAllViews()
        if (Link.isConnected || Link.state == Link.State.PAIRING) return
        pcsBox.addView(ui.text("Computers on your Wi-Fi", 13f, bold = true, colorId = R.color.muted), ui.lp(bottom = 8))
        val list = ui.card(22).apply { setPadding(ui.dp(6), ui.dp(6), ui.dp(6), ui.dp(6)) }
        if (found.isEmpty()) {
            list.addView(ui.text(if (searching) "Searching…" else "No PC found yet.", 14f, colorId = R.color.muted).apply {
                setPadding(ui.dp(14), ui.dp(14), ui.dp(14), ui.dp(14))
            })
        }
        for (pc in found) {
            val row = ui.row().apply {
                setPadding(ui.dp(14), ui.dp(12), ui.dp(14), ui.dp(12))
                background = ui.rounded(ui.color(R.color.raise), 16)
                isClickable = true
                setOnClickListener { LinkService.start(this@MainActivity, pc) }
            }
            row.addView(ImageView(this).apply { setImageResource(R.drawable.ic_laptop) }, LinearLayout.LayoutParams(ui.dp(24), ui.dp(24)))
            val texts = ui.column().apply { setPadding(ui.dp(14), 0, 0, 0) }
            texts.addView(ui.text(pc.name, 15f, bold = true))
            texts.addView(ui.text(if (pc.host == Discovery.BRIDGE_HOST) "Through USB or Wireless debugging" else pc.host, 12.5f, colorId = R.color.muted))
            row.addView(texts, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(ui.chip("Connect", on = false))
            list.addView(row, ui.lp(bottom = 4))
        }
        pcsBox.addView(list, ui.lp())
        val actions = ui.row().apply { gravity = Gravity.CENTER }
        actions.addView(ui.button("Search again") { search() }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = ui.dp(6) })
        actions.addView(ui.button("Enter address") { askAddress() }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { leftMargin = ui.dp(6) })
        pcsBox.addView(actions, ui.lp(top = 10))
    }

    private fun openRemote(view: String) {
        startActivity(Intent(this, RemoteActivity::class.java).putExtra(RemoteActivity.EXTRA_VIEW, view))
    }

    private fun search() {
        if (searching) return
        searching = true
        renderPcs()
        Thread {
            val list = Discovery.find(this, 2500)
            runOnUiThread {
                searching = false
                found = list
                foundNothing = list.isEmpty()
                render()
                // If the saved PC moved to a new address, reconnect there.
                val saved = prefs.pc
                val match = list.firstOrNull { it.pcId == saved?.pcId }
                // A slow attempt at the old address must not block the new one.
                val busyOnSameHost = Link.state == Link.State.CONNECTING && Link.pc?.host == match?.host
                if (match != null && !Link.isConnected && Link.state != Link.State.PAIRING && !busyOnSameHost) LinkService.start(this, match)
            }
        }.start()
    }

    private fun openDeveloperOptions() {
        val on = Settings.Global.getInt(contentResolver, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) == 1
        if (!on) android.widget.Toast.makeText(this, "First tap Build number 7 times to turn on Developer options.", android.widget.Toast.LENGTH_LONG).show()
        try { startActivity(Intent(if (on) Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS else Settings.ACTION_DEVICE_INFO_SETTINGS)) } catch (_: Exception) {
            try { startActivity(Intent(Settings.ACTION_SETTINGS)) } catch (_: Exception) {}
        }
    }

    private fun openVpnSettings() {
        try { startActivity(Intent(Settings.ACTION_VPN_SETTINGS)) } catch (_: Exception) {
            try { startActivity(Intent(Settings.ACTION_WIRELESS_SETTINGS)) } catch (_: Exception) {}
        }
    }

    private fun askAddress() {
        val input = EditText(this).apply {
            hint = "192.168.0.10"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setText(prefs.pc?.host ?: "")
        }
        val wrap = ui.column().apply { setPadding(ui.dp(20), ui.dp(8), ui.dp(20), 0); addView(input) }
        AlertDialog.Builder(this)
            .setTitle("PC address")
            .setMessage("Shown in PhoneDesk on your PC, under Connect.")
            .setView(wrap)
            .setPositiveButton("Connect") { _, _ ->
                val raw = input.text.toString().trim()
                if (raw.isEmpty()) return@setPositiveButton
                val host = raw.substringBefore(':')
                val port = raw.substringAfter(':', "7777").toIntOrNull() ?: 7777
                LinkService.start(this, PcInfo(prefs.pc?.pcId ?: "", host, host, port))
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun disconnect(forget: Boolean) {
        if (forget) {
            Link.send(Link.msg("unpair"))
            prefs.pc = null
            prefs.token = null
        }
        startService(Intent(this, LinkService::class.java).setAction(LinkService.ACTION_DISCONNECT))
        Link.close()
        render()
        search()
    }

    // ---------- Permissions ----------
    private fun renderPerms() {
        permsBox.removeAllViews()
        val control = ControlService.isOn()
        val audio = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        val notif = NotifService.isOn(this)
        val pm = getSystemService(PowerManager::class.java)
        val battery = pm.isIgnoringBatteryOptimizations(packageName)
        val postNotif = Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

        permRow("Control from PC", "Tap, swipe and press phone buttons from the PC. Turns itself off after 3 idle minutes, so banking apps stay happy.", control,
            hint = if (!control && Build.VERSION.SDK_INT >= 33) "Greyed out? App info › ⋮ › Allow restricted settings" else null,
            onHint = { openAppInfo() }) {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }
        val kbOn = PcKeyboard.selected(this)
        permRow("PC keyboard", if (PcKeyboard.enabled(this)) "Switch the phone to the PhoneDesk keyboard to type from your PC." else "Turn on the PhoneDesk keyboard to type from your PC.", kbOn) {
            if (!PcKeyboard.enabled(this)) startActivity(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS))
            else getSystemService(android.view.inputmethod.InputMethodManager::class.java).showInputMethodPicker()
        }
        permRow("Sound on PC", "Hear the phone's audio through the PC.", audio) {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQ_PERMS)
        }
        val cam = checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        permRow("Camera on PC", "Use the phone's camera from the PC.", cam) {
            requestPermissions(arrayOf(Manifest.permission.CAMERA), REQ_PERMS)
        }
        permRow("Phone storage on PC", "Browse and copy this phone's files from the PC.", Storage.allowed()) {
            try {
                startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:$packageName")))
            } catch (_: Exception) { startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)) }
        }
        permRow("Notifications on PC", "See this phone's notifications on the PC.", notif) {
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }
        permRow("Stay connected", "Keep the connection when the screen is off.", battery && postNotif) {
            if (!postNotif && Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_PERMS)
            else if (!battery) {
                try {
                    startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
                } catch (_: Exception) { openAppInfo() }
            }
        }
    }

    private fun permRow(title: String, sub: String, on: Boolean, hint: String? = null, onHint: (() -> Unit)? = null, onClick: () -> Unit) {
        val row = ui.row().apply {
            setPadding(ui.dp(16), ui.dp(14), ui.dp(14), ui.dp(14))
            background = ui.rounded(ui.color(R.color.surface), 20)
            if (!on) { isClickable = true; setOnClickListener { onClick() } }
        }
        val texts = ui.column()
        texts.addView(ui.text(title, 15f, bold = true))
        texts.addView(ui.text(sub, 12.5f, colorId = R.color.muted))
        if (hint != null) {
            texts.addView(ui.text(hint, 12.5f, colorId = R.color.accent).apply {
                setPadding(0, ui.dp(4), 0, 0)
                setOnClickListener { onHint?.invoke() }
            })
        }
        row.addView(texts, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = ui.dp(10) })
        row.addView(ui.chip(if (on) "On" else "Turn on", on))
        permsBox.addView(row, ui.lp(bottom = 8))
    }

    private fun openAppInfo() {
        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        LinkService.statusChanged(this)
        render()
    }

    // ---------- Files ----------
    /** A drop area: drag files from another app (split screen or floating window) onto it, or tap to choose. */
    private fun dropZone(): View {
        val z = ui.column().apply {
            gravity = Gravity.CENTER
            setPadding(ui.dp(16), ui.dp(24), ui.dp(16), ui.dp(24))
            isClickable = true
            setOnClickListener { pickFiles() }
        }
        fun paint(hot: Boolean) {
            z.background = android.graphics.drawable.GradientDrawable().apply {
                cornerRadius = ui.dp(22).toFloat()
                setColor(if (hot) (ui.color(R.color.accent) and 0x00FFFFFF) or 0x22000000 else ui.color(R.color.surface))
                setStroke(ui.dp(2), ui.color(if (hot) R.color.accent else R.color.muted), ui.dp(7).toFloat(), ui.dp(5).toFloat())
            }
        }
        paint(false)
        z.addView(ImageView(this).apply { setImageResource(R.drawable.ic_folder) }, LinearLayout.LayoutParams(ui.dp(28), ui.dp(28)))
        z.addView(ui.text("Drop files to send to the PC", 15f, bold = true).apply { gravity = Gravity.CENTER }, ui.lp(top = 8))
        z.addView(ui.text("Drag files in using split screen, tap to choose, or use Share > PhoneDesk in any app.", 12.5f, colorId = R.color.muted).apply { gravity = Gravity.CENTER }, ui.lp(top = 2))
        z.setOnDragListener { _, ev ->
            when (ev.action) {
                android.view.DragEvent.ACTION_DRAG_STARTED -> true
                android.view.DragEvent.ACTION_DRAG_ENTERED -> { paint(true); true }
                android.view.DragEvent.ACTION_DRAG_EXITED, android.view.DragEvent.ACTION_DRAG_ENDED -> { paint(false); true }
                android.view.DragEvent.ACTION_DROP -> {
                    paint(false)
                    val clip = ev.clipData
                    if (clip != null) {
                        try { requestDragAndDropPermissions(ev) } catch (_: Exception) {}
                        val uris = ArrayList<Uri>()
                        for (k in 0 until clip.itemCount) clip.getItemAt(k).uri?.let { uris.add(it) }
                        sendUris(uris)
                    }
                    true
                }
                else -> true
            }
        }
        return z
    }

    private fun sendUris(uris: List<Uri>) {
        if (uris.isEmpty()) return
        android.widget.Toast.makeText(this, "Sending ${uris.size} file(s)…", android.widget.Toast.LENGTH_SHORT).show()
        Thread {
            val sent = LinkService.sendFiles(this, uris)
            runOnUiThread {
                val pc = Link.pc?.name ?: "your PC"
                val msg = if (sent == uris.size) "Sent $sent to $pc. Find them in Downloads\\PhoneDesk on the PC."
                          else "Sent $sent of ${uris.size} to $pc. Some files could not be sent."
                android.widget.Toast.makeText(this, msg, android.widget.Toast.LENGTH_LONG).show()
            }
        }.start()
    }

    private fun pickFiles() {
        val i = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        @Suppress("DEPRECATION")
        startActivityForResult(i, REQ_FILES)
    }

    @Deprecated("Activity result API")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_FILES || resultCode != RESULT_OK || data == null) return
        val uris = ArrayList<Uri>()
        val clip = data.clipData
        if (clip != null) {
            for (k in 0 until clip.itemCount) uris.add(clip.getItemAt(k).uri)
        } else {
            val single = data.data
            if (single != null) uris.add(single)
        }
        sendUris(uris)
    }
}
