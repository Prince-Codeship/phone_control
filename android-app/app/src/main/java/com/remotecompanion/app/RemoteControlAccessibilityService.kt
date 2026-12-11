package com.remotecompanion.app

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Context
import android.graphics.Path
import android.util.DisplayMetrics
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent

class RemoteControlAccessibilityService : AccessibilityService() {

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            val pkg = event.packageName?.toString() ?: return
            ActivityMonitor.onAppOpened(this, pkg)
        }
    }

    override fun onInterrupt() {
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    private fun screenSize(): Pair<Float, Float> {
        val metrics = DisplayMetrics()
        val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        @Suppress("DEPRECATION")
        wm.defaultDisplay.getRealMetrics(metrics)
        return metrics.widthPixels.toFloat() to metrics.heightPixels.toFloat()
    }

    fun performTap(normX: Double, normY: Double): Boolean {
        val (w, h) = screenSize()
        val x = (normX.coerceIn(0.0, 1.0) * w).toFloat()
        val y = (normY.coerceIn(0.0, 1.0) * h).toFloat()
        val path = Path().apply { moveTo(x, y) }
        val stroke = GestureDescription.StrokeDescription(path, 0, 50)
        return dispatchGesture(
            GestureDescription.Builder().addStroke(stroke).build(),
            null,
            null
        )
    }

    fun performSwipe(
        normX1: Double,
        normY1: Double,
        normX2: Double,
        normY2: Double,
        durationMs: Long = 280L
    ): Boolean {
        val (w, h) = screenSize()
        val x1 = (normX1.coerceIn(0.0, 1.0) * w).toFloat()
        val y1 = (normY1.coerceIn(0.0, 1.0) * h).toFloat()
        val x2 = (normX2.coerceIn(0.0, 1.0) * w).toFloat()
        val y2 = (normY2.coerceIn(0.0, 1.0) * h).toFloat()
        val path = Path().apply {
            moveTo(x1, y1)
            lineTo(x2, y2)
        }
        val stroke = GestureDescription.StrokeDescription(
            path,
            0,
            durationMs.coerceIn(80L, 1200L)
        )
        return dispatchGesture(
            GestureDescription.Builder().addStroke(stroke).build(),
            null,
            null
        )
    }

    fun performNavAction(action: String): Boolean {
        return when (action) {
            "back" -> performGlobalAction(GLOBAL_ACTION_BACK)
            "home" -> performGlobalAction(GLOBAL_ACTION_HOME)
            "recents" -> performGlobalAction(GLOBAL_ACTION_RECENTS)
            "notifications" -> performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS)
            else -> false
        }
    }

    companion object {
        @Volatile
        private var instance: RemoteControlAccessibilityService? = null

        fun isRunning(): Boolean = instance != null

        fun getInstance(): RemoteControlAccessibilityService? = instance
    }
}
