package com.thomas.phonedesk

import android.Manifest
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.provider.Settings
import okio.ByteString
import org.json.JSONObject
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicInteger

/**
 * Keeps the phone connected to the PC (as a foreground service) and does what the PC asks:
 * share the screen and sound, tap and type, press buttons, receive files.
 */
class LinkService : Service(), Link.Handler2, Link.Listener {

    companion object {
        const val ACTION_CONNECT = "connect"
        const val ACTION_PROJECTION = "projection"
        const val ACTION_STOP_SHARING = "stop_sharing"
        const val ACTION_DISCONNECT = "disconnect"
        const val ACTION_CAMERA = "camera"
        private const val CHANNEL = "link"
        private const val CHANNEL_ALERT = "alerts"
        private const val NOTIF_ID = 1
        private const val NOTIF_ASK = 2

        @Volatile var running: LinkService? = null
            private set

        fun start(ctx: Context, pc: PcInfo? = null) {
            val i = Intent(ctx, LinkService::class.java).setAction(ACTION_CONNECT)
            if (pc != null) i.putExtra("pcId", pc.pcId).putExtra("name", pc.name).putExtra("host", pc.host).putExtra("port", pc.port)
            ctx.startForegroundService(i)
        }

        /** Called when a permission changes, so the PC knows what this phone can do. */
        fun statusChanged(ctx: Context) { running?.sendStatus() }

        /** This app's version, for example 1.2.27. The PC app shows the same kind of number. */
        fun appVersion(ctx: Context): String =
            try { ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName ?: "?" } catch (_: Exception) { "?" }

        fun hello(ctx: Context): JSONObject {
            val p = Prefs(ctx)
            val name = Settings.Global.getString(ctx.contentResolver, Settings.Global.DEVICE_NAME) ?: Build.MODEL
            return Link.msg(
                "hello",
                "id" to p.deviceId, "name" to name, "maker" to Build.MANUFACTURER, "model" to Build.MODEL,
                "android" to Build.VERSION.RELEASE, "sdk" to Build.VERSION.SDK_INT, "token" to p.token,
                "app" to appVersion(ctx)
            )
        }

        /** Send files to the PC. Blocking; call from a background thread. Returns how many were sent. */
        fun sendFiles(ctx: Context, uris: List<Uri>, progress: (Int, Int) -> Unit = { _, _ -> }): Int {
            var sent = 0
            for ((i, uri) in uris.withIndex()) {
                if (!Link.isConnected) break
                var name = "file"
                var size = -1L
                try {
                    ctx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                        if (c.moveToFirst()) {
                            name = c.getString(0) ?: name
                            if (!c.isNull(1)) size = c.getLong(1)
                        }
                    }
                    val id = nextTransfer.incrementAndGet()
                    Link.send(Link.msg("file-begin", "id" to id, "name" to name, "size" to size))
                    ctx.contentResolver.openInputStream(uri)?.use { input ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n <= 0) break
                            while (Link.queued() > 2_000_000 && Link.isConnected) Thread.sleep(15)
                            val out = ByteBuffer.allocate(5 + n).order(ByteOrder.BIG_ENDIAN)
                            out.put(3.toByte()); out.putInt(id); out.put(buf, 0, n)
                            Link.sendBinary(out.array())
                        }
                    }
                    Link.send(Link.msg("file-end", "id" to id))
                    sent++
                } catch (_: Exception) {}
                progress(i + 1, uris.size)
            }
            return sent
        }

        /** Send one file from the phone's storage to the PC, as the answer to its request number [req]. Blocking. */
        fun sendFile(file: java.io.File, req: Int) {
            try {
                val id = nextTransfer.incrementAndGet()
                Link.send(Link.msg("file-begin", "id" to id, "name" to file.name, "size" to file.length(), "req" to req))
                file.inputStream().use { input ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        while (Link.queued() > 2_000_000 && Link.isConnected) Thread.sleep(15)
                        if (!Link.isConnected) return
                        val out = ByteBuffer.allocate(5 + n).order(ByteOrder.BIG_ENDIAN)
                        out.put(3.toByte()); out.putInt(id); out.put(buf, 0, n)
                        Link.sendBinary(out.array())
                    }
                }
                Link.send(Link.msg("file-end", "id" to id))
            } catch (_: Exception) {
                Link.send(Link.msg("fs-error", "req" to req, "error" to "That file can't be read."))
            }
        }

        private val nextTransfer = AtomicInteger(1000)
    }

    private val main = Handler(Looper.getMainLooper())
    private lateinit var prefs: Prefs
    private val retryRun = Runnable { reconnect() }
    private var wifiCallback: ConnectivityManager.NetworkCallback? = null
    private var vpnCallback: ConnectivityManager.NetworkCallback? = null
    private var projection: MediaProjection? = null
    private var screen: ScreenStreamer? = null
    private var audio: AudioStreamer? = null
    private var camera: CameraStreamer? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var wantVideo = true
    private var wantAudio = true
    private var mirrorOpts = JSONObject()
    private var retries = 0
    private var userClosed = false
    private val incoming = HashMap<Int, Pair<Uri, OutputStream>>()
    private val incomingNames = HashMap<Int, String>()

    override fun onBind(intent: Intent?): IBinder? = null

    /** What is being shared right now, for the tiles on the main screen. */
    val isMirroring get() = screen != null
    val isSoundOn get() = audio != null
    val isCameraOn get() = camera != null

    override fun onCreate() {
        super.onCreate()
        running = this
        prefs = Prefs(this)
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Connection to PC", NotificationManager.IMPORTANCE_LOW))
        nm.createNotificationChannel(NotificationChannel(CHANNEL_ALERT, "Requests from PC", NotificationManager.IMPORTANCE_HIGH))
        Link.handler = this
        Link.addListener(this)
        main.postDelayed(statusTick, 30_000)
        watchWifi()
    }

    override fun onDestroy() {
        running = null
        stopSharing()
        stopCamera()
        unwatchWifi()
        main.removeCallbacks(retryRun)
        Link.removeListener(this)
        if (Link.handler === this) Link.handler = null
        Link.close()
        main.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    /** Keeps the foreground-service types in step with what's running (screen sharing, camera). */
    private fun foreground(sharing: Boolean, withCamera: Boolean = camera != null) {
        var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
        if (sharing) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
        if (withCamera) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
        try {
            startForeground(NOTIF_ID, buildNotification(), type)
        } catch (e: Exception) {
            // Android refuses some types while the app is in the background; fall back to the basic one.
            try { startForeground(NOTIF_ID, buildNotification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE) } catch (_: Exception) {}
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        foreground(projection != null)
        when (intent?.action) {
            ACTION_PROJECTION -> onProjectionResult(intent)
            ACTION_CAMERA -> startCamera(intent)
            ACTION_STOP_SHARING -> { stopSharing(); Link.send(Link.msg("mirror", "state" to "stopped")) }
            ACTION_DISCONNECT -> { userClosed = true; stopSharing(); Link.close(); stopSelf() }
            else -> {
                userClosed = false
                val host = intent?.getStringExtra("host")
                if (intent != null && host != null) {
                    val pc = PcInfo(intent.getStringExtra("pcId") ?: "", intent.getStringExtra("name") ?: "PC", host, intent.getIntExtra("port", 7777))
                    connect(pc)
                } else if (!Link.isConnected && prefs.pc != null) {
                    reconnect()
                }
            }
        }
        return START_STICKY
    }

    private fun connect(pc: PcInfo) {
        retries = 0
        Link.connect(pc, hello(this), Net.wifi(this))
    }

    // ---------- Notification ----------
    private fun buildNotification(): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val pcName = Link.pc?.name ?: prefs.pc?.name ?: "your PC"
        val text = when {
            projection != null -> "Sharing your screen with $pcName"
            camera != null -> "Showing your camera on $pcName"
            Link.state == Link.State.CONNECTED -> "Connected to $pcName"
            Link.state == Link.State.PAIRING -> "Confirm the number on $pcName"
            else -> "Looking for $pcName…"
        }
        val b = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notif)
            .setContentTitle("PhoneDesk")
            .setContentText(text)
            .setOngoing(true)
            .setContentIntent(open)
        if (projection != null) {
            val stop = PendingIntent.getService(this, 1, Intent(this, LinkService::class.java).setAction(ACTION_STOP_SHARING), PendingIntent.FLAG_IMMUTABLE)
            b.addAction(Notification.Action.Builder(null, "Stop sharing", stop).build())
        } else {
            val dis = PendingIntent.getService(this, 2, Intent(this, LinkService::class.java).setAction(ACTION_DISCONNECT), PendingIntent.FLAG_IMMUTABLE)
            b.addAction(Notification.Action.Builder(null, "Disconnect", dis).build())
        }
        return b.build()
    }

    private fun refreshNotification() {
        getSystemService(NotificationManager::class.java).notify(NOTIF_ID, buildNotification())
    }

    override fun onLinkChanged() { refreshNotification() }

    // ---------- Link events ----------
    override fun onOpen() {
        retries = 0
        Link.pc?.let { prefs.pc = withWifiAddress(it) }
        sendStatus()
    }

    /** Connected through adb: keep the PC's Wi-Fi address on record, for when the VPN is off again. */
    private fun withWifiAddress(pc: PcInfo): PcInfo {
        val old = prefs.pc
        return if (pc.host == Discovery.BRIDGE_HOST && old != null && old.pcId == pc.pcId) pc.copy(host = old.host, port = old.port) else pc
    }

    override fun onClosed() {
        main.post {
            stopSharing()
            stopCamera()
            if (userClosed || Link.state == Link.State.DENIED) return@post
            // Try again with short, growing pauses (1.5 s up to 12 s).
            val delay = minOf(12_000L, 1_500L * (1 shl minOf(retries, 3)))
            retries++
            main.removeCallbacks(retryRun)
            main.postDelayed(retryRun, delay)
        }
    }

    /**
     * Finds the saved PC on the Wi-Fi first (its address may have changed) and connects there,
     * falling back to the last known address. Does nothing while a connection attempt is already running.
     */
    private fun reconnect() {
        if (userClosed || Link.isConnected || Link.state == Link.State.CONNECTING || Link.state == Link.State.PAIRING || Link.state == Link.State.DENIED) return
        val saved = prefs.pc ?: return
        if (Net.wifi(this) == null) { Link.waitForWifi(); return }
        Thread {
            val found = Discovery.find(this, 1800, want = saved.pcId).firstOrNull { it.pcId == saved.pcId }
            main.post {
                if (userClosed || Link.isConnected || Link.state == Link.State.CONNECTING) return@post
                val net = Net.wifi(this)
                if (net == null) { Link.waitForWifi(); return@post }
                // The adb route must be checked each time (see Discovery.bridge), so never go there unasked.
                if (found == null && saved.host == Discovery.BRIDGE_HOST) { Link.drop("Couldn't reach the PC: no route"); return@post }
                Link.connect(found ?: saved, hello(this), net)
            }
        }.start()
    }

    // ---------- Wi-Fi coming and going ----------
    private fun watchWifi() {
        val cm = getSystemService(ConnectivityManager::class.java) ?: return
        val req = NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build()
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                // Give the network a moment to finish getting its address, then connect right away.
                main.post { retries = 0; main.removeCallbacks(retryRun); main.postDelayed(retryRun, 1000) }
            }
            override fun onLost(network: Network) {
                main.post {
                    if (Net.wifi(this@LinkService) == null) {
                        main.removeCallbacks(retryRun)
                        if (Link.isConnected || Link.state == Link.State.CONNECTING) Link.drop("Wi-Fi disconnected.")
                        Link.waitForWifi()
                    }
                }
            }
        }
        try { cm.registerNetworkCallback(req, cb); wifiCallback = cb } catch (_: Exception) {}

        // A VPN going on or off changes how the PC can be reached: try again right away and update the screen.
        val vpnReq = NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_VPN)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
            .build()
        val vpnCb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = changed()
            override fun onLost(network: Network) = changed()
            private fun changed() {
                main.post { retries = 0; main.removeCallbacks(retryRun); main.postDelayed(retryRun, 1000); Link.refresh() }
            }
        }
        try { cm.registerNetworkCallback(vpnReq, vpnCb); vpnCallback = vpnCb } catch (_: Exception) {}
    }

    private fun unwatchWifi() {
        val cm = getSystemService(ConnectivityManager::class.java)
        for (cb in listOfNotNull(wifiCallback, vpnCallback)) try { cm?.unregisterNetworkCallback(cb) } catch (_: Exception) {}
        wifiCallback = null
        vpnCallback = null
    }

    override fun onMessage(o: JSONObject) {
        val ctl = ControlService.instance
        when (o.optString("t")) {
            "paired" -> {
                prefs.token = o.optString("token")
                Link.pc?.let { prefs.pc = withWifiAddress(it.copy(pcId = o.optString("pcId", it.pcId))) }
            }
            "ping" -> Link.send(Link.msg("pong", "at" to o.opt("at")))
            "mirror-start" -> main.post { startSharing(o) }
            "mirror-stop" -> main.post { stopSharing(); Link.send(Link.msg("mirror", "state" to "stopped")) }
            "keyframe" -> if (o.optString("src") == "camera") camera?.requestKeyFrame() else screen?.requestKeyFrame()
            "camera-start" -> main.post { askCamera(o) }
            "camera-stop" -> main.post { stopCamera(); Link.send(Link.msg("camera", "state" to "stopped")) }
            "remote" -> RemoteActivity.waiting?.invoke(o)
            "open-screen" -> main.post { openScreen(o) }
            "fs-list" -> Storage.list(o)
            "fs-get" -> Storage.get(o)
            "tap" -> ctl?.tap(o.optDouble("x"), o.optDouble("y")) ?: needControl()
            "long" -> ctl?.longPress(o.optDouble("x"), o.optDouble("y")) ?: needControl()
            "swipe" -> ctl?.swipe(o.optDouble("x1"), o.optDouble("y1"), o.optDouble("x2"), o.optDouble("y2"), o.optLong("ms", 300)) ?: needControl()
            "scroll" -> ctl?.scroll(o.optDouble("x"), o.optDouble("y"), o.optDouble("dy")) ?: needControl()
            "key" -> if (ctl != null) ctl.key(o.optString("k")) else needControl()
            "text" -> typing { it.type(o.optString("s")) }
            "backspace" -> typing { it.backspace() }
            "delete" -> typing { it.deleteForward() }
            "cursor" -> typing { it.move(o.optString("d")) }
            "enter" -> typing { it.enter() }
            "file-begin" -> fileBegin(o.optInt("id"), o.optString("name", "file"))
            "file-end" -> fileEnd(o.optInt("id"))
            "forget" -> { prefs.token = null; prefs.pc = null; userClosed = true; Link.close(); stopSelf() }
        }
    }

    /** The PC started casting: open the PC-screen view straight away (or offer it in a notification if the app isn't open). */
    private fun openScreen(o: JSONObject) {
        if (RemoteActivity.isOpen) return
        val i = Intent(this, RemoteActivity::class.java)
            .putExtra(RemoteActivity.EXTRA_VIEW, "screen")
            .putExtra(RemoteActivity.EXTRA_PORT, o.optInt("port", 7777))
            .putExtra(RemoteActivity.EXTRA_TOKEN, o.optString("token"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (Visible.count.get() > 0) {
            try { startActivity(i); return } catch (_: Exception) {}
        }
        // Android doesn't let a background app open a screen by itself, so show a tap-to-watch notification.
        val pi = PendingIntent.getActivity(this, 5, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = Notification.Builder(this, CHANNEL_ALERT)
            .setSmallIcon(R.drawable.ic_notif)
            .setContentTitle("${Link.pc?.name ?: "Your PC"} is casting")
            .setContentText("Tap to watch")
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()
        getSystemService(NotificationManager::class.java).notify(2005, n)
    }

    /** Typing from the PC goes through the PhoneDesk keyboard, which must be the keyboard the phone is using. */
    private fun typing(f: (PcKeyboard) -> Unit) {
        val kb = PcKeyboard.instance
        if (kb == null || !PcKeyboard.selected(this)) { Link.send(Link.msg("need", "what" to "keyboard")); return }
        main.post { f(kb) }
    }

    private fun needControl() {
        Link.send(Link.msg("need", "what" to "control"))
    }

    override fun onBinary(b: ByteString) {
        if (b.size < 5 || b[0].toInt() != 3) return
        val id = ((b[1].toInt() and 0xFF) shl 24) or ((b[2].toInt() and 0xFF) shl 16) or ((b[3].toInt() and 0xFF) shl 8) or (b[4].toInt() and 0xFF)
        val out = incoming[id]?.second ?: return
        try { out.write(b.substring(5).toByteArray()) } catch (_: Exception) {}
    }

    // ---------- Sharing the screen and sound ----------
    private fun startSharing(o: JSONObject) {
        mirrorOpts = o
        wantVideo = o.optBoolean("video", true)
        wantAudio = o.optBoolean("audio", true)
        audioBoth = o.optBoolean("audioBoth", false)
        val p = projection
        if (p != null) {
            // Already sharing: just adjust what's being sent.
            if (wantVideo && screen == null) startScreen(p)
            if (!wantVideo) { screen?.stop(); screen = null }
            if (wantAudio && audio == null) startAudio(p)
            if (!wantAudio) { audio?.stop(); audio = null }
            routeAudio()
            screen?.requestKeyFrame()
            Link.send(Link.msg("mirror", "state" to "started"))
            return
        }
        askForProjection()
    }

    /** Android must ask the user each time. If this app can't open the prompt from the background, a notification does. */
    private fun askForProjection() {
        val i = Intent(this, ProjectionActivity::class.java)
            .putExtra(ProjectionActivity.EXTRA_VIDEO, wantVideo)
            .putExtra(ProjectionActivity.EXTRA_AUDIO, wantAudio)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val pi = PendingIntent.getActivity(this, 3, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val pcName = Link.pc?.name ?: "your PC"
        val n = Notification.Builder(this, CHANNEL_ALERT)
            .setSmallIcon(R.drawable.ic_notif)
            .setContentTitle("Show your screen on $pcName?")
            .setContentText("Tap to start")
            .setContentIntent(pi)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_CALL)
            .build()
        getSystemService(NotificationManager::class.java).notify(NOTIF_ASK, n)
        try { startActivity(i) } catch (_: Exception) {}
        Link.send(Link.msg("mirror", "state" to "asking"))
    }

    private fun onProjectionResult(intent: Intent) {
        getSystemService(NotificationManager::class.java).cancel(NOTIF_ASK)
        val code = intent.getIntExtra("resultCode", Activity.RESULT_CANCELED)
        @Suppress("DEPRECATION")
        val data: Intent? = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra("data", Intent::class.java) else intent.getParcelableExtra("data")
        if (code != Activity.RESULT_OK || data == null) {
            Link.send(Link.msg("mirror", "state" to "declined"))
            return
        }
        wantVideo = intent.getBooleanExtra(ProjectionActivity.EXTRA_VIDEO, wantVideo)
        wantAudio = intent.getBooleanExtra(ProjectionActivity.EXTRA_AUDIO, wantAudio)
        // The foreground type must include media projection before the projection is created.
        projection = null
        foreground(true)
        val mpm = getSystemService(MediaProjectionManager::class.java)
        val p = try { mpm.getMediaProjection(code, data) } catch (e: Exception) { null }
        if (p == null) { Link.send(Link.msg("mirror", "state" to "failed")); foreground(false); return }
        p.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() { main.post { if (projection === p) { stopSharing(); Link.send(Link.msg("mirror", "state" to "stopped")) } } }
        }, main)
        projection = p
        refreshNotification()
        val wm = applicationContext.getSystemService(WifiManager::class.java)
        @Suppress("DEPRECATION")
        val lockMode = if (Build.VERSION.SDK_INT >= 29) WifiManager.WIFI_MODE_FULL_LOW_LATENCY else WifiManager.WIFI_MODE_FULL_HIGH_PERF
        wifiLock = wm.createWifiLock(lockMode, "phonedesk").apply { setReferenceCounted(false); acquire() }
        if (wantVideo) startScreen(p)
        if (wantAudio) startAudio(p)
        Link.send(Link.msg("mirror", "state" to "started"))
    }

    private fun startScreen(p: MediaProjection) {
        val s = ScreenStreamer(this, p) { w, h -> Link.send(Link.msg("mirror", "state" to "size", "w" to w, "h" to h)) }
        s.maxSize = mirrorOpts.optInt("maxSize", 1600)
        s.bitrate = mirrorOpts.optInt("bitrate", 8) * 1_000_000
        s.fps = mirrorOpts.optInt("fps", 60)
        screen = s
        s.start()
        Link.refresh()
    }

    private var audioBoth = false
    private var savedVolume = -1

    /** While the phone's sound goes to the PC, silence the phone's own media volume (unless "also play on the phone" is on). */
    private fun routeAudio() {
        try {
            val am = getSystemService(AudioManager::class.java) ?: return
            if (audio != null && !audioBoth) {
                if (savedVolume < 0) savedVolume = am.getStreamVolume(AudioManager.STREAM_MUSIC)
                am.setStreamVolume(AudioManager.STREAM_MUSIC, 0, 0)
            } else if (savedVolume >= 0) {
                am.setStreamVolume(AudioManager.STREAM_MUSIC, savedVolume, 0)
                savedVolume = -1
            }
        } catch (_: Exception) {}
    }

    private fun startAudio(p: MediaProjection) {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            Link.send(Link.msg("need", "what" to "audio"))
            return
        }
        val a = AudioStreamer(p)
        if (a.start()) audio = a else Link.send(Link.msg("need", "what" to "audio"))
        routeAudio()
        Link.refresh()
    }

    private fun stopSharing() {
        screen?.stop(); screen = null
        audio?.stop(); audio = null
        routeAudio()
        val p = projection
        projection = null
        try { p?.stop() } catch (_: Exception) {}
        try { wifiLock?.release() } catch (_: Exception) {}
        wifiLock = null
        if (p != null) {
            try { foreground(false) } catch (_: Exception) {}
        }
        Link.refresh()
    }

    // ---------- Camera ----------
    private fun askCamera(o: JSONObject) {
        if (camera != null) { camera?.requestKeyFrame(); Link.send(Link.msg("camera", "state" to "started")); return }
        val i = Intent(this, CameraActivity::class.java)
            .putExtra("front", o.optBoolean("front", false))
            .putExtra("maxSize", o.optInt("maxSize", 1280))
            .putExtra("bitrate", o.optInt("bitrate", 6))
            .putExtra("fps", o.optInt("fps", 30))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val pi = PendingIntent.getActivity(this, 5, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = Notification.Builder(this, CHANNEL_ALERT)
            .setSmallIcon(R.drawable.ic_notif)
            .setContentTitle("Show your camera on ${Link.pc?.name ?: "your PC"}?")
            .setContentText("Tap to start")
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()
        getSystemService(NotificationManager::class.java).notify(NOTIF_ASK + 1, n)
        try { startActivity(i) } catch (_: Exception) {}
        Link.send(Link.msg("camera", "state" to "asking"))
    }

    private fun startCamera(intent: Intent) {
        getSystemService(NotificationManager::class.java).cancel(NOTIF_ASK + 1)
        if (camera != null) return
        val c = CameraStreamer(
            this,
            front = intent.getBooleanExtra("front", false),
            maxSize = intent.getIntExtra("maxSize", 1280),
            bitrate = intent.getIntExtra("bitrate", 6) * 1_000_000,
            fps = intent.getIntExtra("fps", 30),
            onInfo = { w, h, rot, mirror -> Link.send(Link.msg("camera", "state" to "size", "w" to w, "h" to h, "rotate" to rot, "mirror" to mirror)) },
            onFail = { msg -> main.post { camera = null; foreground(projection != null, false); Link.send(Link.msg("camera", "state" to "failed", "message" to msg)) } }
        )
        camera = c
        foreground(projection != null, true)
        c.start()
        Link.send(Link.msg("camera", "state" to "started"))
        Link.refresh()
    }

    private fun stopCamera() {
        val c = camera ?: return
        camera = null
        c.stop()
        try { foreground(projection != null, false) } catch (_: Exception) {}
        Link.refresh()
    }

    // ---------- Files from the PC → Downloads/PhoneDesk ----------
    private fun fileBegin(id: Int, name: String) {
        try {
            val v = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                put(MediaStore.MediaColumns.RELATIVE_PATH, "Download/PhoneDesk")
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
            val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: return
            val out = contentResolver.openOutputStream(uri) ?: return
            incoming[id] = Pair(uri, out)
            incomingNames[id] = name
        } catch (_: Exception) {}
    }

    private fun fileEnd(id: Int) {
        val (uri, out) = incoming.remove(id) ?: return
        val name = incomingNames.remove(id) ?: "file"
        try { out.close() } catch (_: Exception) {}
        try {
            contentResolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        } catch (_: Exception) {}
        Link.send(Link.msg("file-saved", "id" to id, "name" to name))
        val open = PendingIntent.getActivity(this, 4, Intent(Intent.ACTION_VIEW).setDataAndType(uri, contentResolver.getType(uri)).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), PendingIntent.FLAG_IMMUTABLE)
        val n = Notification.Builder(this, CHANNEL_ALERT)
            .setSmallIcon(R.drawable.ic_notif)
            .setContentTitle("Received from ${Link.pc?.name ?: "PC"}")
            .setContentText("$name · Downloads/PhoneDesk")
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        getSystemService(NotificationManager::class.java).notify(1000 + (id % 1000), n)
    }

    // ---------- Status (battery, what's allowed) ----------
    private val statusTick = object : Runnable {
        override fun run() { sendStatus(); main.postDelayed(this, 30_000) }
    }

    fun sendStatus() {
        if (!Link.isConnected) return
        val bm = getSystemService(BatteryManager::class.java)
        Link.send(
            Link.msg(
                "status",
                "battery" to bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY),
                "charging" to bm.isCharging,
                "control" to ControlService.isOn(),
                "keyboard" to PcKeyboard.selected(this),
                "audio" to (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED),
                "camera" to (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED),
                "notif" to NotifService.isOn(this),
                "sharing" to (projection != null)
            )
        )
    }
}

/** App version without relying on generated BuildConfig. */
object BuildConfigLite { const val VERSION = "1.1" }

/** How many of the app's screens are in front right now. */
object Visible { val count = AtomicInteger() }
