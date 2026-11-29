package com.thomas.phonedesk

import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification

/** Shows this phone's notifications on the PC. Switched on once in Settings › Notification access. */
class NotifService : NotificationListenerService() {

    companion object {
        fun isOn(ctx: Context): Boolean {
            val flat = Settings.Secure.getString(ctx.contentResolver, "enabled_notification_listeners") ?: return false
            val me = ComponentName(ctx, NotifService::class.java).flattenToString()
            return flat.split(":").any { it == me }
        }
    }

    private val lastSent = HashMap<String, Long>()

    override fun onListenerConnected() { LinkService.statusChanged(this) }
    override fun onListenerDisconnected() { LinkService.statusChanged(this) }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        if (!Link.isConnected || !Prefs(this).sendNotifications) return
        if (sbn.packageName == packageName || sbn.isOngoing) return
        val n = sbn.notification
        if ((n.flags and Notification.FLAG_GROUP_SUMMARY) != 0) return
        val ex = n.extras
        val title = ex.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: ""
        val text = (ex.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: ex.getCharSequence(Notification.EXTRA_TEXT))?.toString() ?: ""
        if (title.isBlank() && text.isBlank()) return
        // Skip quick repeats of the same notification (progress updates and the like).
        val key = sbn.key + title + text
        val now = System.currentTimeMillis()
        if ((lastSent[key] ?: 0L) > now - 3000) return
        lastSent[key] = now
        if (lastSent.size > 200) lastSent.clear()
        val app = try {
            packageManager.getApplicationLabel(packageManager.getApplicationInfo(sbn.packageName, 0)).toString()
        } catch (_: Exception) { sbn.packageName }
        Link.send(Link.msg("notif", "app" to app, "pkg" to sbn.packageName, "title" to title.take(200), "text" to text.take(600)))
    }
}
