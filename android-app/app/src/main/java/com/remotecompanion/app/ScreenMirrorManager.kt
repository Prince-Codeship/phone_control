package com.remotecompanion.app

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Handler
import android.os.HandlerThread
import android.util.Base64
import android.util.DisplayMetrics
import android.view.WindowManager
import java.io.ByteArrayOutputStream

class ScreenMirrorManager(
    private val context: Context,
    private val onFrame: (dataBase64: String, width: Int, height: Int) -> Unit
) {
    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private var handlerThread: HandlerThread? = null
    private var lastFrameMs = 0L

    @Volatile
    var isStreaming = false
        private set

    fun setStreaming(enabled: Boolean) {
        isStreaming = enabled
    }

    fun start(resultCode: Int, data: Intent) {
        stop()

        val metrics = DisplayMetrics()
        val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        @Suppress("DEPRECATION")
        wm.defaultDisplay.getRealMetrics(metrics)

        val srcWidth = metrics.widthPixels.coerceAtLeast(1)
        val srcHeight = metrics.heightPixels.coerceAtLeast(1)
        val targetWidth = 420
        val targetHeight = (srcHeight * targetWidth / srcWidth).coerceAtLeast(1)
        val density = metrics.densityDpi

        val mpm = context.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val projection = mpm.getMediaProjection(resultCode, data) ?: return
        mediaProjection = projection
        isStreaming = true

        val thread = HandlerThread("ScreenMirrorThread").apply { start() }
        handlerThread = thread
        val handler = Handler(thread.looper)

        projection.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                stop()
            }
        }, handler)

        val reader = ImageReader.newInstance(targetWidth, targetHeight, PixelFormat.RGBA_8888, 2)
        imageReader = reader

        reader.setOnImageAvailableListener({ r ->
            val image = r.acquireLatestImage() ?: return@setOnImageAvailableListener
            try {
                if (!isStreaming) return@setOnImageAvailableListener
                val now = System.currentTimeMillis()
                if (now - lastFrameMs < 100) { // ~10 FPS stable rate to prevent broken pipe on mobile/cloud relays
                    return@setOnImageAvailableListener
                }
                lastFrameMs = now

                val plane = image.planes[0]
                val buffer = plane.buffer
                val pixelStride = plane.pixelStride
                val rowStride = plane.rowStride
                val rowPadding = rowStride - pixelStride * targetWidth

                val bitmap = Bitmap.createBitmap(
                    targetWidth + rowPadding / pixelStride,
                    targetHeight,
                    Bitmap.Config.ARGB_8888
                )
                bitmap.copyPixelsFromBuffer(buffer)
                val cropped = Bitmap.createBitmap(bitmap, 0, 0, targetWidth, targetHeight)
                if (cropped !== bitmap) bitmap.recycle()

                val out = ByteArrayOutputStream()
                cropped.compress(Bitmap.CompressFormat.JPEG, 45, out)
                cropped.recycle()

                val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
                onFrame(b64, targetWidth, targetHeight)
            } catch (_: Exception) {
            } finally {
                image.close()
            }
        }, handler)

        virtualDisplay = projection.createVirtualDisplay(
            "CompanionMirror",
            targetWidth,
            targetHeight,
            density,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            reader.surface,
            null,
            handler
        )
    }

    fun stop() {
        isStreaming = false
        try {
            virtualDisplay?.release()
        } catch (_: Exception) {
        }
        virtualDisplay = null

        try {
            imageReader?.close()
        } catch (_: Exception) {
        }
        imageReader = null

        try {
            mediaProjection?.stop()
        } catch (_: Exception) {
        }
        mediaProjection = null

        try {
            handlerThread?.quitSafely()
        } catch (_: Exception) {
        }
        handlerThread = null
    }
}
