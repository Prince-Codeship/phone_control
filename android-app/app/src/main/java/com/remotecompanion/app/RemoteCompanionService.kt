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
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import javax.crypto.SecretKey

class RemoteCompanionService : Service() {

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    private val realtimeExecutor = Executors.newFixedThreadPool(4)
    private val bulkExecutor = Executors.newFixedThreadPool(2)
    private val mediaExecutor = Executors.newFixedThreadPool(2)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val sendLock = Any()
    private val connectionGen = AtomicLong(0)
    private var wakeLock: PowerManager.WakeLock? = null
    private var cameraMicManager: CameraMicManager? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    @Volatile
    private var webSocket: WebSocket? = null
    @Volatile
    private var isWsConnected = false
    @Volatile
    private var reconnectScheduled = false
    private var reconnectDelayMs = 2_000L
    @Volatile
    private var shouldRun = false
    private var relayUrl = ""
    private var deviceId = ""
    private var token = ""
    private var activeConfigKey = ""
    private var relayAuthToken = ""
    @Volatile
    private var e2eeKey: SecretKey? = null
    private var cachedKeySeed: String = ""
    private var shareLevel = SHARE_BASIC
    @Volatile
    private var screenStreaming = false
    private val moduleHealth = ConcurrentHashMap<String, JSONObject>()
    private val offlineQueue = ConcurrentLinkedQueue<String>()

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (intent?.action == ACTION_STOP) {
            prefs.edit().putBoolean(KEY_SERVICE_ENABLED, false).apply()
            ServiceHealthWorker.cancel(this)
            shouldRun = false
            isRunning = false
            stopSelf()
            return START_NOT_STICKY
        }

        val nextRelayUrl = intent?.getStringExtra(EXTRA_RELAY_URL)
            ?: prefs.getString(KEY_RELAY_URL, "") ?: ""
        val nextDeviceId = intent?.getStringExtra(EXTRA_DEVICE_ID)
            ?: prefs.getString(KEY_DEVICE_ID, "phone-gdv3z4ps1lzqbvophfuxxkic") ?: "phone-gdv3z4ps1lzqbvophfuxxkic"
        val nextToken = intent?.getStringExtra(EXTRA_TOKEN)
            ?: prefs.getString(KEY_TOKEN, "") ?: ""
        var nextShareLevel = intent?.getStringExtra(EXTRA_SHARE_LEVEL)
            ?: prefs.getString(KEY_SHARE_LEVEL, SHARE_BASIC) ?: SHARE_BASIC

        if (nextRelayUrl.isBlank() || nextToken.isBlank()) {
            stopSelf()
            return START_NOT_STICKY
        }

        if (nextShareLevel != SHARE_BASIC && nextShareLevel != SHARE_MID) {
            nextShareLevel = SHARE_BASIC
        }

        val nextConfigKey = "$nextRelayUrl|$nextDeviceId|$nextToken|$nextShareLevel"
        if (isRunning && shouldRun && activeConfigKey == nextConfigKey && webSocket != null) {
            createNotificationChannel()
            startForegroundSafely(buildNotification(currentStatus))
            return START_STICKY
        }

        relayUrl = nextRelayUrl
        deviceId = nextDeviceId
        token = nextToken
        shareLevel = nextShareLevel
        activeConfigKey = nextConfigKey

        prefs.edit()
            .putBoolean(KEY_SERVICE_ENABLED, true)
            .putString(KEY_SHARE_LEVEL, shareLevel)
            .apply()

        createNotificationChannel()
        val notification = buildNotification("Connecting ($shareLevel)...")
        startForegroundSafely(notification)

