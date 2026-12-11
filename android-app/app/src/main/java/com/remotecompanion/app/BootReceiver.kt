package com.remotecompanion.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != Intent.ACTION_BOOT_COMPLETED) return

        val prefs = context.getSharedPreferences(RemoteCompanionService.PREFS_NAME, Context.MODE_PRIVATE)
        val enabled = prefs.getBoolean(RemoteCompanionService.KEY_SERVICE_ENABLED, false)
        val relayUrl = prefs.getString(RemoteCompanionService.KEY_RELAY_URL, "") ?: ""
        val token = prefs.getString(RemoteCompanionService.KEY_TOKEN, "") ?: ""

        if (enabled && relayUrl.isNotBlank() && token.isNotBlank()) {
            val svcIntent = Intent(context, RemoteCompanionService::class.java)
            ContextCompat.startForegroundService(context, svcIntent)
        }
    }
}
