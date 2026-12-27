package io.github.fileswap

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.MutableContextWrapper
import android.net.Uri
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.JsResult
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.OutputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/** Where the web version lives. QR codes point here, so the other device needs no app. */
const val SITE = "https://spencerrios64.github.io/file-swap/"

/**
 * Owns the page, and with it every connection. It belongs to the process, not to a screen:
 * MainActivity only borrows the view, and SwapService keeps the process alive.
 */
@SuppressLint("StaticFieldLeak") // the view holds the application context whenever no activity shows it
object Swap {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var app: Context
    private var web: WebView? = null
    private var activity: MainActivity? = null
    private var loaded = false
    private var pendingLink: String? = null

    var picking: ValueCallback<Array<Uri>>? = null
    var status = "Starting…"
        private set
    var onStatus: ((String) -> Unit)? = null

    private val prefs get() = app.getSharedPreferences("swap", Context.MODE_PRIVATE)

    fun ensure(context: Context): WebView {
        app = context.applicationContext
        return web ?: create().also { web = it }
    }

    fun attach(to: MainActivity, frame: ViewGroup) {
        val view = ensure(to)
        activity = to
        (view.context as MutableContextWrapper).baseContext = to
        (view.parent as? ViewGroup)?.removeView(view)
        frame.addView(view, ViewGroup.LayoutParams(-1, -1))
    }

    fun detach(from: MainActivity) {
        if (activity !== from) return
        activity = null
        web?.let {
            (it.parent as? ViewGroup)?.removeView(it)
            (it.context as MutableContextWrapper).baseContext = app
        }
    }

    /** Connect to a scanned or opened link. */
    fun join(link: String) {
        if (loaded) web?.evaluateJavascript("joinFrom(${JSONObject.quote(link)})", null)
        else pendingLink = link
    }

    /** Say goodbye to the other devices, then let go of everything. */
    fun quit(context: Context) {
        val view = web
        web = null
        loaded = false
        pendingLink = null
        status = "Starting…"
        picking?.onReceiveValue(null)
        picking = null
        if (view != null) {
            prefs.edit().remove("url").apply()
            view.evaluateJavascript("links.forEach(me => me.c.close()); if (hosting) hosting.destroy()", null)
            main.postDelayed({
                (view.parent as? ViewGroup)?.removeView(view)
                view.destroy()
            }, 500)
        }
        activity?.finishAndRemoveTask()
        context.stopService(Intent(context, SwapService::class.java))
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun create(): WebView {
        // Files picked for an earlier page are gone with that page: give back access to them.
        app.contentResolver.persistedUriPermissions.forEach {
            app.contentResolver.releasePersistableUriPermission(it.uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        return WebView(MutableContextWrapper(activity ?: app)).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
            setBackgroundColor(app.getColor(android.R.color.transparent))
            addJavascriptInterface(Bridge(), "FileSwapApp")
            webViewClient = Client()
            webChromeClient = Chrome()
            // After a crash or a system kill, go back to whoever we were connected to.
            loadUrl(prefs.getString("url", null) ?: SITE)
        }
    }

    private class Client : WebViewClient() {
        // Everything comes from inside the app and nothing else is let in, because the page can use Bridge.
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            if (request.url.scheme == "blob" || request.url.scheme == "data") return null
            val (asset, type) = when (request.url.buildUpon().fragment(null).clearQuery().build().toString()) {
                SITE, SITE + "index.html" -> "web/index.html" to "text/html"
                SITE + "app.js" -> "web/app.js" to "text/javascript"
                SITE + "style.css" -> "web/style.css" to "text/css"
                "https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js" -> "vendor/peerjs.min.js" to "text/javascript"
                "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js" -> "vendor/qrcode.js" to "text/javascript"
                else -> return WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
            }
            return WebResourceResponse(type, "utf-8", 200, "OK",
                mapOf("Access-Control-Allow-Origin" to "*", "Cache-Control" to "no-store"), app.assets.open(asset))
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
            !request.url.toString().startsWith(SITE)

        override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
            if (view === web && url.startsWith(SITE)) prefs.edit().putString("url", url).apply()
        }

        override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
            if (view === web) loaded = false
        }

        override fun onPageFinished(view: WebView, url: String) {
            if (view !== web) return
            loaded = true
            pendingLink?.let { pendingLink = null; join(it) }
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            val frame = view.parent as? ViewGroup
            frame?.removeView(view)
            view.destroy()
            if (view === web) {
                loaded = false
                web = null
                val fresh = ensure(app)
                frame?.addView(fresh, ViewGroup.LayoutParams(-1, -1))
            }
            return true
        }
    }

    private class Chrome : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            picking?.onReceiveValue(null)
            picking = callback
            val shown = activity?.pickFiles() ?: false
            if (!shown) { picking = null; callback.onReceiveValue(null) }
            return true
        }

        override fun onJsBeforeUnload(view: WebView, url: String, message: String, result: JsResult): Boolean {
            if (activity != null) return false // the normal "leave page?" question
            result.confirm()
            return true
        }
    }

    /** What the page can ask of the app. These run on a WebView thread. */
    private class Bridge {
        private inner class Saving(val uri: Uri, val out: OutputStream)
        private val saves = ConcurrentHashMap<Int, Saving>()
        private val ids = AtomicInteger()

        @JavascriptInterface fun status(text: String) { main.post { status = text; onStatus?.invoke(text) } }

        @JavascriptInterface fun copy(text: String) {
            app.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("File Swap", text))
        }

        @JavascriptInterface fun scan() { main.post { activity?.scan() } }

        @JavascriptInterface fun quit() { main.post { quit(app) } }

        @JavascriptInterface fun saveStart(name: String, type: String): Int = try {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").trimStart('.').ifBlank { "file" })
                put(MediaStore.Downloads.MIME_TYPE, type)
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val uri = app.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)!!
            val id = ids.getAndIncrement()
            saves[id] = Saving(uri, app.contentResolver.openOutputStream(uri)!!)
            id
        } catch (e: Exception) { -1 }

        @JavascriptInterface fun saveChunk(id: Int, base64: String): Boolean = try {
            saves.getValue(id).out.write(Base64.decode(base64, Base64.DEFAULT))
            true
        } catch (e: Exception) { false }

        /** Publishes the file, or deletes what there is of it if [ok] is false. */
        @JavascriptInterface fun saveEnd(id: Int, ok: Boolean): Boolean {
            val save = saves.remove(id) ?: return false
            val good = try {
                save.out.close()
                ok && app.contentResolver.update(save.uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null) > 0
            } catch (e: Exception) { false }
            if (!good) try { app.contentResolver.delete(save.uri, null, null) } catch (_: Exception) {}
            return good
        }
    }
}
