package com.remotecompanion.app

import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.location.Location
import android.location.LocationManager
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList

object ActivityMonitor {

    private const val PREFS_LOGS = "companion_activity_logs_prefs"
    private const val KEY_LOGS_JSON = "logs_json"
    private const val MAX_LOGS = 300

    private val logs = CopyOnWriteArrayList<JSONObject>()
    private var appContext: Context? = null
    private var receiver: BroadcastReceiver? = null
    private var pkgReceiver: BroadcastReceiver? = null
    private var lastAnchorLocation: Location? = null
    private var lastMovingState: Boolean? = null
    private var lastAppPkg: String = ""
    private var lastAppTime: Long = 0L
    private var lastSimState: String = ""
    private var loadedFromDisk = false

    fun start(context: Context) {
        val ctx = context.applicationContext
        appContext = ctx
        loadFromDiskIfNeeded(ctx)

        if (receiver == null) {
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_ON)
                addAction(Intent.ACTION_SCREEN_OFF)
                addAction(Intent.ACTION_USER_PRESENT)
                addAction(Intent.ACTION_POWER_CONNECTED)
                addAction(Intent.ACTION_POWER_DISCONNECTED)
                addAction(Intent.ACTION_BATTERY_LOW)
                addAction(Intent.ACTION_BATTERY_OKAY)
                addAction(Intent.ACTION_SHUTDOWN)
                addAction(Intent.ACTION_AIRPLANE_MODE_CHANGED)
                addAction(Intent.ACTION_HEADSET_PLUG)
                addAction(LocationManager.PROVIDERS_CHANGED_ACTION)
                addAction("android.intent.action.SIM_STATE_CHANGED")
            }

