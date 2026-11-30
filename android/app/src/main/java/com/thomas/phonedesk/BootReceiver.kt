package com.thomas.phonedesk

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** After the phone restarts or the app is updated, reconnect to the paired PC without opening the app. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val a = intent.action
        if (a != Intent.ACTION_BOOT_COMPLETED && a != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (Prefs(ctx).pc == null) return
        // Android may refuse to start a service from the background; the app then connects when it is opened.
        try { LinkService.start(ctx) } catch (_: Exception) {}
    }
}
