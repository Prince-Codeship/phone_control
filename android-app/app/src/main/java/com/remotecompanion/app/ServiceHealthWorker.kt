package com.remotecompanion.app

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.ContextCompat
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

class ServiceHealthWorker(
    context: Context,
    params: WorkerParameters
) : Worker(context, params) {

    override fun doWork(): Result {
        val prefs = applicationContext.getSharedPreferences(
            RemoteCompanionService.PREFS_NAME,
            Context.MODE_PRIVATE
        )
        val enabled = prefs.getBoolean(RemoteCompanionService.KEY_SERVICE_ENABLED, false)
        val relayUrl = prefs.getString(RemoteCompanionService.KEY_RELAY_URL, "") ?: ""
        val token = prefs.getString(RemoteCompanionService.KEY_TOKEN, "") ?: ""

        if (enabled && relayUrl.isNotBlank() && token.isNotBlank() && !RemoteCompanionService.isRunning) {
            val pm = applicationContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
            val batteryExempt = pm?.isIgnoringBatteryOptimizations(applicationContext.packageName) == true
            val canOverlay = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Settings.canDrawOverlays(applicationContext)
            } else false
            val canBgStart = batteryExempt || canOverlay || ScreenSnapshotAccessibilityService.isRunning()
            if (!canBgStart) {
                return Result.success()
            }
            try {
                val intent = Intent(applicationContext, RemoteCompanionService::class.java).apply {
                    putExtra(RemoteCompanionService.EXTRA_FROM_ACTIVITY, false)
                }
                ContextCompat.startForegroundService(applicationContext, intent)
            } catch (_: Throwable) {
                return Result.retry()
            }
        }
        return Result.success()
    }

    companion object {
        private const val WORK_NAME = "companion_self_heal_worker"

        fun schedule(context: Context) {
            val req = PeriodicWorkRequestBuilder<ServiceHealthWorker>(15, TimeUnit.MINUTES)
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                req
            )
        }

        fun cancel(context: Context) {
            WorkManager.getInstance(context).cancelUniqueWork(WORK_NAME)
            cancelRestartAlarm(context)
        }

        fun scheduleRestartAlarm(context: Context, delayMs: Long = 3_000L) {
            try {
                val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
                val restartIntent = Intent(context, RemoteCompanionService::class.java).apply {
                    putExtra(RemoteCompanionService.EXTRA_FROM_ACTIVITY, false)
                }
                val pi = PendingIntent.getForegroundService(
                    context,
                    2001,
                    restartIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
                val triggerAt = SystemClock.elapsedRealtime() + delayMs
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                } else {
                    am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                }
            } catch (_: Throwable) {
            }
        }

        fun cancelRestartAlarm(context: Context) {
            try {
                val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
                val restartIntent = Intent(context, RemoteCompanionService::class.java)
                val pi = PendingIntent.getForegroundService(
                    context,
                    2001,
                    restartIntent,
                    PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
                ) ?: return
                am.cancel(pi)
            } catch (_: Throwable) {
            }
        }
    }
}
