package com.remotecompanion.app

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Telephony
import android.telephony.SmsManager
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject

object SmsHandler {

    fun getMessages(context: Context, limit: Int = 80): JSONObject {
        if (ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.READ_SMS
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "SMS permission not granted on phone")
            }
        }

        val items = JSONArray()
        val projection = arrayOf(
            Telephony.Sms._ID,
            Telephony.Sms.ADDRESS,
            Telephony.Sms.BODY,
            Telephony.Sms.DATE,
            Telephony.Sms.TYPE
        )

        context.contentResolver.query(
            Telephony.Sms.CONTENT_URI,
            projection,
            null,
            null,
            "${Telephony.Sms.DATE} DESC"
        )?.use { cursor ->
            val idCol = cursor.getColumnIndexOrThrow(Telephony.Sms._ID)
            val addrCol = cursor.getColumnIndexOrThrow(Telephony.Sms.ADDRESS)
            val bodyCol = cursor.getColumnIndexOrThrow(Telephony.Sms.BODY)
            val dateCol = cursor.getColumnIndexOrThrow(Telephony.Sms.DATE)
            val typeCol = cursor.getColumnIndexOrThrow(Telephony.Sms.TYPE)

            var count = 0
            while (cursor.moveToNext() && count < limit) {
                val msgType = cursor.getInt(typeCol)
                val box = if (msgType == Telephony.Sms.MESSAGE_TYPE_SENT) "sent" else "inbox"
                items.put(
                    JSONObject().apply {
                        put("id", cursor.getLong(idCol).toString())
                        put("address", cursor.getString(addrCol) ?: "Unknown")
                        put("body", cursor.getString(bodyCol) ?: "")
                        put("date", cursor.getLong(dateCol))
                        put("box", box)
                    }
                )
                count++
            }
        }

        return JSONObject().apply {
            put("type", "sms_history")
            put("items", items)
        }
    }

    fun sendSms(context: Context, address: String, body: String): JSONObject {
        if (ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.SEND_SMS
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "Send SMS permission not granted on phone")
            }
        }
        if (address.isBlank() || body.isBlank()) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "Phone number and message body are required")
            }
        }

        return try {
            val smsManager = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                context.getSystemService(SmsManager::class.java)
            } else {
                @Suppress("DEPRECATION")
                SmsManager.getDefault()
            }
            val parts = smsManager.divideMessage(body)
            if (parts.size > 1) {
                smsManager.sendMultipartTextMessage(address, null, parts, null, null)
            } else {
                smsManager.sendTextMessage(address, null, body, null, null)
            }
            JSONObject().apply {
                put("type", "sms_sent_ack")
                put("ok", true)
                put("address", address)
                put("body", body)
                put("date", System.currentTimeMillis())
            }
        } catch (e: Exception) {
            JSONObject().apply {
                put("type", "error")
                put("message", "Failed to send SMS: ${e.message}")
            }
        }
    }
}
