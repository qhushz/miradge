package com.miradge.agent

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * Keeps MIRADGE alive and allowed to use the microphone in the background while "always listening" is on.
 * Shows the notification Android requires, so listening is never hidden from the user.
 */
class KeepAliveService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val mic = Prefs.always(this) && checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "MIRADGE listening", NotificationManager.IMPORTANCE_LOW))
        val open = android.app.PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java), android.app.PendingIntent.FLAG_IMMUTABLE)
        val n = Notification.Builder(this, CHANNEL)
            .setContentTitle(if (mic) "MIRADGE is listening" else "MIRADGE is ready")
            .setContentText(if (mic) "Say \"Miradge\" and what you want. Long-press the orb to turn this off." else "Phone control is on. Tap to open.")
            .setSmallIcon(R.drawable.ic_orb_mark)
            .setContentIntent(open)
            .setOngoing(true)
            .build()
        try {
            // Always a visible notification while phone control is on: it stops phones that aggressively kill
            // background apps from ending the service. The microphone type is used only while listening.
            if (Build.VERSION.SDK_INT >= 34) startForeground(ID, n, if (mic) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            else if (Build.VERSION.SDK_INT >= 30 && mic) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            else startForeground(ID, n)
        } catch (_: Exception) { stopSelf() }
        return START_STICKY
    }

    companion object {
        private const val CHANNEL = "miradge_live"
        private const val ID = 4242

        fun start(c: Context) {
            try { c.startForegroundService(Intent(c, KeepAliveService::class.java)) } catch (_: Exception) {}
        }
        fun stop(c: Context) {
            try { c.stopService(Intent(c, KeepAliveService::class.java)) } catch (_: Exception) {}
        }
    }
}
