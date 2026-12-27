package com.miradge.agent

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Sends a goal from this phone straight to the user's linked Windows computer.
 * It talks to MIRADGE Cloud with the phone's own device token, so it works from the background and with the
 * screen off; nothing depends on the MIRADGE app being open.
 */
object PcLink {
    private const val ENDPOINT = "https://www.miradge.in/api/agent/fabric"

    /** Runs off the main thread; [done] gets a short sentence that is safe to say out loud. */
    fun send(c: Context, goal: String, done: (String) -> Unit) {
        val app = c.applicationContext
        Thread { done(try { sendNow(app, goal) } catch (_: Exception) { "I could not reach MIRADGE. Check the internet and try again." }) }.start()
    }

    private fun open(token: String, method: String): HttpURLConnection {
        val conn = URL(ENDPOINT).openConnection() as HttpURLConnection
        conn.requestMethod = method
        conn.connectTimeout = 8000
        conn.readTimeout = 15000
        conn.setRequestProperty("Authorization", "Bearer $token")
        conn.setRequestProperty("Accept", "application/json")
        return conn
    }

    private fun sendNow(c: Context, goal: String): String {
        val token = Prefs.fabricToken(c)?.takeIf { it.isNotBlank() }
            ?: return "This phone is not linked to MIRADGE yet. Open the app and sign in."
        val list = open(token, "GET")
        if (list.responseCode != 200) return "I could not check your computer. Open the MIRADGE app and sign in again."
        val devices: JSONArray = JSONObject(list.inputStream.bufferedReader().readText()).optJSONArray("devices") ?: JSONArray()
        var online: String? = null
        var anyPc = false
        for (i in 0 until devices.length()) {
            val d = devices.optJSONObject(i) ?: continue
            if (d.optString("platform") != "desktop" || !d.isNull("revoked_at")) continue
            anyPc = true
            if (d.optBoolean("online") && online == null) online = d.optString("id")
        }
        if (online == null) return if (anyPc) "Your computer is offline. Open MIRADGE on it and try again." else "No computer is linked yet. Install MIRADGE on your PC and sign in with a code."
        val post = open(token, "POST")
        post.doOutput = true
        post.setRequestProperty("Content-Type", "application/json")
        post.outputStream.use { it.write(JSONObject().put("targetDeviceId", online).put("goal", goal.take(4000)).toString().toByteArray()) }
        val code = post.responseCode
        if (code == 201 || code == 200) return "Sent to your computer."
        val body = try { (if (code >= 400) post.errorStream else post.inputStream)?.bufferedReader()?.readText().orEmpty() } catch (_: Exception) { "" }
        val reason = try { JSONObject(body).optString("error") } catch (_: Exception) { "" }
        return when {
            code == 409 -> "Your computer is offline. Open MIRADGE on it and try again."
            reason.contains("allowance", ignoreCase = true) || code == 402 || code == 429 -> "Your agent allowance is used up. Upgrade or wait for the next reset."
            reason.isNotBlank() -> reason.take(120)
            else -> "Your computer did not accept the task."
        }
    }
}
