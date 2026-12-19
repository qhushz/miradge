package com.miradge.agent

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Lets the user's PC (or the web remote) send work to this phone. While the accessibility service is alive it
 * checks for tasks addressed to the phone and runs them with the normal phone agent. It authenticates with a
 * phone-only device token, so it keeps working after the app is closed and the sign-in token has expired.
 */
object MeshPoller {
    private const val BASE = "https://miradge.in/api/agent/"
    @Volatile private var thread: Thread? = null

    fun start(service: MiradgeAccessibilityService) {
        if (thread?.isAlive == true) return
        val t = Thread {
            Prefs.log(service, "mesh poller started")
            while (!Thread.currentThread().isInterrupted && MiradgeAccessibilityService.instance === service) {
                try { tick(service) } catch (e: InterruptedException) { return@Thread } catch (_: Exception) {}
                try { Thread.sleep(6000) } catch (_: InterruptedException) { return@Thread }
            }
        }
        t.isDaemon = true
        thread = t
        t.start()
    }

    fun stop() { thread?.interrupt(); thread = null }

    private fun tick(service: MiradgeAccessibilityService) {
        if (Prefs.deviceToken(service) == null && !pair(service)) return
        val token = Prefs.deviceToken(service) ?: return
        if (service.agent.isRunning()) return
        val r = call("GET", BASE + "tasks?status=pending&kinds=desktop&target=phone", token, null)
        if (r.first == 401) { Prefs.setDeviceToken(service, null); return }
        if (r.first !in 200..299) return
        val tasks = JSONObject(r.second).optJSONArray("tasks") ?: return
        if (tasks.length() == 0) return
        val task = tasks.optJSONObject(0) ?: return
        val goal = task.optJSONObject("instructions")?.optString("goal").orEmpty().ifBlank { task.optString("title") }
        if (goal.isBlank()) return
        Prefs.log(service, "task from PC")
        service.main.post { service.agent.start(goal, task.optString("id")) }
        Thread.sleep(3000)
    }

    /** Sends a spoken goal to the PC with the phone's own token, so it works with the app closed. Runs off the main thread. */
    fun sendToPc(service: MiradgeAccessibilityService, goal: String) {
        Thread {
            val ok = try {
                if (Prefs.deviceToken(service) == null) pair(service)
                val token = Prefs.deviceToken(service)
                if (token == null) false else {
                    val body = JSONObject().put("kind", "desktop").put("title", ("Phone: " + goal).take(200))
                        .put("instructions", JSONObject().put("goal", goal.take(4000)).put("actions", org.json.JSONArray()).put("target", "pc").put("source", "phone"))
                    call("POST", BASE + "tasks", token, body.toString()).first in 200..299
                }
            } catch (_: Exception) { false }
            service.main.post { service.say(if (ok) "Sent to your computer" else "I could not reach your computer. Open the MIRADGE app and sign in.") }
        }.start()
    }

    /** Needs the signed-in app token once; after that the phone token is all it uses. */
    private fun pair(service: MiradgeAccessibilityService): Boolean {
        val jwt = Prefs.token(service) ?: return false
        val r = call("POST", BASE + "pair", jwt, JSONObject().put("name", "MIRADGE Phone").toString())
        if (r.first !in 200..299) return false
        val raw = JSONObject(r.second).optString("token")
        if (raw.isBlank()) return false
        Prefs.setDeviceToken(service, raw)
        Prefs.log(service, "phone paired")
        return true
    }

    private fun call(method: String, url: String, token: String, body: String?): Pair<Int, String> {
        val c = URL(url).openConnection() as HttpURLConnection
        try {
            c.requestMethod = method
            c.connectTimeout = 15000; c.readTimeout = 20000
            c.setRequestProperty("Authorization", "Bearer $token")
            if (body != null) { c.doOutput = true; c.setRequestProperty("Content-Type", "application/json"); c.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) } }
            val code = c.responseCode
            val text = (if (code in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() }.orEmpty()
            return code to text
        } finally { c.disconnect() }
    }
}
