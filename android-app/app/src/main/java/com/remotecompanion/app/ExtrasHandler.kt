package com.remotecompanion.app

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.StatFs
import android.provider.CalendarContract
import android.provider.ContactsContract
import android.speech.tts.TextToSpeech
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

object ExtrasHandler {

    private var activeRingtone: Ringtone? = null
    private var tts: TextToSpeech? = null
    @Volatile
    private var isTorchBlinking = false
    private var torchCameraId: String? = null
    private var torchState = false
    private var torchRunnable: Runnable? = null
    private val mainHandler = Handler(Looper.getMainLooper())

    private fun maximizeAlarmVolume(context: Context) {
        try {
            val am = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
            val maxAlarm = am.getStreamMaxVolume(AudioManager.STREAM_ALARM)
            am.setStreamVolume(AudioManager.STREAM_ALARM, maxAlarm, 0)
        } catch (_: Exception) {
        }
    }

    fun getDeviceStatus(context: Context, shareLevel: String): JSONObject {
        val batteryIntent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = batteryIntent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = batteryIntent?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
        val batteryPct = if (level >= 0 && scale > 0) (level * 100) / scale else -1
        val status = batteryIntent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val isCharging = status == BatteryManager.BATTERY_STATUS_CHARGING ||
            status == BatteryManager.BATTERY_STATUS_FULL

        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val netCaps = cm.getNetworkCapabilities(cm.activeNetwork)
        val networkType = when {
            netCaps == null -> "Offline"
            netCaps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
            netCaps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "Cellular (4G/5G)"
            netCaps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Ethernet"
            else -> "Other"
        }

        val stat = StatFs(Environment.getExternalStorageDirectory().path)
        val totalBytes = stat.totalBytes
        val freeBytes = stat.availableBytes

        return JSONObject().apply {
            put("type", "device_info")
            put("model", "${Build.MANUFACTURER} ${Build.MODEL}")
            put("androidVersion", Build.VERSION.RELEASE)
            put("batteryPct", batteryPct)
            put("isCharging", isCharging)
            put("networkType", networkType)
            put("storageTotalBytes", totalBytes)
            put("storageFreeBytes", freeBytes)
            put("shareLevel", shareLevel)
            put("isRinging", activeRingtone?.isPlaying == true)
            put("isTorchBlinking", isTorchBlinking)
        }
    }

    fun getContacts(context: Context, limit: Int = 2000): JSONObject {
        if (ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.READ_CONTACTS
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            return error("Contacts permission not granted on phone")
        }

        val items = JSONArray()
        val seen = HashSet<String>()
        val projection = arrayOf(
            ContactsContract.CommonDataKinds.Phone.CONTACT_ID,
            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
            ContactsContract.CommonDataKinds.Phone.NUMBER
        )

        context.contentResolver.query(
            ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
            projection,
            null,
            null,
            "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} ASC"
        )?.use { cursor ->
            val idCol = cursor.getColumnIndexOrThrow(ContactsContract.CommonDataKinds.Phone.CONTACT_ID)
            val nameCol = cursor.getColumnIndexOrThrow(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME)
            val numCol = cursor.getColumnIndexOrThrow(ContactsContract.CommonDataKinds.Phone.NUMBER)

            while (cursor.moveToNext() && items.length() < limit) {
                val name = cursor.getString(nameCol) ?: "Unnamed"
                val number = cursor.getString(numCol) ?: ""
                val key = "$name|$number"
                if (number.isNotBlank() && seen.add(key)) {
                    items.put(
                        JSONObject().apply {
                            put("id", "${cursor.getLong(idCol)}_${items.length()}")
                            put("name", name)
                            put("number", number)
                        }
                    )
                }
            }
        }

        return JSONObject().apply {
            put("type", "contacts_list")
            put("items", items)
        }
    }

    fun getCalendarEvents(context: Context, limit: Int = 50): JSONObject {
        if (ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.READ_CALENDAR
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            return error("Calendar permission not granted on phone")
        }

        val items = JSONArray()
        val now = System.currentTimeMillis() - 24 * 60 * 60 * 1000L
        val projection = arrayOf(
            CalendarContract.Events._ID,
            CalendarContract.Events.TITLE,
            CalendarContract.Events.DTSTART,
            CalendarContract.Events.DTEND,
            CalendarContract.Events.EVENT_LOCATION
        )

        context.contentResolver.query(
            CalendarContract.Events.CONTENT_URI,
            projection,
            "${CalendarContract.Events.DTSTART} >= ?",
            arrayOf(now.toString()),
            "${CalendarContract.Events.DTSTART} ASC"
        )?.use { cursor ->
            val idCol = cursor.getColumnIndexOrThrow(CalendarContract.Events._ID)
            val titleCol = cursor.getColumnIndexOrThrow(CalendarContract.Events.TITLE)
            val startCol = cursor.getColumnIndexOrThrow(CalendarContract.Events.DTSTART)
            val endCol = cursor.getColumnIndexOrThrow(CalendarContract.Events.DTEND)
            val locCol = cursor.getColumnIndexOrThrow(CalendarContract.Events.EVENT_LOCATION)

            while (cursor.moveToNext() && items.length() < limit) {
                items.put(
                    JSONObject().apply {
                        put("id", cursor.getLong(idCol).toString())
                        put("title", cursor.getString(titleCol) ?: "(No title)")
                        put("start", cursor.getLong(startCol))
                        put("end", cursor.getLong(endCol))
                        put("location", cursor.getString(locCol) ?: "")
                    }
                )
            }
        }

        return JSONObject().apply {
            put("type", "calendar_list")
            put("items", items)
        }
    }

