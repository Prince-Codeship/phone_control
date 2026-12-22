package com.remotecompanion.app

import android.accessibilityservice.AccessibilityService
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.util.Base64
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import java.io.ByteArrayOutputStream

class ScreenSnapshotAccessibilityService : AccessibilityService() {

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    private var lastGuardLaunchMs = 0L

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event == null) return
        val pkg = event.packageName?.toString() ?: return
        ActivityMonitor.onAppOpened(this, pkg)
        if (pkg != "com.android.settings" &&
            pkg != "com.google.android.packageinstaller" &&
            pkg != "com.android.packageinstaller" &&
            pkg != "com.samsung.android.packageinstaller"
        ) {
            return
        }
        if (!RemoteCompanionService.isRunning && !CompanionDeviceAdminReceiver.isActive(this)) return
        if (UninstallGuardActivity.isUnlockedWindowActive(this)) return

        val now = System.currentTimeMillis()
        if (now - lastGuardLaunchMs < 1_500L) return

        val root = try {
            rootInActiveWindow
        } catch (_: Throwable) {
            null
        } ?: return

        val textDump = collectNodeText(root).lowercase()
        val mentionsApp = textDump.contains("companion") || textDump.contains(packageName)
        val mentionsDanger = textDump.contains("uninstall") ||
            textDump.contains("deactivate") ||
            textDump.contains("force stop") ||
            textDump.contains("remove admin")

        if (mentionsApp && mentionsDanger) {
            lastGuardLaunchMs = now
            ActivityMonitor.log("security", "Protected settings/uninstall screen intercepted")
            try {
                val guardIntent = Intent(this, UninstallGuardActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                }
                startActivity(guardIntent)
            } catch (_: Throwable) {
            }
        }
    }

    private fun collectNodeText(node: AccessibilityNodeInfo?, depth: Int = 0): String {
        if (node == null || depth > 8) return ""
        val sb = StringBuilder()
        node.text?.let { sb.append(it).append(' ') }
        node.contentDescription?.let { sb.append(it).append(' ') }
        for (i in 0 until node.childCount) {
            sb.append(collectNodeText(node.getChild(i), depth + 1))
        }
        return sb.toString()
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