        shouldRun = true
        isRunning = true
        instance = this
        try { ServiceHealthWorker.schedule(this) } catch (_: Throwable) {}
        try { acquireWakeLock() } catch (_: Throwable) {}
        try { ActivityMonitor.start(this) } catch (_: Throwable) {}
        try { LocationHandler.startContinuousUpdates(this) } catch (_: Throwable) {}
        try {
            CallLogHandler.registerObserver(this) { item ->
                sendCallLogEvent(item)
                val who = item.optString("name").ifBlank { item.optString("number") }
                val cType = item.optString("callType")
                ActivityMonitor.log("call", "Call ($cType): $who")
            }
        } catch (_: Throwable) {}
        try {
            StorageGalleryHandler.registerMediaObserver(this) { item ->
                val payload = JSONObject().apply {
                    put("type", "gallery_new_item")
                    put("item", item)
                }
                val itemId = item.optString("id", System.currentTimeMillis().toString())
                safeSend(payload.toString(), vaultKey = "gallery_new_item:$itemId")
                ActivityMonitor.log("gallery", "New media: ${item.optString("name")}")
            }
        } catch (_: Throwable) {}
        registerNetworkHealCallback()
        startWatchdog()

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
                if (errMsg.contains("Camera", ignoreCase = true)) {
                    recordModuleHealth("camera", "broken", errMsg)
                } else if (errMsg.contains("Mic", ignoreCase = true)) {
                    recordModuleHealth("mic", "broken", errMsg)
                }
                val err = JSONObject().apply {
                    put("type", "error")
                    put("message", errMsg)
                }
                safeSend(err.toString())
            },
            onSpeakerStatus = { playing ->
                val state = JSONObject().apply {
                    put("type", "speaker_state")
                    put("active", playing)
                }
                safeSend(state.toString())
            }
        )

        val seed = "$token|$deviceId"
        if (cachedKeySeed == seed && e2eeKey != null && relayAuthToken.isNotEmpty()) {
            connectWebSocket()
        } else {
            realtimeExecutor.execute {
                try {
                    relayAuthToken = E2eeCrypto.deriveRelayAuthToken(token)
                    e2eeKey = E2eeCrypto.deriveAesKey(token, deviceId)
                    cachedKeySeed = seed
                    mainHandler.post { connectWebSocket() }
                } catch (_: Throwable) {
                    scheduleReconnect("Key derivation failed")
                }
            }
        }
        return START_STICKY
    }

    private fun startForegroundSafely(notification: Notification) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification)
            return
        }
        val hasLocPerm = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED || ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED

        var fgsType = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && hasLocPerm) {
            fgsType = fgsType or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && shareLevel == SHARE_MID) {
            val hasCam = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
            val hasMic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            if (hasCam) fgsType = fgsType or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
            if (hasMic) fgsType = fgsType or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        }

        try {
            startForeground(NOTIFICATION_ID, notification, fgsType)
            if (shareLevel == SHARE_MID) {
                recordModuleHealth("camera", "ok", "")
                recordModuleHealth("mic", "ok", "")
            }
        } catch (_: Throwable) {
            // Keep shareLevel as-is; fall back FGS types and report restricted modules as broken
            val locOnlyType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && hasLocPerm) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            } else {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            }
            try {
                startForeground(NOTIFICATION_ID, notification, locOnlyType)
                if (shareLevel == SHARE_MID) {
                    recordModuleHealth("camera", "broken", "OS blocked background camera FGS on restart")
                    recordModuleHealth("mic", "broken", "OS blocked background mic FGS on restart")
                }
            } catch (_: Throwable) {
                try {
                    startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
                } catch (_: Throwable) {
                    startForeground(NOTIFICATION_ID, notification)
                }
                if (hasLocPerm) {
                    recordModuleHealth("location", "broken", "OS blocked background location FGS on restart")
                }
                if (shareLevel == SHARE_MID) {
                    recordModuleHealth("camera", "broken", "OS blocked background camera FGS on restart")
                    recordModuleHealth("mic", "broken", "OS blocked background mic FGS on restart")
                }
            }
        }
    }

    @Volatile
    private var lastDbPushMs: Long = 0L

    private fun pushDbSyncOnConnect() {
        val now = System.currentTimeMillis()
        if (now - lastDbPushMs < 60_000L) return
        lastDbPushMs = now
        bulkExecutor.execute {
            try {
                if (!shouldRun || !isWsConnected) return@execute
                val contacts = ExtrasHandler.getContacts(this)
                if (contacts.optString("type") == "contacts_list") {
                    safeSend(contacts.toString(), vaultKey = "contacts_list")
                }
                val calls = CallLogHandler.getCallLogs(this)
                if (calls.optString("type") == "call_logs_history") {
                    safeSend(calls.toString(), vaultKey = "calls_history")
                }
                val gallery = StorageGalleryHandler.listGallery(this, 100)
                if (gallery.optString("type") == "gallery_list") {
                    safeSend(gallery.toString(), vaultKey = "gallery_list")
                    val items = gallery.optJSONArray("items")
                    if (items != null) {
                        val thumbLimit = minOf(items.length(), 30)
                        for (i in 0 until thumbLimit) {
                            if (!shouldRun || !isWsConnected) break
                            val id = items.optJSONObject(i)?.optString("id").orEmpty()
                            if (id.isNotEmpty()) {
                                val thumb = StorageGalleryHandler.getMediaThumbnail(this, id)
                                if (thumb.optString("type") == "media_data") {
                                    safeSend(thumb.toString(), vaultKey = "gallery_thumb:$id")
                                }
                            }
                        }
                    }
                }
            } catch (_: Throwable) {
            }
        }
    }

    private fun safeSend(
        text: String,
        isMediaFrame: Boolean = false,
        encrypt: Boolean = true,
        vaultKey: String? = null
    ) {
        val outbound = if (encrypt) {
            val key = e2eeKey ?: return
            try {
                E2eeCrypto.encryptEnvelope(text, key, vaultKey)
            } catch (_: Throwable) {
                return
            }
        } else {
            text
        }
        synchronized(sendLock) {
            val ws = webSocket
            if (ws == null || !isWsConnected) {
                if (encrypt && !isMediaFrame) {
                    while (offlineQueue.size >= 150) offlineQueue.poll()
                    offlineQueue.offer(outbound)
                }
                return
            }
            if (isMediaFrame && ws.queueSize() > 256 * 1024) return
            try {
                if (!ws.send(outbound) && encrypt && !isMediaFrame) {
                    while (offlineQueue.size >= 150) offlineQueue.poll()
                    offlineQueue.offer(outbound)
                }
            } catch (_: Exception) {
                if (encrypt && !isMediaFrame) {
                    while (offlineQueue.size >= 150) offlineQueue.poll()
                    offlineQueue.offer(outbound)
                }
            }
        }
    }

    private fun flushOfflineQueue() {
        synchronized(sendLock) {
            val ws = webSocket ?: return
            if (!isWsConnected) return
            while (offlineQueue.isNotEmpty() && ws.queueSize() < 256 * 1024) {
                val item = offlineQueue.poll() ?: break
                try {
                    ws.send(item)
                } catch (_: Exception) {
                    break
                }
            }
        }
    }

    private fun registerNetworkHealCallback() {
        if (networkCallback != null) return
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val req = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()
            val cb = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                    val caps = cm?.getNetworkCapabilities(network)
                    val kind = when {
                        caps?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true -> "Wi-Fi"
                        caps?.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) == true -> "Cellular"
                        else -> "Internet"
                    }
                    ActivityMonitor.log("network", "Network connected ($kind)")
                    if (shouldRun && !isWsConnected) {
                        reconnectDelayMs = 2_000L
                        mainHandler.post { connectWebSocket() }
                    }
                }

                override fun onLost(network: Network) {
                    ActivityMonitor.log("network", "Network lost")
                    if (shouldRun) {
                        isWsConnected = false
                        scheduleReconnect("Network lost — waiting")
                    }
                }
            }
            networkCallback = cb
            cm.registerNetworkCallback(req, cb)
        } catch (_: Throwable) {
        }
    }

    private fun unregisterNetworkHealCallback() {
        val cb = networkCallback ?: return
        networkCallback = null
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            cm.unregisterNetworkCallback(cb)
        } catch (_: Throwable) {
        }
    }

    private val watchdogRunnable = object : Runnable {
        override fun run() {
            if (!shouldRun) return
            if (!isWsConnected && !reconnectScheduled) {
                connectWebSocket()
            }
            mainHandler.postDelayed(this, 25_000)
        }
    }

    private fun startWatchdog() {
        mainHandler.removeCallbacks(watchdogRunnable)
        mainHandler.postDelayed(watchdogRunnable, 25_000)
    }

    private val reconnectRunnable = Runnable {
        connectWebSocket()
    }

    private fun connectWebSocket() {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            mainHandler.post { connectWebSocket() }
            return
        }
        if (!shouldRun) return
        mainHandler.removeCallbacks(reconnectRunnable)
        reconnectScheduled = false
        isWsConnected = false
        val gen = connectionGen.incrementAndGet()
        val prev: WebSocket?
        synchronized(sendLock) {
            prev = webSocket
            webSocket = null
        }
        try {
            prev?.close(1000, "Reconnecting")
        } catch (_: Throwable) {
        }

        val request = try {
            Request.Builder().url(relayUrl).build()
        } catch (t: Throwable) {
            scheduleReconnect("Invalid URL: ${t.message}")
            return
        }

        val createdWs = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                if (connectionGen.get() != gen) {
                    ws.close(1000, "Stale")
                    return
                }
                synchronized(sendLock) {
                    webSocket = ws
                    isWsConnected = true
                }
                reconnectDelayMs = 2_000L
                val auth = JSONObject().apply {
                    put("type", "auth")
                    put("role", "device")
                    put("deviceId", deviceId)
                    put("token", relayAuthToken)
                }
                safeSend(auth.toString(), encrypt = false)
                updateStatus("Connected ($shareLevel • E2EE) • $deviceId")
            }

            override fun onMessage(ws: WebSocket, text: String) {
                if (connectionGen.get() != gen) return
                val isMedia = text.contains("list_gallery") ||
                    text.contains("get_media_") ||
                    text.contains("download_file") ||
                    text.contains("upload_file") ||
                    text.contains("list_files")
                val isBulk = text.contains("get_contacts") ||
                    text.contains("get_apps") ||
                    text.contains("get_sms") ||
                    text.contains("get_call_logs") ||
                    text.contains("get_calendar") ||
                    text.contains("get_notifications") ||
                    text.contains("get_activity_logs")
                val pool = when {
                    isMedia -> mediaExecutor
                    isBulk -> bulkExecutor
                    else -> realtimeExecutor
                }
                try {
                    pool.execute { handleCommand(text) }
                } catch (_: Throwable) {
                }
            }

            override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                if (connectionGen.get() != gen) return
                isWsConnected = false
                scheduleReconnect("Disconnected ($code)")
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                if (connectionGen.get() != gen) return
                isWsConnected = false
                scheduleReconnect("Reconnecting (${t.message ?: "network"})")
            }
        })
        synchronized(sendLock) {
            if (connectionGen.get() == gen && webSocket == null) {
                webSocket = createdWs
            }
        }
    }

    private fun scheduleReconnect(status: String) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            mainHandler.post { scheduleReconnect(status) }
            return
        }
        updateStatus(status)
        if (!shouldRun || reconnectScheduled) return
        reconnectScheduled = true
        val delay = reconnectDelayMs
        reconnectDelayMs = (reconnectDelayMs * 2).coerceAtMost(15_000L)
        mainHandler.removeCallbacks(reconnectRunnable)
        mainHandler.postDelayed(reconnectRunnable, delay)
    }

    private fun handleCommand(raw: String) {
        val outer = try {
            JSONObject(raw)
        } catch (_: Exception) {
            return
        }

        val msg: JSONObject = if (outer.optString("type") == "e2ee") {
            val key = e2eeKey ?: return
            val plain = E2eeCrypto.decryptEnvelope(
                outer.optString("iv"),
                outer.optString("ct"),
                key
            ) ?: return
            try {
                JSONObject(plain)
            } catch (_: Exception) {
                return
            }
        } else {
            outer
        }

        val type = msg.optString("type")
        val requestId = msg.optString("requestId", "")

        val reply: JSONObject? = try {
            when (type) {
                "auth_ok" -> {
                    flushOfflineQueue()
                    if (moduleHealth.isNotEmpty()) {
                        safeSend(getModuleHealthJson().toString())
                    }
                    pushDbSyncOnConnect()
                    ExtrasHandler.getDeviceStatus(this, shareLevel)
                }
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
                "speak_warning" -> ExtrasHandler.speakWarning(this, msg.optString("text"))
                "start_torch_blink" -> ExtrasHandler.startTorchBlink(this)
                "stop_torch_blink" -> ExtrasHandler.stopTorchBlink(this)
                "lock_phone" -> {
                    val (ok, detail) = CompanionDeviceAdminReceiver.lockPhoneNow(this)
                    if (ok) {
                        JSONObject().apply {
                            put("type", "lock_state")
                            put("locked", true)
                            put("method", detail)
                        }
                    } else {
                        JSONObject().apply {
                            put("type", "error")
                            put("message", detail)
                        }
                    }
                }
                "set_clipboard" -> ExtrasHandler.setClipboard(this, msg.optString("text"))
                "open_url" -> ExtrasHandler.openUrl(this, msg.optString("url"))
                "get_activity_logs" -> ActivityMonitor.getHistoryJson()
                "get_module_health" -> getModuleHealthJson()
                "start_screen" -> handleStartScreen()
                "stop_screen" -> {
                    stopScreenSnapshots()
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
                "speaker_chunk" -> {
                    cameraMicManager?.playSpeakerChunk(
                        msg.optString("dataBase64", ""),
                        msg.optInt("sampleRate", 16000)
                    )
                    null
                }
                "stop_speaker" -> {
                    cameraMicManager?.stopSpeaker()
                    null
                }
                else -> null
            }
        } catch (t: Throwable) {
            JSONObject().apply {
                put("type", "error")
                put("message", "Command '$type' failed: ${t.message ?: t.javaClass.simpleName}")
            }
        }

        if (reply != null) {
            val moduleName = moduleForCommand(type)
            if (moduleName != null) {
                val replyType = reply.optString("type")
                if (replyType == "error") {
                    recordModuleHealth(moduleName, "broken", reply.optString("message", "Unknown error"))
                } else {
                    recordModuleHealth(moduleName, "ok", "")
                }
            }
            if (requestId.isNotEmpty()) reply.put("requestId", requestId)
            val vKey = when (reply.optString("type")) {
                "contacts_list" -> "contacts_list"
                "call_logs_history" -> "calls_history"
                "gallery_list" -> "gallery_list"
                "media_data" -> if (reply.optString("kind") == "thumb") {
                    "gallery_thumb:${reply.optString("id")}"
                } else null
                else -> null
            }
            safeSend(reply.toString(), vaultKey = vKey)
        }
    }

    private fun moduleForCommand(type: String): String? = when (type) {
        "list_files", "download_file", "upload_file" -> "storage"
        "list_gallery", "get_media_thumb", "get_media_full" -> "gallery"
        "get_notifications" -> "notifications"
        "get_location" -> "location"
        "get_call_logs" -> "calls"
        "get_sms", "send_sms" -> "sms"
        "get_contacts" -> "contacts"
        "get_calendar" -> "calendar"
        "get_apps" -> "apps"
        "start_camera" -> "camera"
        "start_mic" -> "mic"
        "start_screen" -> "screen"
        else -> null
    }

    private fun recordModuleHealth(module: String, status: String, errorMsg: String) {
        val prevStatus = moduleHealth[module]?.optString("status")
        val entry = JSONObject().apply {
            put("status", status)
            put("error", errorMsg)
            put("updatedAt", System.currentTimeMillis())
        }
        moduleHealth[module] = entry
        if (prevStatus != status || status == "broken") {
            safeSend(getModuleHealthJson().toString())
        }
    }

    private fun getModuleHealthJson(): JSONObject {
        val mapObj = JSONObject()
        for ((k, v) in moduleHealth) {
            mapObj.put(k, v)
        }
        return JSONObject().apply {
            put("type", "module_health")
            put("modules", mapObj)
        }
    }

    private val screenSnapshotRunnable = object : Runnable {
        override fun run() {
            if (!shouldRun || !screenStreaming || shareLevel != SHARE_MID) return
            val svc = ScreenSnapshotAccessibilityService.getInstance()
            if (svc != null && isWsConnected) {
                svc.captureSnapshotBase64(
                    onResult = { b64, w, h ->
                        val frame = JSONObject().apply {
                            put("type", "screen_frame")
                            put("dataBase64", b64)
                            put("width", w)
                            put("height", h)
                        }
                        safeSend(frame.toString(), isMediaFrame = true)
                        recordModuleHealth("screen", "ok", "")
                    },
                    onError = { err ->
                        recordModuleHealth("screen", "broken", err)
                    }
                )
            }
            mainHandler.postDelayed(this, 1100)
        }
    }

    private fun startScreenSnapshots() {
        screenStreaming = true
        mainHandler.removeCallbacks(screenSnapshotRunnable)
        mainHandler.postDelayed(screenSnapshotRunnable, 200)
    }

    private fun stopScreenSnapshots() {
        screenStreaming = false
        mainHandler.removeCallbacks(screenSnapshotRunnable)
    }

    private fun handleStartScreen(): JSONObject {
        if (shareLevel != SHARE_MID) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "Screen snapshots require Mid mode on phone")
            }
        }
        if (!ScreenSnapshotAccessibilityService.isRunning()) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "Enable Companion Screen Snapshots in Accessibility Settings")
            }
        }
        startScreenSnapshots()
        return JSONObject().apply {
            put("type", "screen_state")
            put("active", true)
        }
    }

    private fun handleStartCamera(facing: String): JSONObject {
        if (shareLevel == SHARE_BASIC) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "Camera streaming requires Full (Mid) level on phone")
            }
        }
        startForegroundSafely(buildNotification(currentStatus))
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
                put("message", "Microphone streaming requires Full (Mid) level on phone")
            }
        }
        startForegroundSafely(buildNotification(currentStatus))
        cameraMicManager?.startMic()
        ActivityMonitor.log("mic", "Microphone stream started")
        return JSONObject().apply {
            put("type", "mic_state")
            put("active", true)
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
            .setContentTitle("Companion Active")
            .setContentText(statusText)
            .setSmallIcon(R.drawable.ic_notification)
            .setOngoing(true)
            .setContentIntent(openIntent)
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
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
            val batteryExempt = pm?.isIgnoringBatteryOptimizations(packageName) == true
            val canOverlay = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Settings.canDrawOverlays(this)
            } else false
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || batteryExempt || canOverlay) {
                ServiceHealthWorker.scheduleRestartAlarm(applicationContext, 1_500L)
            }
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val keepAlive = prefs.getBoolean(KEY_SERVICE_ENABLED, false)
        shouldRun = false
        isRunning = false
        isWsConnected = false
        stopScreenSnapshots()
        instance = null
        currentStatus = "Stopped"
        unregisterNetworkHealCallback()
        try { cameraMicManager?.stopAll() } catch (_: Throwable) {}
        cameraMicManager = null
        try { ActivityMonitor.stop(this) } catch (_: Throwable) {}
        try { LocationHandler.stopContinuousUpdates(this) } catch (_: Throwable) {}
        try { CallLogHandler.unregisterObserver(this) } catch (_: Throwable) {}
        try { StorageGalleryHandler.unregisterMediaObserver(this) } catch (_: Throwable) {}
        try { ExtrasHandler.stopRing() } catch (_: Throwable) {}
        try { ExtrasHandler.stopTts() } catch (_: Throwable) {}
        try { ExtrasHandler.stopTorchBlink(this) } catch (_: Throwable) {}
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {
        }
        wakeLock = null
        mainHandler.removeCallbacksAndMessages(null)
        try { webSocket?.close(1000, "Service stopped") } catch (_: Throwable) {}
        realtimeExecutor.shutdownNow()
        bulkExecutor.shutdownNow()
        mediaExecutor.shutdownNow()
        if (keepAlive) {
            ServiceHealthWorker.scheduleRestartAlarm(applicationContext, 3_000L)
        }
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

        const val EXTRA_RELAY_URL = "extra_relay_url"
        const val EXTRA_DEVICE_ID = "extra_device_id"
        const val EXTRA_TOKEN = "extra_token"
        const val EXTRA_SHARE_LEVEL = "extra_share_level"
        const val EXTRA_FROM_ACTIVITY = "extra_from_activity"
        const val ACTION_STOP = "com.remotecompanion.app.STOP"

        private const val CHANNEL_ID = "remote_companion_channel"
        private const val NOTIFICATION_ID = 1001

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        var currentStatus: String = "Stopped"
            private set

        @Volatile
        private var instance: RemoteCompanionService? = null

        @Volatile
        private var lastIntruderCaptureMs: Long = 0L

        fun triggerIntruderPhoto(context: Context) {
            val now = System.currentTimeMillis()
            if (now - lastIntruderCaptureMs < 4_000L) return
            lastIntruderCaptureMs = now

            val svc = instance ?: return
            svc.mainHandler.post {
                try {
                    svc.startForegroundSafely(svc.buildNotification(currentStatus))
                } catch (_: Throwable) {
                }
                svc.cameraMicManager?.captureSingleFrontPhoto(
                    onCaptured = { b64 ->
                        val payload = JSONObject().apply {
                            put("type", "intruder_photo")
                            put("dataBase64", b64)
                            put("timestamp", System.currentTimeMillis())
                        }
                        svc.safeSend(payload.toString())
                        ActivityMonitor.log("security", "Intruder selfie captured and queued/sent")
                    },
                    onFailed = { msg ->
                        ActivityMonitor.log("security", "Intruder selfie skipped: $msg")
                    }
                )
            }
        }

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
            val callId = item.optString("id", System.currentTimeMillis().toString())
            svc.safeSend(payload.toString(), vaultKey = "calls_event:$callId")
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
