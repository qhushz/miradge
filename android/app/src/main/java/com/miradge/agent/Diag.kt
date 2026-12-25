package com.miradge.agent

import android.content.Context
import android.os.Build
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

/**
 * A short support trace (step names, page paths, error codes, service state). It never holds tokens,
 * passwords or query strings. It is sent to MIRADGE so a failure can be fixed from facts, not guesses.
 */
object Diag {
    private const val FILE = "miradge_diag"
    private const val MAX_LINES = 80
    @Volatile private var lastUpload = 0L

    @Synchronized fun trace(c: Context, line: String) {
        val sp = c.getSharedPreferences(FILE, Context.MODE_PRIVATE)
        val stamp = java.text.SimpleDateFormat("MM-dd HH:mm:ss", java.util.Locale.US).format(java.util.Date())
        val all = (sp.getString("trace", "") ?: "").lines().filter { it.isNotBlank() }.takeLast(MAX_LINES - 1) + "$stamp ${line.take(300)}"
        sp.edit().putString("trace", all.joinToString("\n")).apply()
    }

    fun install(c: Context): String {
        val sp = c.getSharedPreferences(FILE, Context.MODE_PRIVATE)
        return sp.getString("install", null) ?: UUID.randomUUID().toString().also { sp.edit().putString("install", it).apply() }
    }

    /** Sends the trace in the background; at most once every 20 seconds unless forced. */
    fun upload(c: Context, force: Boolean = false) {
        val now = System.currentTimeMillis()
        if (!force && now - lastUpload < 20_000) return
        lastUpload = now
        val app = c.applicationContext
        val log = app.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString("trace", "").orEmpty()
        if (log.isBlank()) return
        Thread {
            try {
                val body = JSONObject().put("install", install(app)).put("version", try { app.packageManager.getPackageInfo(app.packageName, 0).versionName ?: "" } catch (_: Exception) { "" })
                    .put("device", Build.MANUFACTURER + " " + Build.MODEL + " Android " + Build.VERSION.RELEASE).put("log", log).toString()
                val conn = URL("https://www.miradge.in/api/app-diag").openConnection() as HttpURLConnection
                try {
                    conn.requestMethod = "POST"; conn.connectTimeout = 10000; conn.readTimeout = 10000; conn.doOutput = true
                    conn.setRequestProperty("Content-Type", "application/json")
                    conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                    conn.responseCode
                } finally { conn.disconnect() }
            } catch (_: Exception) {}
        }.start()
    }

    fun tail(c: Context, n: Int): String =
        c.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString("trace", "").orEmpty().lines().takeLast(n).joinToString("\n")

    /** Manual send from the status bar: reports what the server answered, so a broken upload is visible. */
    fun uploadNow(c: Context, done: (String) -> Unit) {
        val app = c.applicationContext
        val log = app.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString("trace", "").orEmpty().ifBlank { "(empty)" }
        Thread {
            val result = try {
                val body = JSONObject().put("install", install(app)).put("version", try { app.packageManager.getPackageInfo(app.packageName, 0).versionName ?: "" } catch (_: Exception) { "" })
                    .put("device", Build.MANUFACTURER + " " + Build.MODEL + " Android " + Build.VERSION.RELEASE).put("log", log).toString()
                val conn = URL("https://www.miradge.in/api/app-diag").openConnection() as HttpURLConnection
                try {
                    conn.requestMethod = "POST"; conn.connectTimeout = 10000; conn.readTimeout = 10000; conn.doOutput = true
                    conn.setRequestProperty("Content-Type", "application/json")
                    conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                    "server answered " + conn.responseCode
                } finally { conn.disconnect() }
            } catch (e: Exception) { "could not reach server: " + e.javaClass.simpleName + " " + (e.message ?: "") }
            done(result)
        }.start()
    }
}
