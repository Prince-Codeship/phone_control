package com.remotecompanion.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.location.Location
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList

object ActivityMonitor {

    private val logs = CopyOnWriteArrayList<JSONObject>()
    private var receiver: BroadcastReceiver? = null
    private var lastAnchorLocation: Location? = null
    private var lastMovingState: Boolean? = null
    private var lastAppPkg: String = ""
    private var lastAppTime: Long = 0L

    fun start(context: Context) {
        if (receiver != null) return

        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_SCREEN_OFF)
            addAction(Intent.ACTION_USER_PRESENT)
            addAction(Intent.ACTION_POWER_CONNECTED)
            addAction(Intent.ACTION_POWER_DISCONNECTED)
            addAction(Intent.ACTION_SHUTDOWN)
        }

        val br = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                when (intent?.action) {
                    Intent.ACTION_SCREEN_ON -> log("screen", "Screen turned ON")
                    Intent.ACTION_SCREEN_OFF -> log("screen", "Screen turned OFF")
                    Intent.ACTION_USER_PRESENT -> log("screen", "Phone unlocked by user")
                    Intent.ACTION_POWER_CONNECTED -> log("power", "Charger connected")
                    Intent.ACTION_POWER_DISCONNECTED -> log("power", "Charger disconnected")
                    Intent.ACTION_SHUTDOWN -> log("system", "Phone is shutting down")
                }
            }
        }
        receiver = br
        context.registerReceiver(br, filter)
        log("system", "Companion monitoring started")
    }

    fun stop(context: Context) {
        receiver?.let {
            try {
                context.unregisterReceiver(it)
            } catch (_: Exception) {
            }
        }
        receiver = null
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
        if (packageName.isBlank() || packageName == context.packageName) return
        val now = System.currentTimeMillis()
        if (packageName == lastAppPkg && now - lastAppTime < 4_000) return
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
        val item = JSONObject().apply {
            put("id", "${System.currentTimeMillis()}_${logs.size}")
            put("category", category)
            put("message", message)
            put("timestamp", System.currentTimeMillis())
        }
        logs.add(0, item)
        while (logs.size > 200) {
            logs.removeAt(logs.lastIndex)
        }
        RemoteCompanionService.sendActivityEvent(item)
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
