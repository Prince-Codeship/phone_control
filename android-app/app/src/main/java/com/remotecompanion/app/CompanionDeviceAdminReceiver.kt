package com.remotecompanion.app

import android.accessibilityservice.AccessibilityService
import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.UserHandle

class CompanionDeviceAdminReceiver : DeviceAdminReceiver() {

    override fun onEnabled(context: Context, intent: Intent) {
        super.onEnabled(context, intent)
        ActivityMonitor.log("security", "Device Admin enabled (uninstall protection active)")
    }

    override fun onDisableRequested(context: Context, intent: Intent): CharSequence {
        ActivityMonitor.log("security", "Attempt to disable Device Admin detected")
        if (!UninstallGuardActivity.isUnlockedWindowActive(context)) {
            RemoteCompanionService.triggerIntruderPhoto(context)
            try {
                val guardIntent = Intent(context, UninstallGuardActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                }
                context.startActivity(guardIntent)
            } catch (_: Exception) {
            }
        }
        return "Companion anti-theft protection is active. Deactivating allows uninstalling the app."
    }

    override fun onDisabled(context: Context, intent: Intent) {
        super.onDisabled(context, intent)
        ActivityMonitor.log("security", "Device Admin disabled")
    }

    override fun onPasswordFailed(context: Context, intent: Intent, user: UserHandle) {
        super.onPasswordFailed(context, intent, user)
        ActivityMonitor.log("security", "Failed unlock attempt detected — capturing intruder selfie")
        RemoteCompanionService.triggerIntruderPhoto(context)
    }

    companion object {
        fun getComponentName(context: Context): ComponentName =
            ComponentName(context.applicationContext, CompanionDeviceAdminReceiver::class.java)

        fun isActive(context: Context): Boolean {
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
                ?: return false
            return dpm.isAdminActive(getComponentName(context))
        }

        fun lockPhoneNow(context: Context): Pair<Boolean, String> {
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
            if (dpm != null && dpm.isAdminActive(getComponentName(context))) {
                return try {
                    dpm.lockNow()
                    ActivityMonitor.log("security", "Phone locked remotely via Device Admin")
                    true to "device_admin"
                } catch (e: Exception) {
                    false to (e.message ?: "DevicePolicyManager.lockNow failed")
                }
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val acc = ScreenSnapshotAccessibilityService.getInstance()
                if (acc != null && acc.performGlobalAction(AccessibilityService.GLOBAL_ACTION_LOCK_SCREEN)) {
                    ActivityMonitor.log("security", "Phone locked remotely via Accessibility")
                    return true to "accessibility"
                }
            }
            return false to "Activate Device Admin (or Screen Snapshots Accessibility) on the phone first"
        }
    }
}
