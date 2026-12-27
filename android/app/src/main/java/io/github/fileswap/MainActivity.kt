package io.github.fileswap

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.WindowInsets
import android.widget.FrameLayout
import android.widget.Toast
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning

/** Just a window onto the page. Closing it leaves the page, and its connections, running. */
class MainActivity : Activity() {
    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        val frame = FrameLayout(this)
        frame.setOnApplyWindowInsetsListener { view, insets ->
            if (Build.VERSION.SDK_INT >= 30) {
                val i = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                view.setPadding(i.left, i.top, i.right, i.bottom)
                WindowInsets.CONSUMED
            } else view.onApplyWindowInsets(insets)
        }
        setContentView(frame)
        startForegroundService(Intent(this, SwapService::class.java))
        Swap.attach(this, frame)
        if (saved == null) {
            open(intent)
            askOnce()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        open(intent)
    }

    override fun onDestroy() {
        Swap.detach(this)
        super.onDestroy()
    }

    private fun open(intent: Intent) {
        // Reopening from the recent apps list repeats the old link: do not follow it again.
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val link = intent.takeIf { it.action == Intent.ACTION_VIEW }?.dataString ?: return
        if ("#from=" in link) Swap.join(link)
    }

    /* ---------- permissions, asked the first time only ---------- */
    private fun askOnce() {
        val prefs = getSharedPreferences("app", MODE_PRIVATE)
        if (prefs.getBoolean("asked", false)) return
        prefs.edit().putBoolean("asked", true).apply()
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), NOTIFY)
        else askBattery()
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        if (code == NOTIFY) askBattery()
    }

    /** Without this, Android cuts the network when the phone lies still with the screen off. */
    @SuppressLint("BatteryLife")
    private fun askBattery() {
        if (getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(packageName)) return
        try {
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
        } catch (_: ActivityNotFoundException) {}
    }

    /* ---------- called by Swap ---------- */
    fun pickFiles(): Boolean = try {
        @Suppress("DEPRECATION")
        startActivityForResult(
            Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true), PICK)
        true
    } catch (_: ActivityNotFoundException) { false }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        if (code != PICK) return
        val clip = data?.clipData
        val uris = when {
            result != RESULT_OK || data == null -> emptyList()
            clip != null -> List(clip.itemCount) { clip.getItemAt(it).uri }
            else -> listOfNotNull(data.data)
        }
        // Normal access ends with this screen; sending has to go on after it is closed.
        for (uri in uris) try {
            contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (_: SecurityException) {}
        Swap.picking?.onReceiveValue(uris.toTypedArray())
        Swap.picking = null
    }

    fun scan() {
        val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
        GmsBarcodeScanning.getClient(this, options).startScan()
            .addOnSuccessListener { code -> code.rawValue?.let(Swap::join) }
            .addOnFailureListener { Toast.makeText(this, "Scanner not available. Type the code instead.", Toast.LENGTH_LONG).show() }
    }

    private companion object {
        const val NOTIFY = 1
        const val PICK = 2
    }
}
