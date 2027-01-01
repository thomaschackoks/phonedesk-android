package com.thomas.phonedesk

import android.net.Network
import android.os.Handler
import android.os.Looper
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.TimeUnit

/**
 * The connection to the PC: one WebSocket to ws://<pc>:<port>/link.
 * Text frames are JSON messages; binary frames carry video, audio and file data.
 * Binary layout (first byte = kind):
 *   1 video : [1][flags: 1=config 2=key][pts µs: 8 bytes][H.264 Annex B]
 *   2 audio : [2][PCM 16-bit, 48 kHz, stereo]
 *   3 file  : [3][transfer id: 4 bytes][data]
 */
object Link {
    enum class State { IDLE, CONNECTING, PAIRING, CONNECTED, DENIED, OFFLINE }

    interface Listener { fun onLinkChanged() }
    interface Handler2 {
        fun onMessage(o: JSONObject)
        fun onBinary(b: ByteString)
        fun onOpen()
        fun onClosed()
    }

    @Volatile var state: State = State.IDLE; private set
    @Volatile var pairCode: String? = null; private set
    @Volatile var pc: PcInfo? = null; private set
    /** Version of the PC app, as the PC reported it. */
    @Volatile var pcVersion: String? = null; private set
    @Volatile var lastError: String? = null; private set

    var handler: Handler2? = null
    private val listeners = CopyOnWriteArraySet<Listener>()
    private val main = Handler(Looper.getMainLooper())
    private var ws: WebSocket? = null
    private var generation = 0

    private val client: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .pingInterval(10, TimeUnit.SECONDS)
            .connectTimeout(5, TimeUnit.SECONDS)
            .readTimeout(0, TimeUnit.MILLISECONDS)
            .build()
    }

    fun addListener(l: Listener) { listeners.add(l) }
    fun removeListener(l: Listener) { listeners.remove(l) }
    private fun changed() { main.post { for (l in listeners) l.onLinkChanged() } }

    /** Lets screens redraw when something other than the connection changed (sharing started, camera stopped). */
    fun refresh() = changed()

    /** Wi-Fi went away: stop waiting on a dead socket and let the service try again when Wi-Fi is back. */
    @Synchronized
    fun drop(reason: String) {
        generation++
        ws?.cancel()
        ws = null
        if (state != State.IDLE) set(State.OFFLINE, reason)
        handler?.onClosed()
    }

    /** No Wi-Fi: say so and wait; the service reconnects by itself when Wi-Fi is back. */
    fun waitForWifi() {
        if (state == State.CONNECTED || state == State.PAIRING) return
        set(State.OFFLINE, "Wi-Fi is off or not connected. PhoneDesk connects as soon as it is.")
    }

    /** A short, plain-language reason for the last failure, for the screen. */
    fun friendlyError(): String? {
        val e = lastError ?: return null
        return when {
            e.contains("Wi-Fi", ignoreCase = true) -> e
            e.contains("timeout", ignoreCase = true) || e.contains("timed out", ignoreCase = true) ||
                e.contains("Failed to connect", ignoreCase = true) || e.contains("refused", ignoreCase = true) ||
                e.contains("unreachable", ignoreCase = true) || e.contains("No route", ignoreCase = true) ->
                "Couldn't reach the PC. Is PhoneDesk open on it, and is it on the same Wi-Fi?"
            else -> e
        }
    }

    private fun set(s: State, err: String? = null) {
        state = s
        if (err != null) lastError = err else if (s == State.CONNECTED) lastError = null
        if (s != State.PAIRING) pairCode = null
        changed()
    }

    val isConnected get() = state == State.CONNECTED

    /**
     * Opens the connection. [hello] is sent first; the PC answers with welcome, pair or denied.
     * Goes out over [network] (the Wi-Fi) even when Android's default is mobile data or a VPN. If that fails,
     * the same attempt goes on over the phone's normal route: most VPNs refuse the first but may allow the second.
     */
    @Synchronized
    fun connect(target: PcInfo, hello: JSONObject, network: Network? = null) {
        close()
        val gen = ++generation
        pc = target
        lastError = null
        set(State.CONNECTING)
        // The adb route is on the phone itself, not on the Wi-Fi.
        open(target, hello, if (target.host == Discovery.BRIDGE_HOST) null else network, gen)
    }

    @Synchronized
    private fun open(target: PcInfo, hello: JSONObject, network: Network?, gen: Int) {
        if (gen != generation) return
        val req = Request.Builder().url("ws://${target.host}:${target.port}/link").build()
        val http = if (network != null) client.newBuilder().socketFactory(network.socketFactory).build() else client
        ws = http.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                if (gen != generation) return
                webSocket.send(hello.toString())
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                if (gen != generation) return
                val o = try { JSONObject(text) } catch (e: Exception) { return }
                if (o.has("ver")) pcVersion = o.optString("ver")
                when (o.optString("t")) {
                    "welcome" -> {
                        pc = target.copy(name = o.optString("pc", target.name), pcId = o.optString("pcId", target.pcId))
                        set(State.CONNECTED)
                        handler?.onOpen()
                    }
                    "pair" -> { pairCode = o.optString("code"); state = State.PAIRING; changed() }
                    "paired" -> {
                        pc = target.copy(name = o.optString("pc", target.name), pcId = o.optString("pcId", target.pcId))
                        handler?.onMessage(o) // service stores the token
                        set(State.CONNECTED)
                        handler?.onOpen()
                    }
                    "denied" -> { set(State.DENIED, "The PC didn't accept this phone."); webSocket.close(1000, null) }
                    else -> handler?.onMessage(o)
                }
            }

            override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                if (gen != generation) return
                handler?.onBinary(bytes)
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null) }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (gen != generation) return
                ws = null
                if (state != State.DENIED) set(State.OFFLINE)
                handler?.onClosed()
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (gen != generation) return
                ws = null
                if (network != null && state == State.CONNECTING) { open(target, hello, null, gen); return }
                if (state != State.DENIED) set(State.OFFLINE, t.message ?: "Couldn't reach the PC")
                handler?.onClosed()
            }
        })
    }

    @Synchronized
    fun close() {
        generation++
        ws?.close(1000, null)
        ws = null
        if (state != State.IDLE) set(State.IDLE)
    }

    fun send(o: JSONObject): Boolean = ws?.send(o.toString()) ?: false

    fun msg(type: String, vararg kv: Pair<String, Any?>): JSONObject {
        val o = JSONObject().put("t", type)
        for ((k, v) in kv) o.put(k, v)
        return o
    }

    /** Video frames are dropped when the network is backed up, so the picture stays live instead of lagging. */
    fun sendBinary(bytes: ByteArray, droppable: Boolean = false): Boolean {
        val w = ws ?: return false
        if (droppable && w.queueSize() > 1_500_000) return false
        return w.send(bytes.toByteString())
    }

    fun queued(): Long = ws?.queueSize() ?: 0
}
