package com.remotecompanion.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED &&
            action != Intent.ACTION_MY_PACKAGE_REPLACED &&
            action != "android.intent.action.QUICKBOOT_POWERON" &&
            action != "com.htc.intent.action.QUICKBOOT_POWERON"
        ) {
            return
        }

        val prefs = context.getSharedPreferences(RemoteCompanionService.PREFS_NAME, Context.MODE_PRIVATE)
        val enabled = prefs.getBoolean(RemoteCompanionService.KEY_SERVICE_ENABLED, false)
        val relayUrl = prefs.getString(RemoteCompanionService.KEY_RELAY_URL, "") ?: ""
        val token = prefs.getString(RemoteCompanionService.KEY_TOKEN, "") ?: ""

        if (enabled && relayUrl.isNotBlank() && token.isNotBlank()) {
            try {
                ServiceHealthWorker.schedule(context)
                ServiceHealthWorker.scheduleRestartAlarm(context, 5_000L)
            } catch (_: Throwable) {
            }
            try {
                val svcIntent = Intent(context, RemoteCompanionService::class.java).apply {
                    putExtra(RemoteCompanionService.EXTRA_FROM_ACTIVITY, false)
                }
                ContextCompat.startForegroundService(context, svcIntent)
            } catch (_: Throwable) {
            }
        }
    }
}
