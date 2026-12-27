package io.github.fileswap

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.IBinder
import android.os.PowerManager
import android.util.Log

/** Keeps the app running, and the phone's processor and Wi-Fi awake, until the user stops it. */
class SwapService : Service() {
    private var wake: PowerManager.WakeLock? = null
    private var wifi: WifiManager.WifiLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP) {
            Swap.quit(this)
            stopSelf()
            return START_NOT_STICKY
        }
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Connection", NotificationManager.IMPORTANCE_LOW))
        try {
            startForeground(1, notification(Swap.status), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
        } catch (e: IllegalStateException) { // Android can refuse this when it restarts us in the background
            Log.w("FileSwap", "Not allowed to run in the background", e)
            stopSelf()
            return START_NOT_STICKY
        }
        Swap.ensure(this) // also brings the page back if Android killed and restarted us
        Swap.onStatus = { manager.notify(1, notification(it)) }
        hold()
        return START_STICKY
    }

    @Suppress("DEPRECATION") // the replacement mode only works while the screen is on
    private fun hold() {
        if (wake != null) return
        wake = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "FileSwap:connection").apply { acquire() }
        wifi = applicationContext.getSystemService(WifiManager::class.java)
            .createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "FileSwap:connection").apply { acquire() }
    }

    private fun notification(text: String): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, SwapService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_swap)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setForegroundServiceBehavior(this)
            .addAction(Notification.Action.Builder(null, "Disconnect", stop).build())
            .build()
    }

    private fun Notification.Builder.setForegroundServiceBehavior(service: Service) = apply {
        if (android.os.Build.VERSION.SDK_INT >= 31) setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
    }

    override fun onDestroy() {
        Swap.onStatus = null
        wake?.release()
        wifi?.release()
        super.onDestroy()
    }

    companion object {
        const val STOP = "stop"
        private const val CHANNEL = "connection"
    }
}