            val br = object : BroadcastReceiver() {
                override fun onReceive(c: Context?, intent: Intent?) {
                    when (intent?.action) {
                        Intent.ACTION_SCREEN_ON -> log("screen", "Screen turned ON")
                        Intent.ACTION_SCREEN_OFF -> {
                            val km = (c ?: ctx).getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
                            val locked = km?.isKeyguardLocked == true
                            log("screen", if (locked) "Screen turned OFF (Phone locked)" else "Screen turned OFF")
                        }
                        Intent.ACTION_USER_PRESENT -> log("screen", "Phone unlocked by user")
                        Intent.ACTION_POWER_CONNECTED -> log("power", "Charger connected")
                        Intent.ACTION_POWER_DISCONNECTED -> log("power", "Charger disconnected")
                        Intent.ACTION_BATTERY_LOW -> log("power", "Battery is low")
                        Intent.ACTION_BATTERY_OKAY -> log("power", "Battery level recovered")
                        Intent.ACTION_SHUTDOWN -> log("system", "Phone is shutting down")
                        Intent.ACTION_AIRPLANE_MODE_CHANGED -> {
                            val on = intent.getBooleanExtra("state", false)
                            log("network", "Airplane mode turned ${if (on) "ON" else "OFF"}")
                        }
                        Intent.ACTION_HEADSET_PLUG -> {
                            val state = intent.getIntExtra("state", -1)
                            if (state == 1) log("system", "Headset/Audio jack plugged in")
                            else if (state == 0) log("system", "Headset/Audio jack unplugged")
                        }
                        LocationManager.PROVIDERS_CHANGED_ACTION -> {
                            val lm = (c ?: ctx).getSystemService(Context.LOCATION_SERVICE) as? LocationManager
                            val gpsOn = lm?.isProviderEnabled(LocationManager.GPS_PROVIDER) == true
                            log("location", "Location / GPS is now ${if (gpsOn) "ON" else "OFF"}")
                        }
                        "android.intent.action.SIM_STATE_CHANGED" -> {
                            val ss = intent.getStringExtra("ss") ?: ""
                            if (ss.isNotBlank() && ss != lastSimState) {
                                lastSimState = ss
                                log("security", "SIM card state: $ss")
                            }
                        }
                    }
                }
            }
            receiver = br
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ctx.registerReceiver(br, filter, Context.RECEIVER_EXPORTED)
            } else {
                ctx.registerReceiver(br, filter)
            }
        }

        if (pkgReceiver == null) {
            val pkgFilter = IntentFilter().apply {
                addAction(Intent.ACTION_PACKAGE_ADDED)
                addAction(Intent.ACTION_PACKAGE_REMOVED)
                addDataScheme("package")
            }
            val pbr = object : BroadcastReceiver() {
                override fun onReceive(c: Context?, intent: Intent?) {
                    val pkg = intent?.data?.schemeSpecificPart ?: return
                    when (intent.action) {
                        Intent.ACTION_PACKAGE_ADDED -> log("app", "App installed/updated: $pkg")
                        Intent.ACTION_PACKAGE_REMOVED -> log("app", "App uninstalled: $pkg")
                    }
                }
            }
            pkgReceiver = pbr
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ctx.registerReceiver(pbr, pkgFilter, Context.RECEIVER_EXPORTED)
            } else {
                ctx.registerReceiver(pbr, pkgFilter)
            }
        }

        log("system", "Companion monitoring started")
    }

    fun stop(context: Context) {
        val ctx = context.applicationContext
        receiver?.let {
            try { ctx.unregisterReceiver(it) } catch (_: Exception) {}
        }
        receiver = null
        pkgReceiver?.let {
            try { ctx.unregisterReceiver(it) } catch (_: Exception) {}
        }
        pkgReceiver = null
    }

    fun onLocationUpdate(loc: Location) {
        val anchor = lastAnchorLocation
        if (anchor == null) {
            lastAnchorLocation = loc
            return
        }
        val dist = anchor.distanceTo(loc)
        val moving = loc.speed > 0.9f || dist > 20f
        if (moving) {
            lastAnchorLocation = loc
        }
        if (lastMovingState != moving) {
            lastMovingState = moving
            if (moving) {
                log("motion", "User is moving (${"%.1f".format(loc.speed)} m/s)")
            } else {
                log("motion", "User is stationary")
            }
        }
    }

    fun onAppOpened(context: Context, packageName: String) {
        if (packageName.isBlank() ||
            packageName == context.packageName ||
            packageName == "com.android.systemui" ||
            packageName.contains("inputmethod") ||
            packageName.contains("keyboard")
        ) return
        val now = System.currentTimeMillis()
        if (packageName == lastAppPkg && now - lastAppTime < 3_000) return
        lastAppPkg = packageName
        lastAppTime = now

        val label = try {
            val info = context.packageManager.getApplicationInfo(packageName, 0)
            context.packageManager.getApplicationLabel(info).toString()
        } catch (_: Exception) {
            packageName
        }
        log("app", "Opened app: $label ($packageName)")
    }

    fun log(category: String, message: String) {
        val ctx = appContext
        if (ctx != null) loadFromDiskIfNeeded(ctx)

        val item = JSONObject().apply {
            put("id", "${System.currentTimeMillis()}_${logs.size}")
            put("category", category)
            put("message", message)
            put("timestamp", System.currentTimeMillis())
        }
        logs.add(0, item)
        while (logs.size > MAX_LOGS) {
            logs.removeAt(logs.lastIndex)
        }
        ctx?.let { persistToDisk(it) }
        RemoteCompanionService.sendActivityEvent(item)
    }

    private fun loadFromDiskIfNeeded(context: Context) {
        if (loadedFromDisk) return
        loadedFromDisk = true
        try {
            val raw = context.getSharedPreferences(PREFS_LOGS, Context.MODE_PRIVATE)
                .getString(KEY_LOGS_JSON, null) ?: return
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                logs.add(arr.getJSONObject(i))
            }
        } catch (_: Exception) {
        }
    }

    private fun persistToDisk(context: Context) {
        try {
            val arr = JSONArray()
            for (item in logs) {
                arr.put(item)
            }
            context.getSharedPreferences(PREFS_LOGS, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_LOGS_JSON, arr.toString())
                .apply()
        } catch (_: Exception) {
        }
    }

    fun getHistoryJson(): JSONObject {
        val arr = JSONArray()
        for (item in logs) {
            arr.put(item)
        }
        return JSONObject().apply {
            put("type", "activity_logs_history")
            put("items", arr)
        }
    }
}
