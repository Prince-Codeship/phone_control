package com.remotecompanion.app

import android.content.Context
import android.content.Intent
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
            try {
                val intent = Intent(applicationContext, RemoteCompanionService::class.java)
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
        }
    }
}
