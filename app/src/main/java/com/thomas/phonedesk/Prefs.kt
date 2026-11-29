package com.thomas.phonedesk

import android.content.Context
import java.util.UUID

/** The PC this phone is paired with, and a stable id for this phone. */
data class PcInfo(val pcId: String, val name: String, val host: String, val port: Int)

class Prefs(ctx: Context) {
    private val sp = ctx.applicationContext.getSharedPreferences("phonedesk", Context.MODE_PRIVATE)

    val deviceId: String
        get() {
            val existing = sp.getString("device_id", null)
            if (existing != null) return existing
            val id = UUID.randomUUID().toString()
            sp.edit().putString("device_id", id).apply()
            return id
        }

    var pc: PcInfo?
        get() {
            val id = sp.getString("pc_id", null) ?: return null
            return PcInfo(id, sp.getString("pc_name", "PC") ?: "PC", sp.getString("pc_host", "") ?: "", sp.getInt("pc_port", 7777))
        }
        set(v) {
            val e = sp.edit()
            if (v == null) e.remove("pc_id").remove("pc_name").remove("pc_host").remove("pc_port").remove("token")
            else e.putString("pc_id", v.pcId).putString("pc_name", v.name).putString("pc_host", v.host).putInt("pc_port", v.port)
            e.apply()
        }

    var token: String?
        get() = sp.getString("token", null)
        set(v) { sp.edit().putString("token", v).apply() }

    var sendNotifications: Boolean
        get() = sp.getBoolean("send_notifications", true)
        set(v) { sp.edit().putBoolean("send_notifications", v).apply() }
}
