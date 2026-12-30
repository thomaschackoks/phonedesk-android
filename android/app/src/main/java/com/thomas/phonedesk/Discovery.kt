package com.thomas.phonedesk

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.SocketTimeoutException

/**
 * Finds PhoneDesk PCs on the same Wi-Fi.
 * The phone sends "PHONEDESK_DISCOVER" as a UDP broadcast; each PC answers with its name and port.
 */
object Discovery {
    const val PORT = 47823
    private const val ASK = "PHONEDESK_DISCOVER"

    /**
     * Blocking. Call from a background thread.
     * Uses the Wi-Fi network even if Android's default is mobile data. If [want] is given, returns as soon as that PC answers.
     */
    fun find(ctx: Context, waitMs: Int = 2500, want: String? = null, bind: Boolean = true): List<PcInfo> {
        val found = LinkedHashMap<String, PcInfo>()
        var socket: DatagramSocket? = null
        var bound = false
        try {
            // The addresses to ask always come from the Wi-Fi itself, even when the socket isn't bound to it:
            // with a VPN on, the default network's addresses belong to the VPN.
            val wifi = Net.wifi(ctx)
            socket = DatagramSocket()
            if (bind && wifi != null) try { wifi.bindSocket(socket); bound = true } catch (_: Exception) {}
            socket.broadcast = true
            socket.soTimeout = 400
            val data = ASK.toByteArray()
            val targets = broadcastAddresses(ctx, wifi) + InetAddress.getByName("255.255.255.255")
            val end = System.currentTimeMillis() + waitMs
            var nextSend = 0L
            var rounds = 0
            val buf = ByteArray(2048)
            while (System.currentTimeMillis() < end) {
                if (System.currentTimeMillis() >= nextSend) {
                    for (t in targets) {
                        try { socket.send(DatagramPacket(data, data.size, t, PORT)) } catch (_: Exception) {}
                    }
                    nextSend = System.currentTimeMillis() + 800
                    // Some routers drop broadcasts, so after the first try also ask each address on the subnet directly.
                    if (++rounds == 2 && found.isEmpty()) {
                        for (t in subnetHosts(ctx, wifi)) {
                            try { socket.send(DatagramPacket(data, data.size, t, PORT)) } catch (_: Exception) {}
                        }
                    }
                }
                try {
                    val p = DatagramPacket(buf, buf.size)
                    socket.receive(p)
                    val o = JSONObject(String(p.data, 0, p.length))
                    if (o.optString("t") != "phonedesk") continue
                    val pc = PcInfo(o.getString("pcId"), o.optString("pc", "PC"), p.address.hostAddress ?: continue, o.optInt("port", 7777))
                    found[pc.pcId] = pc
                    if (want != null && pc.pcId == want) break
                } catch (_: SocketTimeoutException) {
                } catch (_: Exception) {}
            }
        } catch (_: Exception) {
        } finally {
            try { socket?.close() } catch (_: Exception) {}
        }
        // Nothing answered on the Wi-Fi route. Search the ordinary way, which some phones and VPNs need.
        if (found.isEmpty() && bound) return find(ctx, waitMs, want, bind = false)
        return found.values.toList()
    }

    /** Every other address in the phone's own /24 (or smaller) Wi-Fi subnet, at most 254. */
    private fun subnetHosts(ctx: Context, wifi: Network?): List<InetAddress> {
        val out = ArrayList<InetAddress>()
        try {
            val cm = ctx.getSystemService(ConnectivityManager::class.java)
            val lp = cm.getLinkProperties(wifi ?: cm.activeNetwork) ?: return out
            for (la in lp.linkAddresses) {
                val a = la.address
                if (a !is Inet4Address) continue
                val ip = a.address
                val prefix = maxOf(la.prefixLength, 24)
                val me = ((ip[0].toInt() and 0xFF) shl 24) or ((ip[1].toInt() and 0xFF) shl 16) or ((ip[2].toInt() and 0xFF) shl 8) or (ip[3].toInt() and 0xFF)
                val mask = -1 shl (32 - prefix)
                val net = me and mask
                val size = (1 shl (32 - prefix)) - 1
                for (h in 1 until size) {
                    val v = net or h
                    if (v == me) continue
                    out.add(InetAddress.getByAddress(byteArrayOf((v ushr 24).toByte(), (v ushr 16).toByte(), (v ushr 8).toByte(), v.toByte())))
                }
            }
        } catch (_: Exception) {}
        return out
    }

    /** Subnet broadcast address of the current network, e.g. 192.168.0.255. */
    private fun broadcastAddresses(ctx: Context, wifi: Network?): List<InetAddress> {
        val out = ArrayList<InetAddress>()
        try {
            val cm = ctx.getSystemService(ConnectivityManager::class.java)
            val lp: LinkProperties = cm.getLinkProperties(wifi ?: cm.activeNetwork) ?: return out
            for (la in lp.linkAddresses) {
                val a = la.address
                if (a !is Inet4Address) continue
                val prefix = la.prefixLength
                val ip = a.address
                val ipInt = ((ip[0].toInt() and 0xFF) shl 24) or ((ip[1].toInt() and 0xFF) shl 16) or
                        ((ip[2].toInt() and 0xFF) shl 8) or (ip[3].toInt() and 0xFF)
                val mask = if (prefix == 0) 0 else (-1 shl (32 - prefix))
                val b = ipInt or mask.inv()
                out.add(InetAddress.getByAddress(byteArrayOf((b ushr 24).toByte(), (b ushr 16).toByte(), (b ushr 8).toByte(), b.toByte())))
            }
        } catch (_: Exception) {}
        return out
    }
}
