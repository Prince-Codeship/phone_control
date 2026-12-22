package com.remotecompanion.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.ImageReader
import android.media.MediaRecorder
import android.os.Handler
import android.os.HandlerThread
import android.util.Base64
import androidx.core.content.ContextCompat
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class CameraMicManager(
    private val context: Context,
    private val onCameraFrame: (dataBase64: String, facing: String) -> Unit,
    private val onMicChunk: (dataBase64: String, sampleRate: Int) -> Unit,
    private val onError: (message: String) -> Unit,
    private val onSpeakerStatus: ((playing: Boolean) -> Unit)? = null
) {
    private var cameraDevice: CameraDevice? = null
    private var captureSession: CameraCaptureSession? = null
    private var imageReader: ImageReader? = null
    private var cameraThread: HandlerThread? = null
    private var lastFrameMs = 0L
    private var currentFacing = "back"
    @Volatile
    var isCameraActive = false
        private set

    private var audioRecord: AudioRecord? = null
    private var micThread: Thread? = null
    @Volatile
    var isMicActive = false
        private set

    private var audioTrack: AudioTrack? = null
    private var speakerSampleRate = 0
    private var speakerUsage = -1
    private var lastSpeakerAckMs = 0L
    private val speakerExecutor = Executors.newSingleThreadExecutor()

    @SuppressLint("MissingPermission")
    fun startCamera(facing: String = "back") {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA)
            != PackageManager.PERMISSION_GRANTED
        ) {
            onError("Camera permission not granted on phone")
            return
        }

        stopCamera()
        currentFacing = facing

        val cm = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        val targetLens = if (facing == "front") {
            CameraCharacteristics.LENS_FACING_FRONT
        } else {
            CameraCharacteristics.LENS_FACING_BACK
        }

        val cameraId = cm.cameraIdList.firstOrNull { id ->
            cm.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING) == targetLens
        } ?: cm.cameraIdList.firstOrNull()

        if (cameraId == null) {
            onError("No camera available on device")
            return
        }

        val thread = HandlerThread("CompanionCameraThread").apply { start() }
        cameraThread = thread
        val handler = Handler(thread.looper)

        val reader = ImageReader.newInstance(480, 360, ImageFormat.JPEG, 2)
        imageReader = reader
        reader.setOnImageAvailableListener({ r ->
            val img = r.acquireLatestImage() ?: return@setOnImageAvailableListener
            try {
                val now = System.currentTimeMillis()
                if (now - lastFrameMs < 200) return@setOnImageAvailableListener
                lastFrameMs = now

                val buf = img.planes[0].buffer
                val bytes = ByteArray(buf.remaining())
                buf.get(bytes)
                val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                onCameraFrame(b64, currentFacing)
            } catch (_: Exception) {
            } finally {
                img.close()
            }
        }, handler)

        try {
            cm.openCamera(cameraId, object : CameraDevice.StateCallback() {
                override fun onOpened(device: CameraDevice) {
                    cameraDevice = device
                    isCameraActive = true
                    try {
                        val req = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                            addTarget(reader.surface)
                            set(CaptureRequest.JPEG_QUALITY, 55.toByte())
                        }
                        @Suppress("DEPRECATION")
                        device.createCaptureSession(
                            listOf(reader.surface),
                            object : CameraCaptureSession.StateCallback() {
                                override fun onConfigured(session: CameraCaptureSession) {
                                    captureSession = session
                                    try {
                                        session.setRepeatingRequest(req.build(), null, handler)
                                    } catch (e: Exception) {
                                        onError("Camera capture failed: ${e.message}")
                                    }
                                }

                                override fun onConfigureFailed(session: CameraCaptureSession) {
                                    onError("Camera session configuration failed")
                                }
                            },
                            handler
                        )
                    } catch (e: Exception) {
                        onError("Camera preview error: ${e.message}")
                    }
                }

                override fun onDisconnected(device: CameraDevice) {
                    stopCamera()
                }

                override fun onError(device: CameraDevice, error: Int) {
                    stopCamera()
                    val reason = when (error) {
                        CameraDevice.StateCallback.ERROR_CAMERA_IN_USE -> "Camera in use by another app"
                        CameraDevice.StateCallback.ERROR_MAX_CAMERAS_IN_USE -> "Max cameras already in use"
                        CameraDevice.StateCallback.ERROR_CAMERA_DISABLED -> "Camera blocked by Android background policy (grant Display Over Other Apps)"
                        CameraDevice.StateCallback.ERROR_CAMERA_DEVICE -> "Camera hardware/device error"
                        CameraDevice.StateCallback.ERROR_CAMERA_SERVICE -> "Android camera service error"
                        else -> "Camera error code $error"
                    }
                    onError(reason)
                }
            }, handler)
        } catch (e: Exception) {
            stopCamera()
            onError("Cannot open camera: ${e.message}")
        }
    }

    @SuppressLint("MissingPermission")
    fun captureSingleFrontPhoto(
        onCaptured: (dataBase64: String) -> Unit,
        onFailed: (message: String) -> Unit
    ) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA)
            != PackageManager.PERMISSION_GRANTED
        ) {
            onFailed("Camera permission not granted on phone")
            return
        }
        if (isCameraActive) {
            onFailed("Live camera stream already active")
            return
        }

        stopCamera()
        val cm = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        val cameraId = cm.cameraIdList.firstOrNull { id ->
            cm.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING) ==
                CameraCharacteristics.LENS_FACING_FRONT
        } ?: cm.cameraIdList.firstOrNull()

        if (cameraId == null) {
            onFailed("No front camera available")
            return
        }

        val thread = HandlerThread("CompanionIntruderCamera").apply { start() }
        cameraThread = thread
        val handler = Handler(thread.looper)
        val done = AtomicBoolean(false)

        val reader = ImageReader.newInstance(640, 480, ImageFormat.JPEG, 2)
        imageReader = reader
        reader.setOnImageAvailableListener({ r ->
            val img = r.acquireLatestImage() ?: return@setOnImageAvailableListener
            try {
                if (done.compareAndSet(false, true)) {
                    val buf = img.planes[0].buffer
                    val bytes = ByteArray(buf.remaining())
                    buf.get(bytes)
                    val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                    handler.post { stopCamera() }
                    onCaptured(b64)
                }
            } catch (e: Exception) {
                if (done.compareAndSet(false, true)) {
                    handler.post { stopCamera() }
                    onFailed("Intruder photo read failed: ${e.message}")
                }
            } finally {
                img.close()
            }
        }, handler)

        handler.postDelayed({
            if (done.compareAndSet(false, true)) {
                stopCamera()
                onFailed("Intruder camera capture timed out")
            }
        }, 6_000L)

        try {
            cm.openCamera(cameraId, object : CameraDevice.StateCallback() {
                override fun onOpened(device: CameraDevice) {
                    if (done.get()) {
                        try { device.close() } catch (_: Exception) {}
                        return
                    }
                    cameraDevice = device
                    try {
                        val req = device.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE).apply {
                            addTarget(reader.surface)
                            set(CaptureRequest.JPEG_QUALITY, 75.toByte())
                        }
                        @Suppress("DEPRECATION")
                        device.createCaptureSession(
                            listOf(reader.surface),
                            object : CameraCaptureSession.StateCallback() {
                                override fun onConfigured(session: CameraCaptureSession) {
                                    captureSession = session
                                    try {
                                        session.capture(req.build(), null, handler)
                                    } catch (e: Exception) {
                                        if (done.compareAndSet(false, true)) {
                                            stopCamera()
                                            onFailed("Intruder capture failed: ${e.message}")
                                        }
                                    }
                                }

                                override fun onConfigureFailed(session: CameraCaptureSession) {
                                    if (done.compareAndSet(false, true)) {
                                        stopCamera()
                                        onFailed("Intruder camera session failed")
                                    }
                                }
                            },
                            handler
                        )
                    } catch (e: Exception) {
                        if (done.compareAndSet(false, true)) {
                            stopCamera()
                            onFailed("Intruder preview error: ${e.message}")
                        }
                    }
                }

                override fun onDisconnected(device: CameraDevice) {
                    if (done.compareAndSet(false, true)) {
                        stopCamera()
                    }
                }

                override fun onError(device: CameraDevice, error: Int) {
                    if (done.compareAndSet(false, true)) {
                        stopCamera()
                        onFailed("Intruder camera error code $error")
                    }
                }
            }, handler)
        } catch (e: Exception) {
            if (done.compareAndSet(false, true)) {
                stopCamera()
                onFailed("Cannot open intruder camera: ${e.message}")
            }
        }
    }

    fun stopCamera() {
        isCameraActive = false
        try {
            captureSession?.close()
        } catch (_: Exception) {
        }
        captureSession = null
        try {
            cameraDevice?.close()
        } catch (_: Exception) {
        }
        cameraDevice = null
        try {
            imageReader?.close()
        } catch (_: Exception) {
        }
        imageReader = null
        try {
            cameraThread?.quitSafely()
        } catch (_: Exception) {
        }
        cameraThread = null
    }

    @SuppressLint("MissingPermission")
    fun startMic() {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED
        ) {
            onError("Microphone permission not granted on phone")
            return
        }
        if (isMicActive) return

        val sampleRate = 16000
        val minBuf = AudioRecord.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        ).coerceAtLeast(4096)

        val record = try {
            AudioRecord(
                MediaRecorder.AudioSource.MIC,
                sampleRate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                minBuf * 2
            )
        } catch (e: Exception) {
            onError("Cannot start microphone: ${e.message}")
            return
        }

        if (record.state != AudioRecord.STATE_INITIALIZED) {
            record.release()
            onError("Microphone initialization failed")
            return
        }

        audioRecord = record
        isMicActive = true
        record.startRecording()

        micThread = Thread {
            val chunkBuf = ByteArray(8000) // ~250ms of 16kHz 16-bit mono PCM
            while (isMicActive) {
                val read = record.read(chunkBuf, 0, chunkBuf.size)
                if (read > 0) {
                    val slice = if (read == chunkBuf.size) chunkBuf else chunkBuf.copyOf(read)
                    val b64 = Base64.encodeToString(slice, Base64.NO_WRAP)
                    onMicChunk(b64, sampleRate)
                }
            }
        }.apply { start() }
    }

    fun stopMic() {
        isMicActive = false
        try {
            micThread?.join(300)
        } catch (_: Exception) {
        }
        micThread = null
        try {
            audioRecord?.stop()
            audioRecord?.release()
        } catch (_: Exception) {
        }
        audioRecord = null
    }

    private fun pickLoudestSpeakerUsage(): Int {
        val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
            ?: return AudioAttributes.USAGE_MEDIA
        val mediaMax = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
        val alarmMax = am.getStreamMaxVolume(AudioManager.STREAM_ALARM).coerceAtLeast(1)
        val mediaRatio = am.getStreamVolume(AudioManager.STREAM_MUSIC).toFloat() / mediaMax
        val alarmRatio = am.getStreamVolume(AudioManager.STREAM_ALARM).toFloat() / alarmMax
        return if (alarmRatio > mediaRatio) {
            AudioAttributes.USAGE_ALARM
        } else {
            AudioAttributes.USAGE_MEDIA
        }
    }

    fun playSpeakerChunk(dataBase64: String, sampleRate: Int = 16000) {
        if (dataBase64.isEmpty()) return
        val safeRate = sampleRate.coerceIn(8000, 48000)
        speakerExecutor.execute {
            try {
                val pcm = Base64.decode(dataBase64, Base64.DEFAULT)
                if (pcm.isEmpty()) return@execute
                val targetUsage = pickLoudestSpeakerUsage()
                var track = audioTrack
                if (
                    track == null ||
                    speakerSampleRate != safeRate ||
                    speakerUsage != targetUsage ||
                    track.state != AudioTrack.STATE_INITIALIZED
                ) {
                    try {
                        track?.stop()
                        track?.release()
                    } catch (_: Exception) {
                    }
                    val minBuf = AudioTrack.getMinBufferSize(
                        safeRate,
                        AudioFormat.CHANNEL_OUT_MONO,
                        AudioFormat.ENCODING_PCM_16BIT
                    ).coerceAtLeast(4096)
                    track = AudioTrack.Builder()
                        .setAudioAttributes(
                            AudioAttributes.Builder()
                                .setUsage(targetUsage)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                .build()
                        )
                        .setAudioFormat(
                            AudioFormat.Builder()
                                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                                .setSampleRate(safeRate)
                                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                                .build()
                        )
                        .setBufferSizeInBytes(minBuf * 2)
                        .setTransferMode(AudioTrack.MODE_STREAM)
                        .build()
                    if (track.state != AudioTrack.STATE_INITIALIZED) {
                        track.release()
                        audioTrack = null
                        onError("Phone speaker initialization failed")
                        return@execute
                    }
                    track.play()
                    audioTrack = track
                    speakerSampleRate = safeRate
                    speakerUsage = targetUsage
                }
                val written = track.write(pcm, 0, pcm.size)
                if (written > 0) {
                    val now = System.currentTimeMillis()
                    if (now - lastSpeakerAckMs >= 900L) {
                        lastSpeakerAckMs = now
                        onSpeakerStatus?.invoke(true)
                    }
                }
            } catch (e: Exception) {
                onError("Speaker playback error: ${e.message}")
            }
        }
    }

    fun stopSpeaker() {
        speakerExecutor.execute {
            try {
                audioTrack?.pause()
                audioTrack?.flush()
                audioTrack?.stop()
                audioTrack?.release()
            } catch (_: Exception) {
            }
            audioTrack = null
            speakerSampleRate = 0
            speakerUsage = -1
            lastSpeakerAckMs = 0L
            onSpeakerStatus?.invoke(false)
        }
    }

    fun stopAll() {
        stopCamera()
        stopMic()
        stopSpeaker()
    }
}
