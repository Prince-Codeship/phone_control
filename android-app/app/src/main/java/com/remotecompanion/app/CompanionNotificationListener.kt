package com.remotecompanion.app

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList

class CompanionNotificationListener : NotificationListenerService() {

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        sbn ?: return
        if (sbn.packageName == packageName) return // Skip our own service notification

        val extras = sbn.notification.extras
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: ""
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString() ?: ""
        if (title.isBlank() && text.isBlank()) return

        val appName = try {
            val appInfo = packageManager.getApplicationInfo(sbn.packageName, 0)
            packageManager.getApplicationLabel(appInfo).toString()
        } catch (_: Exception) {
            sbn.packageName
        }

        val item = JSONObject().apply {
            put("id", "${sbn.key}_${sbn.postTime}")
            put("packageName", sbn.packageName)
            put("appName", appName)
            put("title", title)
            put("text", text)
            put("timestamp", sbn.postTime)
        }

        recentNotifications.add(0, item)
        while (recentNotifications.size > 100) {
            recentNotifications.removeAt(recentNotifications.lastIndex)
        }

        RemoteCompanionService.sendNotificationEvent(item)
        ActivityMonitor.log("notification", "$appName: ${title.ifBlank { text }.take(80)}")
    }

    companion object {
        private val recentNotifications = CopyOnWriteArrayList<JSONObject>()

        fun getHistoryJson(): JSONObject {
            val arr = JSONArray()
            for (item in recentNotifications) {
                arr.put(item)
            }
            return JSONObject().apply {
                put("type", "notifications_history")
                put("items", arr)
            }
        }
    }
}