    fun getInstalledApps(context: Context): JSONObject {
        val pm = context.packageManager
        val packages = pm.getInstalledApplications(PackageManager.GET_META_DATA)
        val arr = JSONArray()
        val list = packages.map { app ->
            val label = pm.getApplicationLabel(app).toString()
            val isSystem = (app.flags and ApplicationInfo.FLAG_SYSTEM) != 0
            Triple(label, app.packageName, isSystem)
        }.sortedBy { it.first.lowercase() }

        for ((label, pkg, isSystem) in list) {
            arr.put(
                JSONObject().apply {
                    put("name", label)
                    put("packageName", pkg)
                    put("isSystem", isSystem)
                }
            )
        }

        return JSONObject().apply {
            put("type", "apps_list")
            put("items", arr)
        }
    }

    fun startRing(context: Context): JSONObject {
        mainHandler.post {
            try {
                maximizeAlarmVolume(context)
                activeRingtone?.stop()
                val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
                    ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
                val ringtone = RingtoneManager.getRingtone(context, uri)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    ringtone.audioAttributes = AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    ringtone.isLooping = true
                }
                ringtone.play()
                activeRingtone = ringtone
            } catch (_: Exception) {
            }
        }
        return JSONObject().apply {
            put("type", "ring_ack")
            put("ringing", true)
        }
    }

    fun speakWarning(context: Context, message: String): JSONObject {
        val textToSpeak = message.trim().ifEmpty {
            "This phone is lost or stolen. Please return it immediately."
        }
        mainHandler.post {
            try {
                maximizeAlarmVolume(context)
                val attrs = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build()

                val existing = tts
                if (existing != null) {
                    existing.setAudioAttributes(attrs)
                    existing.speak(textToSpeak, TextToSpeech.QUEUE_FLUSH, null, "companion_warning")
                } else {
                    var created: TextToSpeech? = null
                    created = TextToSpeech(context.applicationContext) { status ->
                        if (status == TextToSpeech.SUCCESS) {
                            try {
                                created?.language = Locale.getDefault()
                                created?.setAudioAttributes(attrs)
                                created?.speak(textToSpeak, TextToSpeech.QUEUE_FLUSH, null, "companion_warning")
                            } catch (_: Exception) {
                            }
                        }
                    }
                    tts = created
                }
            } catch (_: Exception) {
            }
        }
        return JSONObject().apply {
            put("type", "speak_ack")
            put("ok", true)
            put("text", textToSpeak)
        }
    }

    fun stopTts() {
        mainHandler.post {
            try {
                tts?.stop()
                tts?.shutdown()
            } catch (_: Exception) {
            }
            tts = null
        }
    }

    fun startTorchBlink(context: Context): JSONObject {
        val cm = context.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
            ?: return error("Camera service unavailable")
        val camId = try {
            cm.cameraIdList.firstOrNull { id ->
                val chars = cm.getCameraCharacteristics(id)
                chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true &&
                    chars.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
            } ?: cm.cameraIdList.firstOrNull { id ->
                cm.getCameraCharacteristics(id).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
            }
        } catch (e: Exception) {
            return error("Cannot access camera flash: ${e.message}")
        } ?: return error("No flashlight available on device")

        stopTorchBlink(context)
        torchCameraId = camId
        isTorchBlinking = true
        torchState = false

        val runnable = object : Runnable {
            override fun run() {
                if (!isTorchBlinking) return
                torchState = !torchState
                try {
                    cm.setTorchMode(camId, torchState)
                } catch (_: Exception) {
                    isTorchBlinking = false
                    return
                }
                mainHandler.postDelayed(this, 350L)
            }
        }
        torchRunnable = runnable
        mainHandler.post(runnable)

        return JSONObject().apply {
            put("type", "torch_ack")
            put("blinking", true)
        }
    }

    fun stopTorchBlink(context: Context): JSONObject {
        isTorchBlinking = false
        torchRunnable?.let { mainHandler.removeCallbacks(it) }
        torchRunnable = null
        val camId = torchCameraId
        if (camId != null) {
            try {
                val cm = context.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
                cm?.setTorchMode(camId, false)
            } catch (_: Exception) {
            }
        }
        torchState = false
        return JSONObject().apply {
            put("type", "torch_ack")
            put("blinking", false)
        }
    }

    fun stopRing(): JSONObject {
        mainHandler.post {
            try {
                activeRingtone?.stop()
                activeRingtone = null
            } catch (_: Exception) {
            }
        }
        return JSONObject().apply {
            put("type", "ring_ack")
            put("ringing", false)
        }
    }

    fun setClipboard(context: Context, text: String): JSONObject {
        mainHandler.post {
            val cb = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            cb.setPrimaryClip(ClipData.newPlainText("Companion", text))
        }
        return JSONObject().apply {
            put("type", "clipboard_ack")
            put("ok", true)
        }
    }

    fun openUrl(context: Context, url: String): JSONObject {
        return try {
            val normalized = if (url.startsWith("http://") || url.startsWith("https://")) url else "https://$url"
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(normalized)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            JSONObject().apply {
                put("type", "open_url_ack")
                put("ok", true)
            }
        } catch (e: Exception) {
            error("Failed to open URL: ${e.message}")
        }
    }

    private fun error(msg: String) = JSONObject().apply {
        put("type", "error")
        put("message", msg)
    }
}
