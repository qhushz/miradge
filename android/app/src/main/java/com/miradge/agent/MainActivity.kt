package com.miradge.agent

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import org.json.JSONObject
import java.lang.ref.WeakReference

/**
 * Shell around https://miradge.in/remote (sign-in, tasks, voice to your PC) plus the one-time setup of
 * phone control: allow the microphone and turn on the MIRADGE accessibility service.
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var setup: Button

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        current = WeakReference(this)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundColor(Color.BLACK) }

        setup = Button(this).apply {
            text = "Turn on phone control"
            setOnClickListener { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
        }
        root.addView(setup, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { gravity = Gravity.CENTER })

        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            webViewClient = object : WebViewClient() {
                // Stay on miradge.in; anything else opens outside the app.
                override fun shouldOverrideUrlLoading(view: WebView, request: android.webkit.WebResourceRequest): Boolean {
                    val host = request.url.host.orEmpty()
                    if (host == "miradge.in" || host.endsWith(".miradge.in") || host.endsWith(".supabase.co")) return false
                    startActivity(Intent(Intent.ACTION_VIEW, request.url)); return true
                }
            }
            webChromeClient = WebChromeClient()
            loadUrl(REMOTE_URL)
        }
        root.addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)

        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 1)
        }
    }

    override fun onResume() {
        super.onResume()
        setup.visibility = if (MiradgeAccessibilityService.isRunning()) android.view.View.GONE else android.view.View.VISIBLE
    }

    override fun onDestroy() {
        if (current?.get() === this) current = null
        super.onDestroy()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() { if (web.canGoBack()) web.goBack() else super.onBackPressed() }

    private fun sendGoal(goal: String) {
        // The page exposes window.miradgeSend; the goal is passed as a JSON string, never spliced into script.
        web.evaluateJavascript("window.miradgeSend && window.miradgeSend(" + JSONObject.quote(goal) + ")", null)
    }

    companion object {
        const val REMOTE_URL = "https://miradge.in/remote"
        private var current: WeakReference<MainActivity>? = null

        /** Sends a spoken goal to the user's PC through the signed-in page. False if the app is not open. */
        fun sendToPc(goal: String): Boolean {
            val activity = current?.get() ?: return false
            activity.runOnUiThread { activity.sendGoal(goal) }
            return true
        }
    }
}
