package com.remotecompanion.app

import android.Manifest
import android.app.Activity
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
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    private val worker = Executors.newFixedThreadPool(2)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val sendLock = Any()
    private var wakeLock: PowerManager.WakeLock? = null
    private var screenMirrorManager: ScreenMirrorManager? = null
    private var cameraMicManager: CameraMicManager? = null

    private var webSocket: WebSocket? = null
    private var reconnectScheduled = false
    private var shouldRun = false
    private var relayUrl = ""
    private var deviceId = ""
    private var token = ""
    private var shareLevel = SHARE_BASIC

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
        shareLevel = intent?.getStringExtra(EXTRA_SHARE_LEVEL)
            ?: prefs.getString(KEY_SHARE_LEVEL, SHARE_BASIC) ?: SHARE_BASIC

        if (relayUrl.isBlank() || token.isBlank()) {
            stopSelf()
            return START_NOT_STICKY
        }

        val projResultCode = intent?.getIntExtra(EXTRA_PROJECTION_RESULT_CODE, Activity.RESULT_CANCELED)
            ?: Activity.RESULT_CANCELED
        @Suppress("DEPRECATION")
        val projData: Intent? = intent?.getParcelableExtra(EXTRA_PROJECTION_DATA)
        val hasProjection = projResultCode == Activity.RESULT_OK && projData != null

        // If booted/restarted without projection token, downgrade high/very_high cleanly to mid or basic
        if ((shareLevel == SHARE_HIGH || shareLevel == SHARE_VERY_HIGH) && !hasProjection) {
            shareLevel = SHARE_BASIC
        }

        prefs.edit()
            .putBoolean(KEY_SERVICE_ENABLED, true)
            .putString(KEY_SHARE_LEVEL, shareLevel)
            .apply()

        createNotificationChannel()
        val notification = buildNotification("Connecting ($shareLevel)...")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val hasLocPerm = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.ACCESS_FINE_LOCATION
            ) == PackageManager.PERMISSION_GRANTED || ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.ACCESS_COARSE_LOCATION
            ) == PackageManager.PERMISSION_GRANTED

            val fromActivity = intent?.getBooleanExtra(EXTRA_FROM_ACTIVITY, false) ?: false
            val hasBgLoc = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.ACCESS_BACKGROUND_LOCATION
                ) == PackageManager.PERMISSION_GRANTED
            } else true

            var fgsType = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && hasLocPerm && (fromActivity || hasBgLoc)) {
                fgsType = fgsType or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            }
            if (hasProjection) {
                fgsType = fgsType or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
                (shareLevel == SHARE_MID || shareLevel == SHARE_HIGH || shareLevel == SHARE_VERY_HIGH)
            ) {
                val hasCam = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
                val hasMic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
                if (hasCam) fgsType = fgsType or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
                if (hasMic) fgsType = fgsType or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            }
            startForeground(NOTIFICATION_ID, notification, fgsType)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        shouldRun = true
        instance = this
        acquireWakeLock()
        ActivityMonitor.start(this)
        LocationHandler.startContinuousUpdates(this)
        CallLogHandler.registerObserver(this) { item ->
            sendCallLogEvent(item)
            val who = item.optString("name").ifBlank { item.optString("number") }
            val cType = item.optString("callType")
            ActivityMonitor.log("call", "Call ($cType): $who")
        }

        cameraMicManager?.stopAll()
        cameraMicManager = CameraMicManager(
            this,
            onCameraFrame = { b64, facing ->
                val frame = JSONObject().apply {
                    put("type", "camera_frame")
                    put("dataBase64", b64)
                    put("facing", facing)
                }
                safeSend(frame.toString(), isMediaFrame = true)
            },
            onMicChunk = { b64, sampleRate ->
                val chunk = JSONObject().apply {
                    put("type", "mic_chunk")
                    put("dataBase64", b64)
                    put("sampleRate", sampleRate)
                }
                safeSend(chunk.toString(), isMediaFrame = true)
            },
            onError = { errMsg ->
                val err = JSONObject().apply {
                    put("type", "error")
                    put("message", errMsg)
                }
                safeSend(err.toString())
            }
        )

        screenMirrorManager?.stop()
        if (hasProjection && projData != null) {
            val mgr = ScreenMirrorManager(this) { b64, w, h ->
                val frame = JSONObject().apply {
                    put("type", "screen_frame")
                    put("dataBase64", b64)
                    put("width", w)
                    put("height", h)
                }
                safeSend(frame.toString(), isMediaFrame = true)
            }
            mgr.start(projResultCode, projData)
            screenMirrorManager = mgr
        }

        connectWebSocket()
        return START_STICKY
    }

    private fun safeSend(text: String, isMediaFrame: Boolean = false) {
        synchronized(sendLock) {
            val ws = webSocket ?: return
            if (isMediaFrame && ws.queueSize() > 256 * 1024) return
            try {
                ws.send(text)
            } catch (_: Exception) {
            }
        }
    }

    private fun connectWebSocket() {
        if (!shouldRun) return
        reconnectScheduled = false
        val prev = webSocket
        webSocket = null
        prev?.close(1000, "Reconnecting")

        val request = Request.Builder().url(relayUrl).build()
        var currentWs: WebSocket? = null
        currentWs = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                if (ws !== webSocket) return
                val auth = JSONObject().apply {
                    put("type", "auth")
                    put("role", "device")
                    put("deviceId", deviceId)
                    put("token", token)
                }
                safeSend(auth.toString())
                updateStatus("Connected ($shareLevel) • $deviceId")
            }

            override fun onMessage(ws: WebSocket, text: String) {
                if (ws !== webSocket) return
                worker.execute {
                    handleCommand(text)
                }
            }

            override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                if (ws !== webSocket) return
                scheduleReconnect("Disconnected ($code)")
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                if (ws !== webSocket) return
                scheduleReconnect("Reconnecting (${t.message ?: "network"})")
            }
        })
        webSocket = currentWs
    }

    private fun scheduleReconnect(status: String) {
        updateStatus(status)
        if (!shouldRun || reconnectScheduled) return
        reconnectScheduled = true
        mainHandler.postDelayed({ connectWebSocket() }, 2_000)
    }

    private fun handleCommand(raw: String) {
        val msg = try {
            JSONObject(raw)
        } catch (_: Exception) {
            return
        }

        val type = msg.optString("type")
        val requestId = msg.optString("requestId", "")

        val reply: JSONObject? = when (type) {
            "auth_ok" -> ExtrasHandler.getDeviceStatus(this, shareLevel)
            "get_device_info" -> ExtrasHandler.getDeviceStatus(this, shareLevel)
            "list_files" -> StorageGalleryHandler.listFiles(msg.optString("path"))
            "download_file" -> StorageGalleryHandler.readFile(msg.optString("path"))
            "upload_file" -> StorageGalleryHandler.writeFile(
                msg.optString("dirPath"),
                msg.optString("name"),
                msg.optString("dataBase64")
            )
            "list_gallery" -> StorageGalleryHandler.listGallery(this, msg.optInt("limit", 80))
            "get_media_thumb" -> StorageGalleryHandler.getMediaThumbnail(this, msg.optString("id"))
            "get_media_full" -> StorageGalleryHandler.getMediaFull(this, msg.optString("id"))
            "get_notifications" -> CompanionNotificationListener.getHistoryJson()
            "get_location" -> LocationHandler.getCurrentLocation(this)
            "get_call_logs" -> CallLogHandler.getCallLogs(this)
            "get_sms" -> SmsHandler.getMessages(this)
            "send_sms" -> SmsHandler.sendSms(this, msg.optString("address"), msg.optString("body"))
            "get_contacts" -> ExtrasHandler.getContacts(this)
            "get_calendar" -> ExtrasHandler.getCalendarEvents(this)
            "get_apps" -> ExtrasHandler.getInstalledApps(this)
            "start_ring" -> ExtrasHandler.startRing(this)
            "stop_ring" -> ExtrasHandler.stopRing()
            "set_clipboard" -> ExtrasHandler.setClipboard(this, msg.optString("text"))
            "open_url" -> ExtrasHandler.openUrl(this, msg.optString("url"))
            "get_activity_logs" -> ActivityMonitor.getHistoryJson()
            "start_screen" -> {
                screenMirrorManager?.setStreaming(true)
                JSONObject().apply { put("type", "screen_state"); put("active", screenMirrorManager != null) }
            }
            "stop_screen" -> {
                screenMirrorManager?.setStreaming(false)
                JSONObject().apply { put("type", "screen_state"); put("active", false) }
            }
            "start_camera" -> handleStartCamera(msg.optString("facing", "back"))
            "stop_camera" -> {
                cameraMicManager?.stopCamera()
                JSONObject().apply { put("type", "camera_state"); put("active", false) }
            }
            "start_mic" -> handleStartMic()
            "stop_mic" -> {
                cameraMicManager?.stopMic()
                JSONObject().apply { put("type", "mic_state"); put("active", false) }
            }
            "remote_tap" -> handleRemoteTap(msg)
            "remote_swipe" -> handleRemoteSwipe(msg)
            "remote_nav" -> handleRemoteNav(msg)
            else -> null
        }

        if (reply != null) {
            if (requestId.isNotEmpty()) reply.put("requestId", requestId)
            safeSend(reply.toString())
        }
    }

    private fun handleStartCamera(facing: String): JSONObject {
        if (shareLevel == SHARE_BASIC) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "Camera streaming requires Mid, High, or Very High level on phone")
            }
        }
        cameraMicManager?.startCamera(facing)
        ActivityMonitor.log("camera", "Camera stream started ($facing)")
        return JSONObject().apply {
            put("type", "camera_state")
            put("active", true)
            put("facing", facing)
        }
    }

    private fun handleStartMic(): JSONObject {
        if (shareLevel == SHARE_BASIC) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "Microphone streaming requires Mid, High, or Very High level on phone")
            }
        }
        cameraMicManager?.startMic()
        ActivityMonitor.log("mic", "Microphone stream started")
        return JSONObject().apply {
            put("type", "mic_state")
            put("active", true)
        }
    }

    private fun handleRemoteTap(msg: JSONObject): JSONObject? {
        if (shareLevel != SHARE_VERY_HIGH) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "Remote touch requires Very High share level on phone")
            }
        }
        val svc = RemoteControlAccessibilityService.getInstance() ?: return JSONObject().apply {
            put("type", "error")
            put("message", "Enable Companion Remote Touch Control in Accessibility Settings")
        }
        svc.performTap(msg.optDouble("x", 0.5), msg.optDouble("y", 0.5))
        return null
    }

    private fun handleRemoteSwipe(msg: JSONObject): JSONObject? {
        if (shareLevel != SHARE_VERY_HIGH) return null
        val svc = RemoteControlAccessibilityService.getInstance() ?: return null
        svc.performSwipe(
            msg.optDouble("x1", 0.5),
            msg.optDouble("y1", 0.7),
            msg.optDouble("x2", 0.5),
            msg.optDouble("y2", 0.3),
            msg.optLong("durationMs", 280L)
        )
        return null
    }

    private fun handleRemoteNav(msg: JSONObject): JSONObject? {
        if (shareLevel != SHARE_VERY_HIGH) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "Remote navigation requires Very High share level on phone")
            }
        }
        val svc = RemoteControlAccessibilityService.getInstance() ?: return JSONObject().apply {
            put("type", "error")
            put("message", "Enable Companion Remote Touch Control in Accessibility Settings")
        }
        svc.performNavAction(msg.optString("action"))
        return null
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
            .setContentTitle("Companion Active")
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
                "Companion Service",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Shows when your phone is connected to your PC companion"
            }
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Companion::ServiceWakeLock").apply {
            setReferenceCounted(false)
            acquire()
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

    override fun onDestroy() {
        shouldRun = false
        instance = null
        currentStatus = "Stopped"
        screenMirrorManager?.stop()
        screenMirrorManager = null
        cameraMicManager?.stopAll()
        cameraMicManager = null
        ActivityMonitor.stop(this)
        LocationHandler.stopContinuousUpdates(this)
        CallLogHandler.unregisterObserver(this)
        ExtrasHandler.stopRing()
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
        const val KEY_SHARE_LEVEL = "share_level"

        const val SHARE_BASIC = "basic"
        const val SHARE_MID = "mid"
        const val SHARE_HIGH = "high"
        const val SHARE_VERY_HIGH = "very_high"

        const val EXTRA_RELAY_URL = "extra_relay_url"
        const val EXTRA_DEVICE_ID = "extra_device_id"
        const val EXTRA_TOKEN = "extra_token"
        const val EXTRA_SHARE_LEVEL = "extra_share_level"
        const val EXTRA_FROM_ACTIVITY = "extra_from_activity"
        const val EXTRA_PROJECTION_RESULT_CODE = "extra_proj_result_code"
        const val EXTRA_PROJECTION_DATA = "extra_proj_data"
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
            svc.safeSend(payload.toString())
        }

        fun sendCallLogEvent(item: JSONObject) {
            val svc = instance ?: return
            val payload = JSONObject().apply {
                put("type", "call_log_event")
                put("item", item)
            }
            svc.safeSend(payload.toString())
        }

        fun sendSmsEvent(item: JSONObject) {
            val svc = instance ?: return
            val payload = JSONObject().apply {
                put("type", "sms_event")
                put("item", item)
            }
            svc.safeSend(payload.toString())
        }

        fun sendActivityEvent(item: JSONObject) {
            val svc = instance ?: return
            val payload = JSONObject().apply {
                put("type", "activity_event")
                put("item", item)
            }
            svc.safeSend(payload.toString())
        }
    }
}
