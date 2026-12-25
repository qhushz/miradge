package com.miradge.agent

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.util.Base64
import java.security.MessageDigest
import java.security.SecureRandom
import android.provider.Settings
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.WebChromeClient
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONObject
import java.lang.ref.WeakReference

/**
 * Shell around https://www.miradge.in/remote (sign-in, tasks, voice to your PC) plus the one-time setup of
 * phone control: allow the microphone and turn on the MIRADGE accessibility service.
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var setup: Button
    private lateinit var status: android.widget.TextView
    @Volatile private var pageTrusted = false
    private var fileCallback: android.webkit.ValueCallback<Array<Uri>>? = null

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == FILE_REQUEST) {
            fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data))
            fileCallback = null
        } else super.onActivityResult(requestCode, resultCode, data)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        current = WeakReference(this)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundColor(Color.BLACK) }

        setup = Button(this).apply {
            text = "Turn on phone control"
            setOnClickListener {
                if (!serviceReachable() && MiradgeAccessibilityService.enabledInSettings(this@MainActivity)) showFixDialog()
                else startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            }
        }
        status = android.widget.TextView(this).apply {
            setTextColor(Color.WHITE); setBackgroundColor(0xFF1B2433.toInt()); textSize = 11f; setPadding(16, 10, 16, 10)
            setOnClickListener { showStatusDialog() }
        }
        root.addView(status, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        root.addView(setup, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { gravity = Gravity.CENTER })

        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            // Phones (MIUI and others) can force-darken web pages, which broke the site's light mode.
            if (android.os.Build.VERSION.SDK_INT >= 33) settings.isAlgorithmicDarkeningAllowed = false
            else @Suppress("DEPRECATION") if (android.os.Build.VERSION.SDK_INT >= 29) settings.forceDark = android.webkit.WebSettings.FORCE_DARK_OFF
            webViewClient = object : WebViewClient() {
                override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                    pageTrusted = isOwnPage(url)
                    Diag.trace(this@MainActivity, "page " + safeUrl(url))
                }
                override fun onPageFinished(view: WebView, url: String?) { pageTrusted = isOwnPage(url); refreshStatus() }
                override fun onReceivedError(view: WebView, request: android.webkit.WebResourceRequest, error: android.webkit.WebResourceError) {
                    Diag.trace(this@MainActivity, "net-error " + error.errorCode + " " + error.description + " " + safeUrl(request.url.toString()) + if (request.isForMainFrame) " (main)" else "")
                    Diag.upload(this@MainActivity)
                }
                override fun onReceivedHttpError(view: WebView, request: android.webkit.WebResourceRequest, response: android.webkit.WebResourceResponse) {
                    if (response.statusCode >= 400) Diag.trace(this@MainActivity, "http " + response.statusCode + " " + safeUrl(request.url.toString()))
                }
                override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                    pageTrusted = isOwnPage(url)
                }
                // Stay on miradge.in; anything else opens outside the app.
                override fun shouldOverrideUrlLoading(view: WebView, request: android.webkit.WebResourceRequest): Boolean {
                    val host = request.url.host.orEmpty()
                    if (host == "miradge.in" || host.endsWith(".miradge.in") || host.endsWith(".supabase.co")) return false
                    try { startActivity(Intent(Intent.ACTION_VIEW, request.url)) } catch (_: Exception) {}
                    return true
                }
            }
            webChromeClient = object : WebChromeClient() {
                // The paperclip in the composer: let the page pick files and photos.
                override fun onShowFileChooser(w: WebView, cb: android.webkit.ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                    fileCallback?.onReceiveValue(null)
                    fileCallback = cb
                    return try { startActivityForResult(params.createIntent(), FILE_REQUEST); true } catch (_: Exception) { fileCallback = null; false }
                }
            }
            setDownloadListener { url, _, _, _, _ -> try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (_: Exception) {} }
            addJavascriptInterface(Bridge(), "MiradgeAndroid")
            loadUrl(REMOTE_URL)
        }
        root.addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)

        PhoneAgent.listener = { json ->
            runOnUiThread { web.evaluateJavascript("window.__miradgeAgentEvent && window.__miradgeAgentEvent(" + JSONObject.quote(json) + ")", null) }
        }

        handleSignInReturn(intent)

        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(if (android.os.Build.VERSION.SDK_INT >= 33) arrayOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS) else arrayOf(Manifest.permission.RECORD_AUDIO), 1)
        }
    }

    /** Xiaomi/Redmi/Poco and others stop accessibility services of sideloaded apps unless Autostart and battery are allowed. */
    private fun showFixDialog() {
        val log = Prefs.diag(this).ifBlank { "(the service has never started)" } + "\n" + Link.heartbeat(this).second
        android.app.AlertDialog.Builder(this)
            .setTitle("Phone control is on but not running")
            .setMessage("Your phone is not starting it. Allow these for MIRADGE, then switch phone control off and on once:\n\n" +
                "1. Autostart: ON\n2. Battery saver: No restrictions\n3. Lock the app in Recents\n\nService log:\n" + log)
            .setPositiveButton("Autostart") { _, _ -> openAutostart() }
            .setNeutralButton("Battery") { _, _ ->
                try { startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) } catch (_: Exception) { openAppDetails() }
            }
            .setNegativeButton("Accessibility") { _, _ -> startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
            .show()
    }

    /** The service can be reached directly (same process) or has a fresh heartbeat (it is alive, so use broadcasts). */
    private fun serviceReachable() = MiradgeAccessibilityService.isRunning() || Link.heartbeat(this).first

    private fun openAppDetails() {
        startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
    }

    private fun openAutostart() {
        val targets = listOf(
            "com.miui.securitycenter" to "com.miui.permcenter.autostart.AutoStartManagementActivity",
            "com.coloros.safecenter" to "com.coloros.safecenter.permission.startup.StartupAppListActivity",
            "com.vivo.permissionmanager" to "com.vivo.permissionmanager.activity.BgStartUpManagerActivity",
            "com.huawei.systemmanager" to "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"
        )
        for ((pkg, cls) in targets) {
            try { startActivity(Intent().setClassName(pkg, cls)); return } catch (_: Exception) {}
        }
        openAppDetails()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleSignInReturn(intent)
    }

    private fun b64(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)

    /** Opens the same MIRADGE sign-in page (Google or email) in the phone's browser; it returns via miradgeapp://. */
    private fun isOwnPage(url: String?): Boolean = try { Uri.parse(url ?: "").let { it.scheme == "https" && (it.host == "miradge.in" || it.host == "www.miradge.in") } } catch (_: Exception) { false }

    /** Host and path only: query strings and fragments can carry one-time codes. */
    private fun safeUrl(url: String?): String = try { val u = Uri.parse(url ?: ""); (u.host ?: "") + (u.path ?: "") } catch (_: Exception) { "?" }

    private fun startBrowserSignIn(mode: String) {
        Diag.trace(this, "signin: start " + mode)
        val rnd = SecureRandom()
        val state = ByteArray(32).also { rnd.nextBytes(it) }.let(::b64)
        val verifier = ByteArray(32).also { rnd.nextBytes(it) }.let(::b64)
        val challenge = b64(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)))
        getSharedPreferences("miradge", MODE_PRIVATE).edit()
            .putString("signin_state", state).putString("signin_verifier", verifier)
            .putLong("signin_at", System.currentTimeMillis()).apply()
        val url = Uri.parse("https://www.miradge.in/auth").buildUpon()
            .appendQueryParameter("desktop", "1").appendQueryParameter("app", "android")
            .appendQueryParameter("state", state).appendQueryParameter("challenge", challenge)
            .apply { if (mode == "signup") appendQueryParameter("mode", "signup") }.build()
        try { android.widget.Toast.makeText(this, "Opening Google sign-in in your browser…", android.widget.Toast.LENGTH_LONG).show(); startActivity(Intent(Intent.ACTION_VIEW, url)); Diag.trace(this, "signin: browser opened"); Diag.upload(this, true); pollSignIn() }
        catch (e: Exception) { Diag.trace(this, "signin: browser failed " + e.javaClass.simpleName); web.evaluateJavascript("alert('No browser found to sign in with Google. Use email instead.')", null) }
    }

    @Volatile private var polling = false

    /**
     * Chrome often refuses to jump back into an app on its own, so the app also asks the server whether the
     * sign-in it started has finished. It proves it is the same app with the secret verifier it generated.
     */
    private fun pollSignIn() {
        if (polling) return
        polling = true
        Thread {
            try {
                val deadline = System.currentTimeMillis() + 5 * 60 * 1000
                while (System.currentTimeMillis() < deadline) {
                    val prefs = getSharedPreferences("miradge", MODE_PRIVATE)
                    val state = prefs.getString("signin_state", null) ?: return@Thread
                    val verifier = prefs.getString("signin_verifier", null) ?: return@Thread
                    try {
                        val c = URL("https://www.miradge.in/api/agent/app-poll").openConnection() as HttpURLConnection
                        try {
                            c.requestMethod = "POST"; c.connectTimeout = 10000; c.readTimeout = 10000; c.doOutput = true
                            c.setRequestProperty("Content-Type", "application/json")
                            c.outputStream.use { it.write(JSONObject().put("state", state).put("verifier", verifier).toString().toByteArray()) }
                            if (c.responseCode == 200) {
                                val code = JSONObject(c.inputStream.bufferedReader().readText()).optString("handoffCode")
                                if (Regex("^[A-Za-z0-9_-]{40,64}$").matches(code)) {
                                    prefs.edit().remove("signin_state").remove("signin_verifier").remove("signin_at").apply()
                                    Diag.trace(this, "signin: finished via poll"); runOnUiThread { android.widget.Toast.makeText(this, "Signed in to MIRADGE", android.widget.Toast.LENGTH_LONG).show() }
                                    runOnUiThread { web.loadUrl("https://www.miradge.in/auth/app-complete#handoff=$code&verifier=$verifier") }
                                    return@Thread
                                }
                            }
                        } finally { c.disconnect() }
                    } catch (_: Exception) {}
                    Thread.sleep(2000)
                }
                Diag.trace(this, "signin: poll timed out"); Diag.upload(this, true)
            } finally { polling = false }
        }.start()
    }

    /** Comes back from the browser with a one-time handoff; the page inside the app turns it into a session. */
    private fun handleSignInReturn(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme == "https" && (data.host == "miradge.in" || data.host == "www.miradge.in") && (data.path.orEmpty().startsWith("/auth/callback") || data.path.orEmpty().startsWith("/reset-password"))) {
            // A Google sign-in that was started in the browser must finish in the browser: its one-time
            // secret lives there, not in this app. Hand such links straight back to the default browser.
            val browserSignInPending = (getSharedPreferences("miradge", MODE_PRIVATE).getString("signin_state", null) != null) &&
                System.currentTimeMillis() - getSharedPreferences("miradge", MODE_PRIVATE).getLong("signin_at", 0) < 10 * 60 * 1000
            if (browserSignInPending || (data.getQueryParameter("next") ?: "").startsWith("/auth/desktop")) {
                Diag.trace(this, "google callback sent back to browser")
                try {
                    val sel = Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, Intent.CATEGORY_APP_BROWSER)
                    val out = Intent(Intent.ACTION_VIEW, data); out.selector = sel; out.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); startActivity(out)
                } catch (e: Exception) {
                    Diag.trace(this, "browser handoff failed " + e.javaClass.simpleName)
                    try { startActivity(Intent(Intent.ACTION_VIEW, data).setPackage("com.android.chrome").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) {}
                }
                return
            }
            Diag.trace(this, "email link opened in app: " + data.path)
            web.loadUrl(data.toString())
            return
        }
        if (data.scheme != "miradgeapp" || data.host != "auth") return
        Diag.trace(this, "signin: returned to app")
        val prefs = getSharedPreferences("miradge", MODE_PRIVATE)
        val state = prefs.getString("signin_state", null)
        val verifier = prefs.getString("signin_verifier", null)
        val fresh = System.currentTimeMillis() - prefs.getLong("signin_at", 0) < 10 * 60 * 1000
        prefs.edit().remove("signin_state").remove("signin_verifier").remove("signin_at").apply()
        val handoff = data.getQueryParameter("handoff").orEmpty()
        if (state == null || verifier == null || !fresh || data.getQueryParameter("state") != state) {
            Diag.trace(this, "signin: rejected (state=" + (state != null) + " verifier=" + (verifier != null) + " fresh=" + fresh + ")"); Diag.upload(this, true); return
        }
        if (!Regex("^[A-Za-z0-9_-]{40,64}$").matches(handoff)) { Diag.trace(this, "signin: bad handoff format"); Diag.upload(this, true); return }
        Diag.trace(this, "signin: handoff accepted, finishing")
        web.loadUrl("https://www.miradge.in/auth/app-complete#handoff=$handoff&verifier=$verifier")
    }

    private fun versionName() = try { packageManager.getPackageInfo(packageName, 0).versionName ?: "?" } catch (_: Exception) { "?" }

    private fun refreshStatus() {
        val signedIn = !Prefs.token(this).isNullOrBlank()
        val paired = !Prefs.fabricToken(this).isNullOrBlank()
        val running = serviceReachable()
        status.text = "MIRADGE " + versionName() + "  ·  signed in: " + (if (signedIn) "yes" else "NO") +
            "  ·  device linked: " + (if (paired) "yes" else "NO") + "  ·  phone control: " + (if (running) "on" else "OFF") + "   (tap for details)"
    }

    /** Sign in without any browser jump-back: the app shows a code, the user types it at miradge.in/link. */
    private fun startCodeSignIn() {
        Diag.trace(this, "signin: code requested")
        val rnd = SecureRandom()
        val state = ByteArray(32).also { rnd.nextBytes(it) }.let(::b64)
        val verifier = ByteArray(32).also { rnd.nextBytes(it) }.let(::b64)
        val challenge = b64(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)))
        getSharedPreferences("miradge", MODE_PRIVATE).edit()
            .putString("signin_state", state).putString("signin_verifier", verifier)
            .putLong("signin_at", System.currentTimeMillis()).apply()
        Thread {
            var code: String? = null
            var problem = ""
            try {
                val c = URL("https://www.miradge.in/api/agent/link-start").openConnection() as HttpURLConnection
                try {
                    c.requestMethod = "POST"; c.connectTimeout = 10000; c.readTimeout = 10000; c.doOutput = true
                    c.setRequestProperty("Content-Type", "application/json")
                    c.outputStream.use { it.write(JSONObject().put("challenge", challenge).put("state", state).toString().toByteArray()) }
                    if (c.responseCode == 200) code = JSONObject(c.inputStream.bufferedReader().readText()).optString("code")
                    else problem = "server answered " + c.responseCode
                } finally { c.disconnect() }
            } catch (e: Exception) { problem = "no connection to MIRADGE (" + e.javaClass.simpleName + ")" }
            runOnUiThread {
                if (code.isNullOrBlank()) {
                    Diag.trace(this, "signin: code failed " + problem)
                    android.widget.Toast.makeText(this, "Could not get a code: " + problem, android.widget.Toast.LENGTH_LONG).show()
                } else {
                    Diag.trace(this, "signin: code shown")
                    pollSignIn()
                    android.app.AlertDialog.Builder(this)
                        .setTitle("Your code: " + code)
                        .setMessage("1. Tap Open MIRADGE (or go to miradge.in/link in Chrome).\n2. Sign in if asked.\n3. Type this code and tap Connect.\n\nThen come back here. This app signs in by itself.")
                        .setPositiveButton("Open MIRADGE") { _, _ ->
                            try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.miradge.in/link"))) } catch (_: Exception) {}
                        }
                        .setNegativeButton("Close", null).show()
                }
            }
        }.start()
    }

    private fun showStatusDialog() {
        Diag.trace(this, "status opened")
        val tail = Diag.tail(this, 14).ifBlank { "(no events yet)" }
        android.app.AlertDialog.Builder(this)
            .setTitle("MIRADGE " + versionName())
            .setMessage("Signed in: " + !Prefs.token(this).isNullOrBlank() + "\nDevice linked: " + !Prefs.fabricToken(this).isNullOrBlank() + "\nPhone control running: " + serviceReachable() + "\n\nLast events:\n" + tail)
            .setPositiveButton("Send to MIRADGE support") { _, _ ->
                Diag.uploadNow(this) { r -> runOnUiThread { android.widget.Toast.makeText(this, "Report: " + r, android.widget.Toast.LENGTH_LONG).show() } }
            }
            .setNeutralButton(if (Prefs.token(this).isNullOrBlank()) "Sign in with a code" else "Close") { _, _ -> if (Prefs.token(this).isNullOrBlank()) startCodeSignIn() }
            .setNegativeButton("Close", null).show()
    }

    override fun onResume() {
        super.onResume()
        val running = serviceReachable()
        Diag.trace(this, "resume: reachable=" + running + " enabled=" + MiradgeAccessibilityService.enabledInSettings(this) + " mic=" + (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) + " always=" + Prefs.always(this) + " appToken=" + !Prefs.token(this).isNullOrBlank() + " fabricToken=" + !Prefs.fabricToken(this).isNullOrBlank())
        Diag.upload(this)
        refreshStatus()
        if (getSharedPreferences("miradge", MODE_PRIVATE).getString("signin_state", null) != null) pollSignIn()
        setup.text = if (!running && MiradgeAccessibilityService.enabledInSettings(this)) "Phone control is not running. Tap to fix" else "Turn on phone control"
        if (running) KeepAliveService.start(this)
        setup.visibility = if (running) android.view.View.GONE else android.view.View.VISIBLE
    }

    override fun onDestroy() {
        if (current?.get() === this) current = null
        super.onDestroy()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() { if (web.canGoBack()) web.goBack() else super.onBackPressed() }

    /** What the MIRADGE page can ask the app to do. Only usable while miradge.in is showing. */
    inner class Bridge {
        // The bridge runs on a background thread and a WebView may only be touched on the UI thread,
        // so trust is tracked from page loads (UI thread) and only read here.
        private fun trusted() = pageTrusted

        @JavascriptInterface fun setToken(token: String?) {
            if (trusted()) { Prefs.setToken(this@MainActivity, token); runOnUiThread { refreshStatus() } }
            else Diag.trace(this@MainActivity, "bridge: setToken ignored (page not trusted)")
        }
        @JavascriptInterface fun status(): String =
            JSONObject().put("app", true).put("control", serviceReachable()).put("enabled", MiradgeAccessibilityService.enabledInSettings(this@MainActivity))
                .put("running", MiradgeAccessibilityService.instance?.agent?.isRunning() == true).toString()
        @JavascriptInterface fun startAgent(goal: String): Boolean {
            if (!trusted()) return false
            val s = MiradgeAccessibilityService.instance
            if (s != null) { s.handleCommand(goal.take(2000)); return true }
            if (!Link.heartbeat(this@MainActivity).first) return false
            Link.send(this@MainActivity, "goal", goal.take(2000)); return true
        }
        @JavascriptInterface fun setAlwaysListening(on: Boolean) { if (trusted()) runOnUiThread { val s = MiradgeAccessibilityService.instance; if (s != null) s.setAlwaysListening(on) else Link.send(this@MainActivity, "always", on) } }
        @JavascriptInterface fun listen() { if (trusted()) runOnUiThread { val s = MiradgeAccessibilityService.instance; if (s != null) s.toggleListening() else Link.send(this@MainActivity, "listen", true) } }
        @JavascriptInterface fun stopAgent() { if (trusted()) MiradgeAccessibilityService.instance?.agent?.stop() }
        // Opens a fixed miradge.in page in the browser with fresh one-time values; it exposes nothing, so it
        // does not need the page-trust check that guards the token and control calls.
        @JavascriptInterface fun signInInBrowser(mode: String?) {
            Diag.trace(this@MainActivity, "bridge: signInInBrowser called (trusted=" + trusted() + ")")
            runOnUiThread { startBrowserSignIn(if (mode == "signup") "signup" else "signin") }
        }
        @JavascriptInterface fun openControlSettings() { if (trusted()) runOnUiThread { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) } }
    }

    private fun sendGoal(goal: String) {
        // The page exposes window.miradgeSend; the goal is passed as a JSON string, never spliced into script.
        web.evaluateJavascript("window.miradgeSend && window.miradgeSend(" + JSONObject.quote(goal) + ")", null)
    }

    companion object {
        private const val FILE_REQUEST = 77
        const val REMOTE_URL = "https://www.miradge.in/remote"
        private var current: WeakReference<MainActivity>? = null

        /** Sends a spoken goal to the user's PC through the signed-in page. False if the app is not open. */
        fun sendToPc(goal: String): Boolean {
            val activity = current?.get() ?: return false
            activity.runOnUiThread { activity.sendGoal(goal) }
            return true
        }
    }
}
