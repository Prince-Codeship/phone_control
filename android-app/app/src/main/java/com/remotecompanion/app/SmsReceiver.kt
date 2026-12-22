package com.remotecompanion.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony
import org.json.JSONObject

class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return
        if (messages.isEmpty()) return

        val address = messages[0].originatingAddress ?: "Unknown"
        val body = messages.joinToString("") { it.messageBody ?: "" }
        val timestamp = messages[0].timestampMillis

        val item = JSONObject().apply {
            put("id", "live_${timestamp}_${address.hashCode()}")
            put("address", address)
            put("body", body)
            put("date", timestamp)
            put("box", "inbox")
        }
        RemoteCompanionService.sendSmsEvent(item)
        ActivityMonitor.log("sms", "SMS received from $address: ${body.take(80)}")
    }
}
