package com.remotecompanion.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Looper
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

object LocationHandler {

    fun getCurrentLocation(context: Context): JSONObject {
        val hasFine = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED

        if (!hasFine && !hasCoarse) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "Location permission not granted on phone")
            }
        }

        val lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        val provider = when {
            lm.isProviderEnabled(LocationManager.GPS_PROVIDER) -> LocationManager.GPS_PROVIDER
            lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
            else -> null
        }

        if (provider == null) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "Device location (GPS/Network) is turned off")
            }
        }

        val lastKnown = getLastKnown(lm)
        val fresh = if (lastKnown != null && System.currentTimeMillis() - lastKnown.time < 4_000) {
            lastKnown
        } else {
            requestSingleLocation(context, lm, provider) ?: lastKnown
        }

        if (fresh == null) {
            return JSONObject().apply {
                put("type", "error")
                put("message", "Unable to acquire GPS/Network fix yet")
            }
        }

        return JSONObject().apply {
            put("type", "location_data")
            put("latitude", fresh.latitude)
            put("longitude", fresh.longitude)
            put("accuracy", fresh.accuracy.toDouble())
            put("provider", fresh.provider ?: provider)
            put("timestamp", fresh.time)
        }
    }

    @SuppressLint("MissingPermission")
    private fun requestSingleLocation(
        context: Context,
        lm: LocationManager,
        provider: String
    ): Location? {
        var result: Location? = null
        val latch = CountDownLatch(1)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            lm.getCurrentLocation(
                provider,
                null,
                context.mainExecutor
            ) { loc ->
                result = loc
                latch.countDown()
            }
        } else {
            @Suppress("DEPRECATION")
            lm.requestSingleUpdate(
                provider,
                object : LocationListener {
                    override fun onLocationChanged(location: Location) {
                        result = location
                        latch.countDown()
                    }
                    override fun onStatusChanged(p: String?, status: Int, extras: Bundle?) {}
                    override fun onProviderEnabled(p: String) {}
                    override fun onProviderDisabled(p: String) { latch.countDown() }
                },
                Looper.getMainLooper()
            )
        }

        latch.await(2500, TimeUnit.MILLISECONDS)
        return result
    }

    @SuppressLint("MissingPermission")
    private fun getLastKnown(lm: LocationManager): Location? {
        val gps = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER)
        val net = lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER)
        return when {
            gps != null && net != null -> if (gps.time >= net.time) gps else net
            else -> gps ?: net
        }
    }
}
