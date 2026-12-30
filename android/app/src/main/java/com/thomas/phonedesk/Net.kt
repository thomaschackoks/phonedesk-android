package com.thomas.phonedesk

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities

/** Which network the phone should use to reach the PC. */
object Net {
    /**
     * The connected Wi-Fi network, if there is one.
     * Android may prefer mobile data as its default (for example when the Wi-Fi has no internet), but the PC
     * is only reachable over Wi-Fi, so searching and connecting must use this network explicitly.
     * A VPN running over Wi-Fi also reports the Wi-Fi transport, but it leads to the VPN's server, not to the PC: skip it.
     */
    @Suppress("DEPRECATION")
    fun wifi(ctx: Context): Network? {
        val cm = ctx.getSystemService(ConnectivityManager::class.java) ?: return null
        return try {
            cm.allNetworks.firstOrNull { n ->
                val c = cm.getNetworkCapabilities(n)
                c != null && c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) && !c.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
            }
        } catch (_: Exception) { null }
    }

    /**
     * True when this app's traffic goes through a VPN. False if the person excluded PhoneDesk in the VPN app.
     * Unless the VPN allows local connections, Android then keeps PhoneDesk from reaching the PC.
     */
    fun vpnOn(ctx: Context): Boolean {
        val cm = ctx.getSystemService(ConnectivityManager::class.java) ?: return false
        return try {
            cm.getNetworkCapabilities(cm.activeNetwork)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true
        } catch (_: Exception) { false }
    }
}
