package com.thomas.phonedesk

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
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

    /** Blocking. Call from a background thread. */
    fun find(ctx: Context, waitMs: Int = 2500): List<PcInfo> {
        val found = LinkedHashMap<String, PcInfo>()
        var socket: DatagramSocket? = null
        try {
            socket = DatagramSocket()
            socket.broadcast = true
            socket.soTimeout = 400
            val data = ASK.toByteArray()
            val targets = broadcastAddresses(ctx) + InetAddress.getByName("255.255.255.255")
            val end = System.currentTimeMillis() + waitMs
            var nextSend = 0L
            val buf = ByteArray(2048)
            while (System.currentTimeMillis() < end) {
                if (System.currentTimeMillis() >= nextSend) {
                    for (t in targets) {
                        try { socket.send(DatagramPacket(data, data.size, t, PORT)) } catch (_: Exception) {}
                    }
                    nextSend = System.currentTimeMillis() + 800
                }
                try {
                    val p = DatagramPacket(buf, buf.size)
                    socket.receive(p)
                    val o = JSONObject(String(p.data, 0, p.length))
                    if (o.optString("t") != "phonedesk") continue
                    val pc = PcInfo(o.getString("pcId"), o.optString("pc", "PC"), p.address.hostAddress ?: continue, o.optInt("port", 7777))
                    found[pc.pcId] = pc
                } catch (_: SocketTimeoutException) {
                } catch (_: Exception) {}
            }
        } catch (_: Exception) {
        } finally {
            try { socket?.close() } catch (_: Exception) {}
        }
        return found.values.toList()
    }

    /** Subnet broadcast address of the current network, e.g. 192.168.0.255. */
    private fun broadcastAddresses(ctx: Context): List<InetAddress> {
        val out = ArrayList<InetAddress>()
        try {
            val cm = ctx.getSystemService(ConnectivityManager::class.java)
            val lp: LinkProperties = cm.getLinkProperties(cm.activeNetwork) ?: return out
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
