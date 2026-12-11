package com.remotecompanion.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {

    private lateinit var statusText: TextView
    private lateinit var relayUrlInput: EditText
    private lateinit var deviceIdInput: EditText
    private lateinit var tokenInput: EditText

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val denied = results.filterValues { !it }.keys
        if (denied.isEmpty()) {
            Toast.makeText(this, "Permissions granted", Toast.LENGTH_SHORT).show()
        } else {
            Toast.makeText(this, "Some permissions were denied: $denied", Toast.LENGTH_LONG).show()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        statusText = findViewById(R.id.statusText)
        relayUrlInput = findViewById(R.id.relayUrlInput)
        deviceIdInput = findViewById(R.id.deviceIdInput)
        tokenInput = findViewById(R.id.tokenInput)

        val prefs = getSharedPreferences(RemoteCompanionService.PREFS_NAME, Context.MODE_PRIVATE)
        relayUrlInput.setText(prefs.getString(RemoteCompanionService.KEY_RELAY_URL, "wss://phone-control-fn58.onrender.com"))
        deviceIdInput.setText(prefs.getString(RemoteCompanionService.KEY_DEVICE_ID, "my-phone"))
        tokenInput.setText(prefs.getString(RemoteCompanionService.KEY_TOKEN, "changeme-secret-token"))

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

            val intent = Intent(this, RemoteCompanionService::class.java).apply {
                putExtra(RemoteCompanionService.EXTRA_RELAY_URL, url)
                putExtra(RemoteCompanionService.EXTRA_DEVICE_ID, id)
                putExtra(RemoteCompanionService.EXTRA_TOKEN, tok)
            }
            ContextCompat.startForegroundService(this, intent)
            statusText.text = "Status: Starting..."
        }

        findViewById<Button>(R.id.stopButton).setOnClickListener {
            prefs.edit().putBoolean(RemoteCompanionService.KEY_SERVICE_ENABLED, false).apply()
            stopService(Intent(this, RemoteCompanionService::class.java))
            statusText.text = "Status: Stopped"
        }

        findViewById<Button>(R.id.grantMediaButton).setOnClickListener {
            val perms = mutableListOf<String>()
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

        findViewById<Button>(R.id.grantLocationButton).setOnClickListener {
            permissionLauncher.launch(
                arrayOf(
                    Manifest.permission.ACCESS_FINE_LOCATION,
                    Manifest.permission.ACCESS_COARSE_LOCATION
                )
            )
        }

        findViewById<Button>(R.id.batteryOptButton).setOnClickListener {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
    }

    override fun onResume() {
        super.onResume()
        statusText.text = "Status: ${RemoteCompanionService.currentStatus}"
    }
}
