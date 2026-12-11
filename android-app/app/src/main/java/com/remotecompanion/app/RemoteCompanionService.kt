package com.remotecompanion.app

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class RemoteCompanionService : Service() {

    private val client = OkHttpClient.Builder()
        .pingInterval(25, TimeUnit.SECONDS)
        .build()

    private val worker = Executors.newFixedThreadPool(2)
    private val mainHandler = Handler(Looper.getMainLooper())
    private var wakeLock: PowerManager.WakeLock? = null

    private var webSocket: WebSocket? = null
    private var shouldRun = false
    private var relayUrl = ""
    private var deviceId = ""
    private var token = ""

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (intent?.action == ACTION_STOP) {
            prefs.edit().putBoolean(KEY_SERVICE_ENABLED, false).apply()
            shouldRun = false
            stopSelf()
            return START_NOT_STICKY
        }

        relayUrl = intent?.getStringExtra(EXTRA_RELAY_URL)
            ?: prefs.getString(KEY_RELAY_URL, "") ?: ""
        deviceId = intent?.getStringExtra(EXTRA_DEVICE_ID)
            ?: prefs.getString(KEY_DEVICE_ID, "my-phone") ?: "my-phone"
        token = intent?.getStringExtra(EXTRA_TOKEN)
            ?: prefs.getString(KEY_TOKEN, "") ?: ""

        if (relayUrl.isBlank() || token.isBlank()) {
            stopSelf()
            return START_NOT_STICKY
        }

        prefs.edit().putBoolean(KEY_SERVICE_ENABLED, true).apply()

        createNotificationChannel()
        val notification = buildNotification("Connecting to relay...")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val hasLocPerm = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.ACCESS_FINE_LOCATION
            ) == PackageManager.PERMISSION_GRANTED || ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.ACCESS_COARSE_LOCATION
            ) == PackageManager.PERMISSION_GRANTED

            val fgsType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && hasLocPerm) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC or
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            } else {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            }
            startForeground(NOTIFICATION_ID, notification, fgsType)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        shouldRun = true
        instance = this
        acquireWakeLock()
        LocationHandler.startContinuousUpdates(this)
        CallLogHandler.registerObserver(this) { item ->
            sendCallLogEvent(item)
        }
        connectWebSocket()
        return START_STICKY
    }

    private fun connectWebSocket() {
        if (!shouldRun) return
        webSocket?.cancel()

        val request = Request.Builder().url(relayUrl).build()
        webSocket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                val auth = JSONObject().apply {
                    put("type", "auth")
                    put("role", "device")
                    put("deviceId", deviceId)
                    put("token", token)
                }
                ws.send(auth.toString())
                updateStatus("Connected to relay ($deviceId)")
            }

            override fun onMessage(ws: WebSocket, text: String) {
                worker.execute {
                    handleCommand(ws, text)
                }
            }

            override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                scheduleReconnect("Disconnected ($code)")
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                scheduleReconnect("Connection error: ${t.message ?: "retrying"}")
            }
        })
    }

    private fun scheduleReconnect(status: String) {
        updateStatus(status)
        if (!shouldRun) return
        mainHandler.postDelayed({ connectWebSocket() }, 5_000)
    }

    private fun handleCommand(ws: WebSocket, raw: String) {
        val msg = try {
            JSONObject(raw)
        } catch (_: Exception) {
            return
        }

        val type = msg.optString("type")
        val requestId = msg.optString("requestId", "")

        val reply: JSONObject? = when (type) {
            "auth_ok" -> null
            "list_files" -> StorageGalleryHandler.listFiles(msg.optString("path"))
            "download_file" -> StorageGalleryHandler.readFile(msg.optString("path"))
            "upload_file" -> StorageGalleryHandler.writeFile(
                msg.optString("dirPath"),
                msg.optString("name"),
                msg.optString("dataBase64")
            )
            "list_gallery" -> StorageGalleryHandler.listGallery(
                this,
                msg.optInt("limit", 60)
            )
            "get_media_thumb" -> StorageGalleryHandler.getMediaThumbnail(this, msg.optString("id"))
            "get_media_full" -> StorageGalleryHandler.getMediaFull(this, msg.optString("id"))
            "get_notifications" -> CompanionNotificationListener.getHistoryJson()
            "get_location" -> LocationHandler.getCurrentLocation(this)
            "get_call_logs" -> CallLogHandler.getCallLogs(this)
            else -> null
        }

        if (reply != null) {
            if (requestId.isNotEmpty()) reply.put("requestId", requestId)
            ws.send(reply.toString())
        }
    }

    private fun updateStatus(text: String) {
        currentStatus = text
        val nm = getSystemService(NotificationManager::class.java)
        nm.notify(NOTIFICATION_ID, buildNotification(text))
    }

    private fun buildNotification(statusText: String): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, RemoteCompanionService::class.java).apply { action = ACTION_STOP },
            PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Remote Companion Active")
            .setContentText(statusText)
            .setSmallIcon(R.drawable.ic_notification)
            .setOngoing(true)
            .setContentIntent(openIntent)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stopIntent)
            .build()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Remote Companion Service",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Shows when your phone is connected to your PC companion"
            }
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (shouldRun && prefs.getBoolean(KEY_SERVICE_ENABLED, false)) {
            val restartIntent = Intent(applicationContext, RemoteCompanionService::class.java)
            val pendingIntent = PendingIntent.getForegroundService(
                applicationContext,
                2,
                restartIntent,
                PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
            )
            val alarmManager = getSystemService(Context.ALARM_SERVICE) as AlarmManager
            alarmManager.set(
                AlarmManager.ELAPSED_REALTIME_WAKEUP,
                SystemClock.elapsedRealtime() + 1_500,
                pendingIntent
            )
        }
        super.onTaskRemoved(rootIntent)
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Companion::ServiceWakeLock").apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    override fun onDestroy() {
        shouldRun = false
        instance = null
        currentStatus = "Stopped"
        LocationHandler.stopContinuousUpdates(this)
        CallLogHandler.unregisterObserver(this)
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {
        }
        wakeLock = null
        mainHandler.removeCallbacksAndMessages(null)
        webSocket?.close(1000, "Service stopped")
        worker.shutdownNow()
        super.onDestroy()
    }

    companion object {
        const val PREFS_NAME = "remote_companion_prefs"
        const val KEY_RELAY_URL = "relay_url"
        const val KEY_DEVICE_ID = "device_id"
        const val KEY_TOKEN = "token"
        const val KEY_SERVICE_ENABLED = "service_enabled"

        const val EXTRA_RELAY_URL = "extra_relay_url"
        const val EXTRA_DEVICE_ID = "extra_device_id"
        const val EXTRA_TOKEN = "extra_token"
        const val ACTION_STOP = "com.remotecompanion.app.STOP"

        private const val CHANNEL_ID = "remote_companion_channel"
        private const val NOTIFICATION_ID = 1001

        @Volatile
        var currentStatus: String = "Stopped"
            private set

        @Volatile
        private var instance: RemoteCompanionService? = null

        fun sendNotificationEvent(item: JSONObject) {
            val svc = instance ?: return
            val payload = JSONObject().apply {
                put("type", "notification_event")
                put("item", item)
            }
            svc.webSocket?.send(payload.toString())
        }

        fun sendCallLogEvent(item: JSONObject) {
            val svc = instance ?: return
            val payload = JSONObject().apply {
                put("type", "call_log_event")
                put("item", item)
            }
            svc.webSocket?.send(payload.toString())
        }
    }
}
