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
    @Volatile private var remotePolling = false
    @Volatile private var activeRemoteTaskId: String? = null

    fun isRunning() = running
    fun stop() { cancelled = true }

    fun start(goal: String) = startTask(goal, null)

    private fun startTask(goal: String, remoteTaskId: String?) {
        if (running) return
        running = true; cancelled = false
        activeRemoteTaskId = remoteTaskId
        Thread {
            try { run(goal, remoteTaskId) } catch (e: Exception) { finish(remoteTaskId, false, "Something went wrong: " + (e.message ?: "unknown")) }
            finally { running = false; activeRemoteTaskId = null; service.agentStateChanged() }
        }.start()
        service.agentStateChanged()
    }

    /** Pair this phone separately from its user session, then receive only tasks assigned to it. */
    fun startRemotePolling() {
        if (remotePolling) return
        remotePolling = true
        Thread {
            while (remotePolling) {
                try {
                    ensureFabricPairing()
                    if (!running) pollRemoteTask()
                    val got = FileTransfer.receive(service)
                    if (got.isNotEmpty()) service.say(if (got.size == 1) "Got " + got[0] + " from your computer. It is in Downloads, MIRADGE." else "Got " + got.size + " files from your computer.")
                } catch (e: Exception) {
                    Prefs.log(service, "remote task poll: " + (e.message ?: "error"))
                }
                try { Thread.sleep(5000) } catch (_: InterruptedException) { break }
            }
        }.start()
    }

    fun stopRemotePolling() { remotePolling = false }

    private fun ensureFabricPairing() {
        if (!Prefs.fabricToken(service).isNullOrBlank()) return
        val userToken = Prefs.token(service) ?: return
        val c = URL(PAIR_ENDPOINT).openConnection() as HttpURLConnection
        try {
            c.requestMethod = "POST"; c.connectTimeout = 10000; c.readTimeout = 15000; c.doOutput = true
            c.setRequestProperty("Authorization", "Bearer $userToken")
            c.setRequestProperty("Content-Type", "application/json")
            c.outputStream.use { it.write(JSONObject().put("platform", "android").put("name", "MIRADGE Android").toString().toByteArray(Charsets.UTF_8)) }
            val code = c.responseCode
            val stream = if (code in 200..299) c.inputStream else c.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            val json = try { JSONObject(text) } catch (_: Exception) { JSONObject() }
            if (code !in 200..299) throw IllegalStateException(json.optString("error", "Phone pairing failed ($code)."))
            val device = json.optJSONObject("device") ?: throw IllegalStateException("Phone pairing returned no device.")
            Prefs.setFabricDeviceId(service, device.optString("id"))
            Prefs.setFabricToken(service, json.optString("token"))
            Prefs.log(service, "phone paired to device fabric")
        } finally { c.disconnect() }
    }

    private fun pollRemoteTask() {
        val fabricToken = Prefs.fabricToken(service) ?: return
        val c = URL(TASKS_ENDPOINT + "?kind=desktop&status=pending").openConnection() as HttpURLConnection
        try {
            c.requestMethod = "GET"; c.connectTimeout = 10000; c.readTimeout = 15000
            c.setRequestProperty("X-MIRADGE-AGENT-TOKEN", fabricToken)
            val code = c.responseCode
            val stream = if (code in 200..299) c.inputStream else c.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            if (code !in 200..299) throw IllegalStateException("Phone queue returned $code.")
            val tasks = JSONObject(text).optJSONArray("tasks") ?: return
            for (index in 0 until tasks.length()) {
                val task = tasks.optJSONObject(index) ?: continue
                val instructions = task.optJSONObject("instructions") ?: continue
                val dispatch = instructions.optJSONObject("dispatch") ?: continue
                if (dispatch.optString("targetPlatform") != "android" ||
                    dispatch.optString("targetDeviceId") != Prefs.fabricDeviceId(service)) continue
                val id = task.optString("id")
                val goal = instructions.optString("goal").trim()
                if (id.isNotEmpty() && goal.isNotEmpty()) {
                    Prefs.log(service, "received remote task " + id.take(8))
                    startTask(goal, id)
                    return
                }
            }
        } finally { c.disconnect() }
    }

    private fun claimRemoteTask(taskId: String, fabricToken: String): Reply {
        val c = URL(TASKS_ENDPOINT).openConnection() as HttpURLConnection
        try {
            c.requestMethod = "POST"; c.setRequestProperty("X-HTTP-Method-Override", "PATCH"); c.connectTimeout = 10000; c.readTimeout = 15000; c.doOutput = true
            c.setRequestProperty("X-MIRADGE-AGENT-TOKEN", fabricToken)
            c.setRequestProperty("Content-Type", "application/json")
            c.outputStream.use { it.write(JSONObject().put("taskId", taskId).put("status", "executing").toString().toByteArray(Charsets.UTF_8)) }
            val code = c.responseCode
            val stream = if (code in 200..299) c.inputStream else c.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            return Reply(code, try { JSONObject(text) } catch (_: Exception) { JSONObject() })
        } finally { c.disconnect() }
    }

    private fun run(goal: String, remoteTaskId: String?) {
        // The sign-in token expires in about an hour; the phone's own device token keeps working with the app closed.
        val token = Prefs.fabricToken(service)?.takeIf { it.isNotBlank() } ?: Prefs.token(service)
        Prefs.log(service, "task start: auth=" + (if (token.isNullOrBlank()) "none" else if (token == Prefs.fabricToken(service)) "device" else "app") + " remote=" + (remoteTaskId != null))
        if (token.isNullOrBlank()) { finish(null, false, "Open the MIRADGE app and sign in first."); return }
        emit("start", goal)

        val taskId = if (remoteTaskId == null) {
            val begin = post(token, JSONObject().put("begin", true).put("goal", goal))
            if (begin.code !in 200..299) { finish(null, false, begin.message()); return }
            begin.json.optString("taskId").also { if (it.isEmpty()) { finish(null, false, "Could not start the task."); return } }
        } else {
            val fabricToken = Prefs.fabricToken(service)
            if (fabricToken.isNullOrBlank()) { finish(remoteTaskId, false, "This phone is not paired to MIRADGE Cloud."); return }
            val claim = claimRemoteTask(remoteTaskId, fabricToken)
            if (claim.code !in 200..299) { Prefs.log(service, "remote task claim failed " + claim.code); return }
            remoteTaskId
        }

        val history = ArrayList<String>()
        var lastSig = ""
        var acted = false
        val startedAt = System.currentTimeMillis()
        var handBacks = 0
        var sameRepeats = 0
        var lastAction = ""
        for (n in 1..MAX_STEPS) {
            if (cancelled) { finish(taskId, false, "Stopped."); return }
            if (System.currentTimeMillis() - startedAt > MAX_MILLIS) { finish(taskId, false, "This is taking too long, so I stopped. Tell me what to do next."); return }
            var obs = service.observeScreen()
            // Captcha, OTP or a password box: the person does that part, then we carry on.
            val needs = handBackReason(obs.json)
            if (needs != null && handBacks < 3) {
                handBacks++
                if (!handBack(needs)) { finish(taskId, false, "Okay, I stopped there."); return }
                history.add("(the person handled the $needs themselves and said they are done)")
                obs = service.observeScreen()
            }
            // Verify the last step: if we acted and the screen is identical, say so, so the planner changes approach.
            val sig = obs.json.hashCode().toString()
            if (acted && sig == lastSig) history.add("(screen did not change after the last step; try a different approach)")
            lastSig = sig
            val body = JSONObject().put("taskId", taskId).put("screen", obs.json).put("history", JSONArray(history.takeLast(8)))
            if (activeRemoteTaskId == taskId) body.put("deviceId", Prefs.fabricDeviceId(service))
            if (needsVision(goal, obs.json)) service.screenshotDataUrl()?.let { body.put("screenshotData", it) }
            val reply = post(token, body)
            if (reply.code !in 200..299) { finish(taskId, false, reply.message()); return }
            val step = reply.json.optJSONObject("step") ?: run { finish(taskId, false, "The brain sent nothing back."); return }
            val summary = step.optString("summary")
            emit("step", summary)
            service.showStep(summary)
            if (step.optBoolean("done")) { finish(taskId, true, summary); return }

            val list = step.optJSONArray("actions")
            val first = list?.optJSONObject(0)
            if (first == null) { history.add("(no action) $summary"); acted = false; continue }
            // A risky action always arrives alone, so approval covers exactly what runs.
            if (step.optBoolean("requiresApproval") && !confirm(describe(first))) { finish(taskId, false, "Okay, I stopped before that."); return }
            // The same action on the same screen again and again means we are stuck: stop instead of burning steps.
            val actionSig = first.toString() + "@" + sig
            sameRepeats = if (actionSig == lastAction) sameRepeats + 1 else 0
            lastAction = actionSig
            if (sameRepeats >= 3) { finish(taskId, false, "I am stuck repeating the same step, so I stopped. Tell me what to do next."); return }
            acted = (0 until (list?.length() ?: 0)).any { list!!.optJSONObject(it)?.optString("action") !in listOf("wait", "read") }
            for (k in 0 until (list?.length() ?: 0)) {
                if (cancelled) { finish(taskId, false, "Stopped."); return }
                val action = list!!.optJSONObject(k) ?: break
                val result = service.perform(action, obs)
                history.add((if (k == 0) summary else "…") + " " + action.optString("action") + " -> " + result)
                if (result.startsWith("refused") || result.startsWith("no ") || result.contains("failed") || result.contains("not found")) break
                // Wait only as long as the screen usually needs to react, then look again.
                Thread.sleep(settleMs(action.optString("action")))
            }
        }
        finish(taskId, false, "I reached the step limit. Tell me what to do next.")
    }

    private fun settleMs(action: String): Long = when (action) {
        "wait", "read" -> 50
        "open_app" -> 900
        "click" -> 380
        else -> 220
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

    /** Returns "OTP", "captcha" or "password" when the screen is waiting for something only the person may enter. */
    private fun handBackReason(screenJson: String): String? {
        return try {
            val arr = JSONObject(screenJson).optJSONArray("elements") ?: return null
            for (i in 0 until arr.length()) {
                val e = arr.optJSONObject(i) ?: continue
                if (!e.optBoolean("e")) continue
                if (e.optBoolean("pwd")) return "password"
                val m = HAND_BACK.find(e.optString("n")) ?: continue
                return if (m.value.contains("captcha", true)) "captcha" else "OTP"
            }
            null
        } catch (_: Exception) { null }
    }

    private fun handBack(what: String): Boolean {
        val latch = CountDownLatch(1)
        var done = false
        service.askYesNo("Your turn: please enter the $what yourself. Say done when you are finished.") { done = it; latch.countDown() }
        return latch.await(180, TimeUnit.SECONDS) && done
    }

    private fun confirm(what: String): Boolean {
        val latch = CountDownLatch(1)
        var yes = false
        service.askYesNo("I want to $what. Should I?") { yes = it; latch.countDown() }
        return latch.await(40, TimeUnit.SECONDS) && yes
    }

    private fun finish(taskId: String?, ok: Boolean, message: String) {
        Prefs.log(service, "task " + (if (ok) "done: " else "FAILED: ") + message.take(160))
        Diag.upload(service, true)
        val token = Prefs.fabricToken(service)?.takeIf { it.isNotBlank() } ?: Prefs.token(service)
        if (taskId != null && token != null) {
            try {
                val body = JSONObject().put("taskId", taskId).put("outcome", if (ok) "completed" else "failed")
                if (activeRemoteTaskId == taskId) body.put("deviceId", Prefs.fabricDeviceId(service))
                post(token, body)
            } catch (_: Exception) {}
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
        const val ENDPOINT = "https://www.miradge.in/api/agent/phone-step"
        const val TASKS_ENDPOINT = "https://www.miradge.in/api/agent/tasks"
        const val PAIR_ENDPOINT = "https://www.miradge.in/api/agent/pair"
        const val MAX_STEPS = 60
        const val MAX_MILLIS = 10 * 60 * 1000L
        val HAND_BACK = Regex("otp|captcha|verification code|one[- ]time|security code", RegexOption.IGNORE_CASE)
        private val VISUAL = Regex("(photo|picture|image|video|screen|dekh|dikh|kya hai|what is|what's|whats|read|padh|likha|written|mean|matlab|show|play|song|logo|color|colour)", RegexOption.IGNORE_CASE)
        /** Set by the app so the chat page can show live progress. */
        @Volatile var listener: ((String) -> Unit)? = null
    }
}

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
    private const val KEY_ALIAS = "miradge.phone.credentials.v1"
    private const val TOKEN_KEY = "secure_token"
    private const val FABRIC_TOKEN_KEY = "secure_fabric_token"

    fun always(c: Context) = c.getSharedPreferences(FILE, Context.MODE_PRIVATE).getBoolean("always", true)
    /** Hands-free: with always-listening on, instructions are acted on without a wake word (CommandGate filters chatter). */
    fun handsFree(c: Context) = c.getSharedPreferences(FILE, Context.MODE_PRIVATE).getBoolean("handsfree", true)
    fun naturalVoice(c: Context) = c.getSharedPreferences(FILE, Context.MODE_PRIVATE).getBoolean("naturalvoice", true)
    fun voiceName(c: Context) = c.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString("voicename", "george") ?: "george"

    fun setAlways(c: Context, on: Boolean) { c.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putBoolean("always", on).apply() }

    /** Tiny lifecycle log so "it says on but does nothing" can be diagnosed from the app itself. */
    fun log(c: Context, line: String) {
        Diag.trace(c, line)
        val sp = c.getSharedPreferences(FILE, Context.MODE_PRIVATE)
        val stamp = java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.US).format(java.util.Date())
        val all = (sp.getString("diag", "") ?: "").lines().filter { it.isNotBlank() }.takeLast(7) + "$stamp $line"
        sp.edit().putString("diag", all.joinToString("\n")).apply()
    }
    fun diag(c: Context): String = c.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString("diag", "") ?: ""

    // Credentials are encrypted with an AES-256-GCM key held by Android Keystore.
    // Legacy plaintext values are migrated on first read and removed only after encryption succeeds.
    private fun key(): javax.crypto.SecretKey {
        val store = java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(KEY_ALIAS, null) as? javax.crypto.SecretKey)?.let { return it }
        val generator = javax.crypto.KeyGenerator.getInstance(
            android.security.keystore.KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore"
        )
        val spec = android.security.keystore.KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            android.security.keystore.KeyProperties.PURPOSE_ENCRYPT or android.security.keystore.KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(android.security.keystore.KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(android.security.keystore.KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .build()
        generator.init(spec)
        return generator.generateKey()
    }

    private fun encrypt(value: String): String {
        val cipher = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(javax.crypto.Cipher.ENCRYPT_MODE, key())
        val iv = cipher.iv
        val encrypted = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
        return android.util.Base64.encodeToString(iv + encrypted, android.util.Base64.NO_WRAP)
    }

    private fun decrypt(value: String): String? = try {
        val packed = android.util.Base64.decode(value, android.util.Base64.NO_WRAP)
        if (packed.size <= 12) {
            null
        } else {
            val iv = packed.copyOfRange(0, 12)
            val encrypted = packed.copyOfRange(12, packed.size)
            val cipher = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(javax.crypto.Cipher.DECRYPT_MODE, key(), javax.crypto.spec.GCMParameterSpec(128, iv))
            String(cipher.doFinal(encrypted), Charsets.UTF_8).takeIf { it.isNotBlank() }
        }
    } catch (_: Exception) { null }

    private fun credential(c: Context, secureKey: String, legacyKey: String): String? {
        val sp = c.getSharedPreferences(FILE, Context.MODE_PRIVATE)
        val stored = sp.getString(secureKey, null)
        if (!stored.isNullOrBlank()) return decrypt(stored)
        val legacy = sp.getString(legacyKey, null)?.takeIf { it.isNotBlank() } ?: return null
        return try {
            val encrypted = encrypt(legacy)
            if (sp.edit().putString(secureKey, encrypted).remove(legacyKey).commit()) legacy else null
        } catch (_: Exception) {
            // Do not continue using a credential that could not be migrated out of plaintext storage.
            null
        }
    }

    private fun setCredential(c: Context, secureKey: String, legacyKey: String, value: String?) {
        val sp = c.getSharedPreferences(FILE, Context.MODE_PRIVATE)
        if (value.isNullOrBlank()) {
            sp.edit().remove(secureKey).remove(legacyKey).apply()
            return
        }
        try {
            val encrypted = encrypt(value)
            sp.edit().putString(secureKey, encrypted).remove(legacyKey).apply()
        } catch (_: Exception) {
            // Fail closed: never fall back to writing credentials in plaintext.
            sp.edit().remove(secureKey).remove(legacyKey).apply()
        }
    }

    fun token(c: Context): String? = credential(c, TOKEN_KEY, "token")
    fun setToken(c: Context, t: String?) = setCredential(c, TOKEN_KEY, "token", t)
    fun fabricToken(c: Context): String? = credential(c, FABRIC_TOKEN_KEY, "fabric_token")
    fun setFabricToken(c: Context, t: String?) = setCredential(c, FABRIC_TOKEN_KEY, "fabric_token", t)
    fun fabricDeviceId(c: Context): String? = c.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString("fabric_device_id", null)
    fun setFabricDeviceId(c: Context, id: String?) { c.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().apply { if (id.isNullOrBlank()) remove("fabric_device_id") else putString("fabric_device_id", id) }.apply() }
}
