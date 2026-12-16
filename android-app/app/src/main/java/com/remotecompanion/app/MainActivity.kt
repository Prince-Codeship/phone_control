package com.remotecompanion.app

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.text.InputType
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {

    private lateinit var statusText: TextView
    private lateinit var permSummaryText: TextView
    private lateinit var relayUrlInput: EditText
    private lateinit var deviceIdInput: EditText
    private lateinit var tokenInput: EditText

    private var pendingShareLevel = RemoteCompanionService.SHARE_BASIC
    private var pendingUrl = ""
    private var pendingId = ""
    private var pendingToken = ""
    private var isUnlocked = false

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val denied = results.filterValues { !it }.keys
        if (denied.isEmpty()) {
            Toast.makeText(this, "All requested permissions granted", Toast.LENGTH_SHORT).show()
        } else {
            Toast.makeText(this, "Denied: $denied", Toast.LENGTH_LONG).show()
        }
        updatePermissionSummary()
    }

    private val screenCaptureLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            launchCompanionService(
                pendingUrl,
                pendingId,
                pendingToken,
                pendingShareLevel,
                result.resultCode,
                result.data
            )
        } else {
            Toast.makeText(this, "Screen capture cancelled", Toast.LENGTH_SHORT).show()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        val rootView = findViewById<ScrollView>(R.id.mainScrollView)
        rootView.visibility = View.INVISIBLE
        promptAppPin(rootView)

        statusText = findViewById(R.id.statusText)
        permSummaryText = findViewById(R.id.permSummaryText)
        relayUrlInput = findViewById(R.id.relayUrlInput)
        deviceIdInput = findViewById(R.id.deviceIdInput)
        tokenInput = findViewById(R.id.tokenInput)

        val prefs = getSharedPreferences(RemoteCompanionService.PREFS_NAME, Context.MODE_PRIVATE)
        relayUrlInput.setText(prefs.getString(RemoteCompanionService.KEY_RELAY_URL, "wss://phone-control-fn58.onrender.com"))
        deviceIdInput.setText(prefs.getString(RemoteCompanionService.KEY_DEVICE_ID, "phone-gdv3z4ps1lzqbvophfuxxkic"))
        tokenInput.setText(prefs.getString(RemoteCompanionService.KEY_TOKEN, "TIt4uBYnQQOUSs2y87fu9QdY2GpLKkiTIyomBBRamhAtTCcIDJpnZ20Z2NSn9lOM"))

        findViewById<Button>(R.id.startButton).setOnClickListener {
            val url = relayUrlInput.text.toString().trim()
            val id = deviceIdInput.text.toString().trim()
            val tok = tokenInput.text.toString().trim()
            if (url.isEmpty() || id.isEmpty() || tok.isEmpty()) {
                Toast.makeText(this, "Fill in Relay URL, Device ID, and Token", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }

            prefs.edit()
                .putString(RemoteCompanionService.KEY_RELAY_URL, url)
                .putString(RemoteCompanionService.KEY_DEVICE_ID, id)
                .putString(RemoteCompanionService.KEY_TOKEN, tok)
                .apply()

            showShareLevelDialog(url, id, tok)
        }

        findViewById<Button>(R.id.stopButton).setOnClickListener {
            prefs.edit().putBoolean(RemoteCompanionService.KEY_SERVICE_ENABLED, false).apply()
            ServiceHealthWorker.cancel(this)
            stopService(Intent(this, RemoteCompanionService::class.java))
            statusText.text = "Status: Stopped"
        }

        findViewById<Button>(R.id.grantAllButton).setOnClickListener {
            val perms = mutableListOf(
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION,
                Manifest.permission.READ_CALL_LOG,
                Manifest.permission.READ_CONTACTS,
                Manifest.permission.READ_SMS,
                Manifest.permission.RECEIVE_SMS,
                Manifest.permission.SEND_SMS,
                Manifest.permission.READ_CALENDAR,
                Manifest.permission.CAMERA,
                Manifest.permission.RECORD_AUDIO
            )
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                perms.add(Manifest.permission.POST_NOTIFICATIONS)
                perms.add(Manifest.permission.READ_MEDIA_IMAGES)
                perms.add(Manifest.permission.READ_MEDIA_VIDEO)
            } else {
                perms.add(Manifest.permission.READ_EXTERNAL_STORAGE)
                if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.Q) {
                    perms.add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                }
            }
            permissionLauncher.launch(perms.toTypedArray())
        }

        findViewById<Button>(R.id.grantAllFilesButton).setOnClickListener {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                if (!Environment.isExternalStorageManager()) {
                    val intent = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply {
                        data = Uri.parse("package:$packageName")
                    }
                    startActivity(intent)
                } else {
                    Toast.makeText(this, "All Files Access already granted", Toast.LENGTH_SHORT).show()
                }
            } else {
                Toast.makeText(this, "Handled by standard storage permission", Toast.LENGTH_SHORT).show()
            }
        }

        findViewById<Button>(R.id.grantNotifListenerButton).setOnClickListener {
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }

        findViewById<Button>(R.id.appInfoButton).setOnClickListener {
            val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.parse("package:$packageName")
            }
            startActivity(intent)
        }

        findViewById<Button>(R.id.batteryOptButton).setOnClickListener {
            try {
                val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                    data = Uri.parse("package:$packageName")
                }
                startActivity(intent)
            } catch (_: Exception) {
                startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            }
        }

        findViewById<Button>(R.id.accessibilityButton).setOnClickListener {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }
    }

    private fun showShareLevelDialog(url: String, id: String, tok: String) {
        val options = arrayOf(
            "Basic — Files, Gallery, Notifs, Calls, SMS, Location, Status",
            "Mid — Basic + Live Camera & Microphone",
            "High — Mid + Live Screen Mirroring",
            "Very High — High + Remote Touch & Navigation Control"
        )
        AlertDialog.Builder(this)
            .setTitle("Select Share Level")
            .setItems(options) { _, which ->
                when (which) {
                    0 -> launchCompanionService(url, id, tok, RemoteCompanionService.SHARE_BASIC, null, null)
                    1 -> startMidCameraMic(url, id, tok)
                    2 -> startScreenLevel(url, id, tok, RemoteCompanionService.SHARE_HIGH)
                    3 -> startScreenLevel(url, id, tok, RemoteCompanionService.SHARE_VERY_HIGH)
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun startMidCameraMic(url: String, id: String, tok: String) {
        val hasCam = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        val hasMic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (!hasCam || !hasMic) {
            Toast.makeText(this, "Tap '1. Grant All Standard Permissions' for Camera & Mic first", Toast.LENGTH_LONG).show()
            return
        }
        launchCompanionService(url, id, tok, RemoteCompanionService.SHARE_MID, null, null)
    }

    private fun startScreenLevel(url: String, id: String, tok: String, targetLevel: String) {
        val hasCam = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        val hasMic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (!hasCam || !hasMic) {
            Toast.makeText(this, "Tap '1. Grant All Standard Permissions' for Camera & Mic first", Toast.LENGTH_LONG).show()
            return
        }
        if (targetLevel == RemoteCompanionService.SHARE_VERY_HIGH && !RemoteControlAccessibilityService.isRunning()) {
            AlertDialog.Builder(this)
                .setTitle("Remote Touch Needed for Very High")
                .setMessage("Enable 'Companion Remote Touch Control' in Accessibility Settings first (on Android 13+, allow restricted settings in App Info if greyed out).")
                .setPositiveButton("Open Accessibility") { _, _ ->
                    startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                }
                .setNeutralButton("Continue as High (View Only)") { _, _ ->
                    requestScreenCapture(url, id, tok, RemoteCompanionService.SHARE_HIGH)
                }
                .setNegativeButton("Cancel", null)
                .show()
            return
        }
        requestScreenCapture(url, id, tok, targetLevel)
    }

    private fun requestScreenCapture(url: String, id: String, tok: String, level: String) {
        pendingUrl = url
        pendingId = id
        pendingToken = tok
        pendingShareLevel = level
        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        screenCaptureLauncher.launch(mpm.createScreenCaptureIntent())
    }

    private fun launchCompanionService(
        url: String,
        id: String,
        tok: String,
        level: String,
        projCode: Int?,
        projData: Intent?
    ) {
        val intent = Intent(this, RemoteCompanionService::class.java).apply {
            putExtra(RemoteCompanionService.EXTRA_RELAY_URL, url)
            putExtra(RemoteCompanionService.EXTRA_DEVICE_ID, id)
            putExtra(RemoteCompanionService.EXTRA_TOKEN, tok)
            putExtra(RemoteCompanionService.EXTRA_SHARE_LEVEL, level)
            putExtra(RemoteCompanionService.EXTRA_FROM_ACTIVITY, true)
            if (projCode != null && projData != null) {
                putExtra(RemoteCompanionService.EXTRA_PROJECTION_RESULT_CODE, projCode)
                putExtra(RemoteCompanionService.EXTRA_PROJECTION_DATA, projData)
            }
        }
        ContextCompat.startForegroundService(this, intent)
        statusText.text = "Status: Starting ($level)..."
    }

    override fun onResume() {
        super.onResume()
        statusText.text = "Status: ${RemoteCompanionService.currentStatus}"
        updatePermissionSummary()
    }

    private fun updatePermissionSummary() {
        val locOk = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val callOk = ContextCompat.checkSelfPermission(this, Manifest.permission.READ_CALL_LOG) == PackageManager.PERMISSION_GRANTED
        val smsOk = ContextCompat.checkSelfPermission(this, Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED
        val contactsOk = ContextCompat.checkSelfPermission(this, Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED
        val filesOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Environment.isExternalStorageManager() else true
        val notifOk = Settings.Secure.getString(contentResolver, "enabled_notification_listeners")
            ?.contains(packageName) == true
        val camOk = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        val micOk = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        val touchOk = RemoteControlAccessibilityService.isRunning()

        permSummaryText.text =
            "Loc:${flag(locOk)} Calls:${flag(callOk)} SMS:${flag(smsOk)} Contacts:${flag(contactsOk)}\n" +
            "Files:${flag(filesOk)} Notif:${flag(notifOk)} Touch:${flag(touchOk)} Cam:${flag(camOk)} Mic:${flag(micOk)}"
    }

    private fun promptAppPin(rootView: View) {
        if (isUnlocked) {
            rootView.visibility = View.VISIBLE
            return
        }
        val input = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            hint = "Enter PIN"
        }
        AlertDialog.Builder(this)
            .setTitle("Companion Locked")
            .setMessage("Enter PIN to open Companion")
            .setView(input)
            .setCancelable(false)
            .setPositiveButton("Unlock") { _, _ ->
                if (input.text.toString().trim() == APP_PIN) {
                    isUnlocked = true
                    rootView.visibility = View.VISIBLE
                } else {
                    Toast.makeText(this, "Incorrect PIN", Toast.LENGTH_SHORT).show()
                    promptAppPin(rootView)
                }
            }
            .setNegativeButton("Exit") { _, _ ->
                finish()
            }
            .show()
    }

    private fun flag(ok: Boolean) = if (ok) "OK" else "No"

    companion object {
        private const val APP_PIN = "24273114"
    }
}
