package com.remotecompanion.app

import android.Manifest
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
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
    private lateinit var checkPermissionsButton: Button
    private lateinit var relayUrlInput: EditText
    private lateinit var deviceIdInput: EditText
    private lateinit var tokenInput: EditText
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

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        val rootView = findViewById<ScrollView>(R.id.mainScrollView)
        rootView.visibility = View.INVISIBLE
        promptAppPin(rootView)

        statusText = findViewById(R.id.statusText)
        permSummaryText = findViewById(R.id.permSummaryText)
        checkPermissionsButton = findViewById(R.id.checkPermissionsButton)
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

            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
            val batOk = pm?.isIgnoringBatteryOptimizations(packageName) == true
            val overlayOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Settings.canDrawOverlays(this)
            } else true
            if (!batOk || !overlayOk) {
                AlertDialog.Builder(this)
                    .setTitle("Allow Background Restart")
                    .setMessage(
                        "To keep the service and camera running even if Android kills the app, grant:\n" +
                        (if (!batOk) "• Battery Unrestricted\n" else "") +
                        (if (!overlayOk) "• Display Over Other Apps\n" else "")
                    )
                    .setPositiveButton("Open Checklist") { _, _ ->
                        showPermissionsChecklistDialog()
                    }
                    .setNegativeButton("Start Anyway") { _, _ ->
                        showShareLevelDialog(url, id, tok)
                    }
                    .show()
            } else {
                showShareLevelDialog(url, id, tok)
            }
        }

        findViewById<Button>(R.id.stopButton).setOnClickListener {
            prefs.edit().putBoolean(RemoteCompanionService.KEY_SERVICE_ENABLED, false).apply()
            ServiceHealthWorker.cancel(this)
            stopService(Intent(this, RemoteCompanionService::class.java))
            statusText.text = "Status: Stopped"
        }

        checkPermissionsButton.setOnClickListener {
            showPermissionsChecklistDialog()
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
            val pending = perms.filter {
                ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
            }
            if (pending.isEmpty()) {
                Toast.makeText(this, "All standard permissions already granted", Toast.LENGTH_SHORT).show()
                updatePermissionSummary()
            } else {
                permissionLauncher.launch(pending.toTypedArray())
            }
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
            "Mid — Basic + Camera, Mic & Screen Snapshots (1 FPS)"
        )
        AlertDialog.Builder(this)
            .setTitle("Select Share Level")
            .setItems(options) { _, which ->
                when (which) {
                    0 -> launchCompanionService(url, id, tok, RemoteCompanionService.SHARE_BASIC)
                    1 -> startMidCameraMic(url, id, tok)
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
        launchCompanionService(url, id, tok, RemoteCompanionService.SHARE_MID)
    }

    private fun launchCompanionService(
        url: String,
        id: String,
        tok: String,
        level: String
    ) {
        val intent = Intent(this, RemoteCompanionService::class.java).apply {
            putExtra(RemoteCompanionService.EXTRA_RELAY_URL, url)
            putExtra(RemoteCompanionService.EXTRA_DEVICE_ID, id)
            putExtra(RemoteCompanionService.EXTRA_TOKEN, tok)
            putExtra(RemoteCompanionService.EXTRA_SHARE_LEVEL, level)
            putExtra(RemoteCompanionService.EXTRA_FROM_ACTIVITY, true)
        }
        ContextCompat.startForegroundService(this, intent)
        statusText.text = "Status: Starting ($level)..."
    }

    override fun onResume() {
        super.onResume()
        statusText.text = "Status: ${RemoteCompanionService.currentStatus}"
        updatePermissionSummary()
    }

    private data class PermissionItem(
        val title: String,
        val detail: String,
        val granted: Boolean,
        val onFix: () -> Unit
    )

    private fun hasPerm(permission: String): Boolean =
        ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED

    private fun openAppDetails() {
        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.parse("package:$packageName")
        })
    }

    private fun getPermissionItems(): List<PermissionItem> {
        val items = mutableListOf<PermissionItem>()

        items.add(
            PermissionItem(
                title = "Location (Precise)",
                detail = "Live GPS tracking",
                granted = hasPerm(Manifest.permission.ACCESS_FINE_LOCATION),
                onFix = {
                    permissionLauncher.launch(
                        arrayOf(
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION
                        )
                    )
                }
            )
        )

        val bgLocOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            hasPerm(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        } else true
        items.add(
            PermissionItem(
                title = "Background Location",
                detail = "Allow all the time (screen off)",
                granted = bgLocOk,
                onFix = {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        openAppDetails()
                    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        permissionLauncher.launch(arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION))
                    }
                }
            )
        )

        val mediaOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            hasPerm(Manifest.permission.READ_MEDIA_IMAGES) && hasPerm(Manifest.permission.READ_MEDIA_VIDEO)
        } else {
            hasPerm(Manifest.permission.READ_EXTERNAL_STORAGE)
        }
        items.add(
            PermissionItem(
                title = "Photos & Media",
                detail = "Gallery photos and videos",
                granted = mediaOk,
                onFix = {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        permissionLauncher.launch(
                            arrayOf(
                                Manifest.permission.READ_MEDIA_IMAGES,
                                Manifest.permission.READ_MEDIA_VIDEO
                            )
                        )
                    } else {
                        permissionLauncher.launch(arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE))
                    }
                }
            )
        )

        val allFilesOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else true
        items.add(
            PermissionItem(
                title = "All Files Access",
                detail = "Browse and download storage files",
                granted = allFilesOk,
                onFix = {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION).apply {
                            data = Uri.parse("package:$packageName")
                        })
                    }
                }
            )
        )

        val postNotifOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            hasPerm(Manifest.permission.POST_NOTIFICATIONS)
        } else true
        items.add(
            PermissionItem(
                title = "Post Notifications",
                detail = "Foreground service keep-alive status",
                granted = postNotifOk,
                onFix = {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        permissionLauncher.launch(arrayOf(Manifest.permission.POST_NOTIFICATIONS))
                    }
                }
            )
        )

        val notifListenerOk = Settings.Secure.getString(contentResolver, "enabled_notification_listeners")
            ?.contains(packageName) == true
        items.add(
            PermissionItem(
                title = "Notification Sync",
                detail = "Read incoming app notifications",
                granted = notifListenerOk,
                onFix = { startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }
            )
        )

        items.add(
            PermissionItem(
                title = "Call Logs",
                detail = "Read and monitor call history",
                granted = hasPerm(Manifest.permission.READ_CALL_LOG),
                onFix = { permissionLauncher.launch(arrayOf(Manifest.permission.READ_CALL_LOG)) }
            )
        )

        val smsOk = hasPerm(Manifest.permission.READ_SMS) &&
            hasPerm(Manifest.permission.RECEIVE_SMS) &&
            hasPerm(Manifest.permission.SEND_SMS)
        items.add(
            PermissionItem(
                title = "SMS Messages",
                detail = "Read, receive, and send SMS",
                granted = smsOk,
                onFix = {
                    permissionLauncher.launch(
                        arrayOf(
                            Manifest.permission.READ_SMS,
                            Manifest.permission.RECEIVE_SMS,
                            Manifest.permission.SEND_SMS
                        )
                    )
                }
            )
        )

        items.add(
            PermissionItem(
                title = "Contacts",
                detail = "Read saved contacts",
                granted = hasPerm(Manifest.permission.READ_CONTACTS),
                onFix = { permissionLauncher.launch(arrayOf(Manifest.permission.READ_CONTACTS)) }
            )
        )

        items.add(
            PermissionItem(
                title = "Calendar",
                detail = "Read upcoming calendar events",
                granted = hasPerm(Manifest.permission.READ_CALENDAR),
                onFix = { permissionLauncher.launch(arrayOf(Manifest.permission.READ_CALENDAR)) }
            )
        )

        items.add(
            PermissionItem(
                title = "Camera",
                detail = "Mid mode live camera stream",
                granted = hasPerm(Manifest.permission.CAMERA),
                onFix = { permissionLauncher.launch(arrayOf(Manifest.permission.CAMERA)) }
            )
        )

        items.add(
            PermissionItem(
                title = "Microphone",
                detail = "Mid mode live audio listen",
                granted = hasPerm(Manifest.permission.RECORD_AUDIO),
                onFix = { permissionLauncher.launch(arrayOf(Manifest.permission.RECORD_AUDIO)) }
            )
        )

        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        val batOk = pm?.isIgnoringBatteryOptimizations(packageName) == true
        items.add(
            PermissionItem(
                title = "Battery Unrestricted",
                detail = "Prevent Android from killing service",
                granted = batOk,
                onFix = {
                    try {
                        startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                            data = Uri.parse("package:$packageName")
                        })
                    } catch (_: Exception) {
                        startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                    }
                }
            )
        )

        items.add(
            PermissionItem(
                title = "Screen Snapshots (Accessibility)",
                detail = "Mid mode 1 FPS screen view",
                granted = ScreenSnapshotAccessibilityService.isRunning(),
                onFix = { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
            )
        )

        val overlayOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Settings.canDrawOverlays(this)
        } else true
        items.add(
            PermissionItem(
                title = "Display Over Other Apps",
                detail = "Keeps background camera/mic allowed on Android 14+",
                granted = overlayOk,
                onFix = {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION).apply {
                            data = Uri.parse("package:$packageName")
                        })
                    }
                }
            )
        )

        val autoRevokeWhitelisted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            packageManager.isAutoRevokeWhitelisted
        } else true
        items.add(
            PermissionItem(
                title = "Keep Permissions When Unused",
                detail = "Disable 'Pause app activity if unused' in App Info",
                granted = autoRevokeWhitelisted,
                onFix = { openAppDetails() }
            )
        )

        items.add(
            PermissionItem(
                title = "Device Admin (Block Uninstall & Lock)",
                detail = "Prevents uninstall & allows instant remote lock",
                granted = CompanionDeviceAdminReceiver.isActive(this),
                onFix = {
                    val intent = Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
                        putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, CompanionDeviceAdminReceiver.getComponentName(this@MainActivity))
                        putExtra(
                            DevicePolicyManager.EXTRA_ADD_EXPLANATION,
                            "Protects Companion from being uninstalled and allows remote screen lock if your phone is lost."
                        )
                    }
                    startActivity(intent)
                }
            )
        )

        return items
    }

    private fun showPermissionsChecklistDialog() {
        val items = getPermissionItems()
        val grantedCount = items.count { it.granted }
        val pendingCount = items.size - grantedCount
        val density = resources.displayMetrics.density
        val pad = (12 * density).toInt()
        val gap = (8 * density).toInt()

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, pad / 2)
        }

        val summary = TextView(this).apply {
            text = "Granted: $grantedCount  •  Pending: $pendingCount\nTap any red item to grant it."
            textSize = 13f
            setPadding(0, 0, 0, gap)
        }
        container.addView(summary)

        var dialog: AlertDialog? = null

        items.forEach { item ->
            val bgColor = if (item.granted) Color.parseColor("#1422C55E") else Color.parseColor("#1AEF4444")
            val borderColor = if (item.granted) Color.parseColor("#22C55E") else Color.parseColor("#EF4444")
            val statusColor = if (item.granted) Color.parseColor("#16A34A") else Color.parseColor("#DC2626")

            val rowBg = GradientDrawable().apply {
                setColor(bgColor)
                setStroke((1 * density).toInt().coerceAtLeast(1), borderColor)
                cornerRadius = 10 * density
            }

            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = rowBg
                setPadding(pad, (10 * density).toInt(), pad, (10 * density).toInt())
                val lp = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                )
                lp.bottomMargin = gap
                layoutParams = lp
                if (!item.granted) {
                    setOnClickListener {
                        dialog?.dismiss()
                        item.onFix()
                    }
                }
            }

            val dot = View(this).apply {
                val size = (12 * density).toInt()
                layoutParams = LinearLayout.LayoutParams(size, size).apply {
                    marginEnd = (10 * density).toInt()
                }
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(borderColor)
                }
            }

            val textCol = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            }

            val titleTv = TextView(this).apply {
                text = item.title
                textSize = 14f
                setTypeface(null, Typeface.BOLD)
            }

            val detailTv = TextView(this).apply {
                text = item.detail
                textSize = 12f
                alpha = 0.75f
            }

            textCol.addView(titleTv)
            textCol.addView(detailTv)

            val badgeTv = TextView(this).apply {
                text = if (item.granted) "GRANTED" else "PENDING"
                textSize = 11f
                setTypeface(null, Typeface.BOLD)
                setTextColor(statusColor)
                setPadding((8 * density).toInt(), 0, 0, 0)
            }

            row.addView(dot)
            row.addView(textCol)
            row.addView(badgeTv)
            container.addView(row)
        }

        val scroll = ScrollView(this).apply {
            addView(container)
        }

        dialog = AlertDialog.Builder(this)
            .setTitle("Permissions Status")
            .setView(scroll)
            .setPositiveButton("Close", null)
            .create()
        dialog.show()
    }

    private fun updatePermissionSummary() {
        val items = getPermissionItems()
        val grantedCount = items.count { it.granted }
        val pendingCount = items.size - grantedCount

        checkPermissionsButton.text = if (pendingCount == 0) {
            "Permissions Status: All $grantedCount Granted"
        } else {
            "Permissions Status: $pendingCount Pending ($grantedCount/${items.size} OK)"
        }
        checkPermissionsButton.backgroundTintList = ColorStateList.valueOf(
            if (pendingCount == 0) Color.parseColor("#16A34A") else Color.parseColor("#DC2626")
        )
        checkPermissionsButton.setTextColor(Color.WHITE)

        val locOk = hasPerm(Manifest.permission.ACCESS_FINE_LOCATION)
        val callOk = hasPerm(Manifest.permission.READ_CALL_LOG)
        val smsOk = hasPerm(Manifest.permission.READ_SMS)
        val contactsOk = hasPerm(Manifest.permission.READ_CONTACTS)
        val filesOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Environment.isExternalStorageManager() else true
        val notifOk = Settings.Secure.getString(contentResolver, "enabled_notification_listeners")
            ?.contains(packageName) == true
        val camOk = hasPerm(Manifest.permission.CAMERA)
        val micOk = hasPerm(Manifest.permission.RECORD_AUDIO)
        val bgLocOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            hasPerm(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        } else true
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        val batOk = pm?.isIgnoringBatteryOptimizations(packageName) == true
        val screenOk = ScreenSnapshotAccessibilityService.isRunning()

        permSummaryText.text =
            "Loc:${flag(locOk)} BgLoc:${flag(bgLocOk)} Calls:${flag(callOk)} SMS:${flag(smsOk)} Contacts:${flag(contactsOk)}\n" +
            "Files:${flag(filesOk)} Notif:${flag(notifOk)} Cam:${flag(camOk)} Mic:${flag(micOk)} Screen:${flag(screenOk)} Bat:${flag(batOk)}"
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
