package com.miradge.agent

import android.content.Context
import android.content.Intent
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * The phone agent loop: look at the screen, ask MIRADGE's brain (server side, on the user's plan or their own
 * API keys) for the next action, do it, look again. Same shape as the desktop agent's observe, think, act loop.
 */
class PhoneAgent(private val service: MiradgeAccessibilityService) {
    @Volatile private var running = false
    @Volatile private var cancelled = false

    fun isRunning() = running
    fun stop() { cancelled = true }

    fun start(goal: String, meshTaskId: String? = null) {
        if (running) return
        running = true; cancelled = false
        Thread {
            try { run(goal, meshTaskId) } catch (e: Exception) { finish(null, false, "Something went wrong: " + (e.message ?: "unknown")) }
            finally { running = false; service.agentStateChanged() }
        }.start()
        service.agentStateChanged()
    }

    private fun run(startGoal: String, meshTaskId: String?) {
        // The phone's own long-lived device token works with the app closed; the sign-in token expires in about an hour.
        val token = Prefs.deviceToken(service) ?: Prefs.token(service)
        if (token.isNullOrBlank()) { finish(null, false, "Open the MIRADGE app and sign in first."); return }
        var goal = startGoal
        val beginBody = JSONObject().put("begin", true).put("goal", goal)
        if (meshTaskId != null) beginBody.put("meshTaskId", meshTaskId)
        val begin = post(token, beginBody)
        if (begin.code !in 200..299) { finish(null, false, begin.message()); return }
        if (meshTaskId != null) begin.json.optString("goal").takeIf { it.isNotBlank() }?.let { goal = it }
        emit("start", goal)
        val taskId = begin.json.optString("taskId")
        if (taskId.isEmpty()) { finish(null, false, "Could not start the task."); return }

        val history = ArrayList<String>()
        for (n in 1..MAX_STEPS) {
            if (cancelled) { finish(taskId, false, "Stopped."); return }
            val obs = service.observeScreen()
            val body = JSONObject().put("taskId", taskId).put("screen", obs.json).put("history", JSONArray(history.takeLast(8)))
            if (needsVision(goal, obs.json)) service.screenshotDataUrl()?.let { body.put("screenshotData", it) }
            val reply = post(token, body)
            if (reply.code !in 200..299) { finish(taskId, false, reply.message()); return }
            val step = reply.json.optJSONObject("step") ?: run { finish(taskId, false, "The brain sent nothing back."); return }
            val summary = step.optString("summary")
            emit("step", summary)
            service.showStep(summary)
            if (step.optBoolean("done")) { finish(taskId, true, summary); return }

            val action = step.optJSONArray("actions")?.optJSONObject(0)
            if (action == null) { history.add("(no action) $summary"); continue }
            if (step.optBoolean("requiresApproval") && !confirm(describe(action))) { finish(taskId, false, "Okay, I stopped before that."); return }
            if (cancelled) { finish(taskId, false, "Stopped."); return }
            val result = service.perform(action, obs)
            history.add(summary + " -> " + result)
            Thread.sleep(if (action.optString("action") == "wait") 100 else 650)
        }
        finish(taskId, false, "I reached the step limit. Tell me what to do next.")
    }

    /** Photos, videos and text drawn as pixels are invisible to the element list, so send a screenshot then. */
    private fun needsVision(goal: String, screenJson: String): Boolean {
        if (screenJson.contains("\"pwd\":true")) return false
        if (VISUAL.containsMatchIn(goal)) return true
        return try { (JSONObject(screenJson).optJSONArray("elements")?.length() ?: 0) < 8 } catch (_: Exception) { false }
    }

    private fun describe(a: JSONObject): String = when (a.optString("action")) {
        "click" -> "tap " + a.optString("label", "this button")
        "type" -> "type into " + a.optString("label", "the field")
        else -> a.optString("action")
    }

    private fun confirm(what: String): Boolean {
        val latch = CountDownLatch(1)
        var yes = false
        service.askYesNo("I want to $what. Should I?") { yes = it; latch.countDown() }
        return latch.await(40, TimeUnit.SECONDS) && yes
    }

    private fun finish(taskId: String?, ok: Boolean, message: String) {
        val token = Prefs.deviceToken(service) ?: Prefs.token(service)
        if (taskId != null && token != null) {
            try { post(token, JSONObject().put("taskId", taskId).put("outcome", if (ok) "completed" else "failed").put("message", message)) } catch (_: Exception) {}
        }
        emit(if (ok) "done" else "error", message)
        service.say(message)
    }

