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
     */
    @Suppress("DEPRECATION")
    fun wifi(ctx: Context): Network? {
        val cm = ctx.getSystemService(ConnectivityManager::class.java) ?: return null
        return try {
            cm.allNetworks.firstOrNull { n ->
                val c = cm.getNetworkCapabilities(n)
                c != null && c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
            }
        } catch (_: Exception) { null }
    }
}
