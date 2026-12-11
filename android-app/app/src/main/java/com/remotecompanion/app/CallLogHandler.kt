package com.remotecompanion.app

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.CallLog
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject

object CallLogHandler {

    private var observer: ContentObserver? = null
    private var lastSeenId: Long = -1L

    fun getCallLogs(context: Context, limit: Int = 80): JSONObject {
        if (ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.READ_CALL_LOG
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "Call Log permission not granted on phone")
            }
        }

        val items = JSONArray()
        val projection = arrayOf(
            CallLog.Calls._ID,
            CallLog.Calls.NUMBER,
            CallLog.Calls.CACHED_NAME,
            CallLog.Calls.TYPE,
            CallLog.Calls.DATE,
            CallLog.Calls.DURATION
        )

        context.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            projection,
            null,
            null,
            "${CallLog.Calls.DATE} DESC"
        )?.use { cursor ->
            val idCol = cursor.getColumnIndexOrThrow(CallLog.Calls._ID)
            val numCol = cursor.getColumnIndexOrThrow(CallLog.Calls.NUMBER)
            val nameCol = cursor.getColumnIndexOrThrow(CallLog.Calls.CACHED_NAME)
            val typeCol = cursor.getColumnIndexOrThrow(CallLog.Calls.TYPE)
            val dateCol = cursor.getColumnIndexOrThrow(CallLog.Calls.DATE)
            val durCol = cursor.getColumnIndexOrThrow(CallLog.Calls.DURATION)

            var count = 0
            while (cursor.moveToNext() && count < limit) {
                val id = cursor.getLong(idCol)
                if (count == 0 && id > lastSeenId) {
                    lastSeenId = id
                }
                items.put(
                    rowToJson(
                        id = id,
                        number = cursor.getString(numCol) ?: "Unknown",
                        name = cursor.getString(nameCol) ?: "",
                        callType = cursor.getInt(typeCol),
                        date = cursor.getLong(dateCol),
                        duration = cursor.getLong(durCol)
                    )
                )
                count++
            }
        }

        return JSONObject().apply {
            put("type", "call_logs_history")
            put("items", items)
        }
    }

    fun registerObserver(context: Context, onNewCall: (JSONObject) -> Unit) {
        if (observer != null) return
        if (ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.READ_CALL_LOG
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }

        // Seed lastSeenId with the most recent existing call
        getLatestCall(context)?.let { latest ->
            lastSeenId = latest.optLong("idNum", -1L)
        }

        val contentObserver = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) {
                super.onChange(selfChange)
                val latest = getLatestCall(context) ?: return
                val idNum = latest.optLong("idNum", -1L)
                if (idNum > lastSeenId) {
                    lastSeenId = idNum
                    latest.remove("idNum")
                    onNewCall(latest)
                }
            }
        }

        observer = contentObserver
        context.contentResolver.registerContentObserver(
            CallLog.Calls.CONTENT_URI,
            true,
            contentObserver
        )
    }

    fun unregisterObserver(context: Context) {
        observer?.let {
            context.contentResolver.unregisterContentObserver(it)
        }
        observer = null
    }

    private fun getLatestCall(context: Context): JSONObject? {
        if (ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.READ_CALL_LOG
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            return null
        }

        val projection = arrayOf(
            CallLog.Calls._ID,
            CallLog.Calls.NUMBER,
            CallLog.Calls.CACHED_NAME,
            CallLog.Calls.TYPE,
            CallLog.Calls.DATE,
            CallLog.Calls.DURATION
        )

        context.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            projection,
            null,
            null,
            "${CallLog.Calls.DATE} DESC"
        )?.use { cursor ->
            if (cursor.moveToFirst()) {
                val id = cursor.getLong(cursor.getColumnIndexOrThrow(CallLog.Calls._ID))
                return rowToJson(
                    id = id,
                    number = cursor.getString(cursor.getColumnIndexOrThrow(CallLog.Calls.NUMBER)) ?: "Unknown",
                    name = cursor.getString(cursor.getColumnIndexOrThrow(CallLog.Calls.CACHED_NAME)) ?: "",
                    callType = cursor.getInt(cursor.getColumnIndexOrThrow(CallLog.Calls.TYPE)),
                    date = cursor.getLong(cursor.getColumnIndexOrThrow(CallLog.Calls.DATE)),
                    duration = cursor.getLong(cursor.getColumnIndexOrThrow(CallLog.Calls.DURATION))
                ).apply {
                    put("idNum", id)
                }
            }
        }
        return null
    }

    private fun rowToJson(
        id: Long,
        number: String,
        name: String,
        callType: Int,
        date: Long,
        duration: Long
    ): JSONObject {
        val typeLabel = when (callType) {
            CallLog.Calls.INCOMING_TYPE -> "incoming"
            CallLog.Calls.OUTGOING_TYPE -> "outgoing"
            CallLog.Calls.MISSED_TYPE -> "missed"
            CallLog.Calls.REJECTED_TYPE -> "rejected"
            else -> "other"
        }
        return JSONObject().apply {
            put("id", id.toString())
            put("number", number)
            put("name", name)
            put("callType", typeLabel)
            put("date", date)
            put("duration", duration)
        }
    }
}