    private fun emit(type: String, text: String) {
        listener?.invoke(JSONObject().put("type", type).put("text", text).toString())
    }

    private class Reply(val code: Int, val json: JSONObject) {
        fun message(): String = json.optString("message").ifEmpty { json.optString("error") }.ifEmpty { "Request failed ($code)." }
    }

    private fun post(token: String, body: JSONObject): Reply {
        val c = URL(ENDPOINT).openConnection() as HttpURLConnection
        try {
            c.requestMethod = "POST"
            c.connectTimeout = 15000; c.readTimeout = 70000
            c.doOutput = true
            c.setRequestProperty("Authorization", "Bearer $token")
            c.setRequestProperty("Content-Type", "application/json")
            c.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val code = c.responseCode
            val stream = if (code in 200..299) c.inputStream else c.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            val json = try { JSONObject(text) } catch (_: Exception) { JSONObject() }
            return Reply(code, json)
        } finally { c.disconnect() }
    }

    companion object {
        const val ENDPOINT = "https://miradge.in/api/agent/phone-step"
        const val MAX_STEPS = 25
        private val VISUAL = Regex("(photo|picture|image|video|screen|dekh|dikh|kya hai|what is|what's|whats|read|padh|likha|written|mean|matlab|show|play|song|logo|color|colour)", RegexOption.IGNORE_CASE)
        /** Set by the app so the chat page can show live progress. */
        @Volatile var listener: ((String) -> Unit)? = null
    }
}

/** Lets the app and the accessibility service talk even if Android runs them in different processes. */
object Link {
    const val ACTION = "com.miradge.agent.CMD"
    private fun file(c: Context, name: String) = java.io.File(c.filesDir, name)

    fun beat(c: Context) { try { file(c, "heartbeat.txt").writeText(android.os.Process.myPid().toString() + "," + System.currentTimeMillis()) } catch (_: Exception) {} }

    /** (alive, description) from the service's last heartbeat. */
    fun heartbeat(c: Context): Pair<Boolean, String> {
        return try {
            val parts = file(c, "heartbeat.txt").readText().split(",")
            val age = (System.currentTimeMillis() - parts[1].toLong()) / 1000
            (age < 20) to "service pid ${parts[0]}, last alive ${age}s ago, app pid ${android.os.Process.myPid()}"
        } catch (_: Exception) { false to "no heartbeat yet, app pid ${android.os.Process.myPid()}" }
    }

    fun key(c: Context): String {
        val f = file(c, "cmd.key")
        return try { f.readText().ifBlank { throw Exception() } } catch (_: Exception) {
            val k = java.util.UUID.randomUUID().toString(); try { f.writeText(k) } catch (_: Exception) {}; k
        }
    }

    fun send(c: Context, extra: String, value: Any) {
        val i = Intent(ACTION).setPackage(c.packageName).putExtra("key", key(c))
        when (value) { is Boolean -> i.putExtra(extra, value); else -> i.putExtra(extra, value.toString()) }
        c.sendBroadcast(i)
    }
}

object Prefs {
    private const val FILE = "miradge"
    fun always(c: Context) = c.getSharedPreferences(FILE, Context.MODE_PRIVATE).getBoolean("always", true)
    fun setAlways(c: Context, on: Boolean) { c.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putBoolean("always", on).apply() }

    /** Tiny lifecycle log so "it says on but does nothing" can be diagnosed from the app itself. */
    fun log(c: Context, line: String) {
        val sp = c.getSharedPreferences(FILE, Context.MODE_PRIVATE)
        val stamp = java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.US).format(java.util.Date())
        val all = (sp.getString("diag", "") ?: "").lines().filter { it.isNotBlank() }.takeLast(7) + "$stamp $line"
        sp.edit().putString("diag", all.joinToString("\n")).apply()
    }
    fun diag(c: Context): String = c.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString("diag", "") ?: ""
    fun token(c: Context): String? = c.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString("token", null)
    fun deviceToken(c: Context): String? = c.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString("deviceToken", null)
    fun setDeviceToken(c: Context, t: String?) {
        c.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().apply { if (t.isNullOrBlank()) remove("deviceToken") else putString("deviceToken", t) }.apply()
    }
    fun setToken(c: Context, t: String?) {
        c.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().apply { if (t.isNullOrBlank()) remove("token") else putString("token", t) }.apply()
    }
}
