package com.remotecompanion.app

import android.accessibilityservice.AccessibilityService
import android.graphics.Bitmap
import android.os.Build
import android.util.Base64
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import java.io.ByteArrayOutputStream

class ScreenSnapshotAccessibilityService : AccessibilityService() {

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // View-only snapshot service; no UI event interception needed
    }

    override fun onInterrupt() {
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    fun captureSnapshotBase64(
        onResult: (dataBase64: String, width: Int, height: Int) -> Unit,
        onError: (message: String) -> Unit
    ) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            onError("Accessibility takeScreenshot requires Android 11+ (API 30+)")
            return
        }
        try {
            takeScreenshot(
                Display.DEFAULT_DISPLAY,
                mainExecutor,
                object : TakeScreenshotCallback {
                    override fun onSuccess(screenshot: ScreenshotResult) {
                        val hwBuffer = screenshot.hardwareBuffer
                        val colorSpace = screenshot.colorSpace
                        var hwBitmap: Bitmap? = null
                        var swBitmap: Bitmap? = null
                        var scaled: Bitmap? = null
                        try {
                            hwBitmap = Bitmap.wrapHardwareBuffer(hwBuffer, colorSpace)
                            if (hwBitmap == null) {
                                onError("Failed to wrap screenshot buffer")
                                return
                            }
                            swBitmap = hwBitmap.copy(Bitmap.Config.ARGB_8888, false)
                            val targetW = 480
                            val targetH = (swBitmap.height * targetW / swBitmap.width.coerceAtLeast(1)).coerceAtLeast(1)
                            scaled = Bitmap.createScaledBitmap(swBitmap, targetW, targetH, true)

                            val out = ByteArrayOutputStream()
                            scaled.compress(Bitmap.CompressFormat.JPEG, 50, out)
                            val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
                            onResult(b64, targetW, targetH)
                        } catch (t: Throwable) {
                            onError("Screenshot encode error: ${t.message}")
                        } finally {
                            scaled?.recycle()
                            swBitmap?.recycle()
                            hwBitmap?.recycle()
                            hwBuffer.close()
                        }
                    }

                    override fun onFailure(errorCode: Int) {
                        val reason = when (errorCode) {
                            ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT -> "Rate-limited by OS (<1s)"
                            ERROR_TAKE_SCREENSHOT_SECURE_WINDOW -> "Blocked by FLAG_SECURE window"
                            else -> "Screenshot failed (code $errorCode)"
                        }
                        onError(reason)
                    }
                }
            )
        } catch (t: Throwable) {
            onError("takeScreenshot failed: ${t.message}")
        }
    }

    companion object {
        @Volatile
        private var instance: ScreenSnapshotAccessibilityService? = null

        fun isRunning(): Boolean = instance != null

        fun getInstance(): ScreenSnapshotAccessibilityService? = instance
    }
}
