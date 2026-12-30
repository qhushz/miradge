package com.miradge.agent

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Handler
import android.os.Looper
import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/** Natural-sounding replies from MIRADGE's voice service, with the phone's own voice as the fallback. */
object NaturalVoice {
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var generation = 0
    @Volatile private var player: MediaPlayer? = null

    fun isPlaying(): Boolean = try { player?.isPlaying == true } catch (_: Exception) { false }

    fun stop() {
        generation++
        try { player?.stop() } catch (_: Exception) {}
        try { player?.release() } catch (_: Exception) {}
        player = null
    }

    /** onFail runs on the main thread when the natural voice could not be used (offline, out of credits, no sign-in). */
    fun speak(c: Context, text: String, onFail: () -> Unit, onEnd: () -> Unit) {
        val token = Prefs.fabricToken(c)?.takeIf { it.isNotBlank() } ?: Prefs.token(c)
        if (token.isNullOrBlank() || !Prefs.naturalVoice(c)) { onFail(); return }
        stop()
        val mine = generation
        val app = c.applicationContext
        Thread {
            try {
                val conn = URL("https://www.miradge.in/api/tts").openConnection() as HttpURLConnection
                conn.requestMethod = "POST"
                conn.connectTimeout = 8000
                conn.readTimeout = 20000
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.setRequestProperty("Authorization", "Bearer $token")
                conn.outputStream.use { it.write(JSONObject().put("text", text.take(600)).put("voice", Prefs.voiceName(app)).put("mood", moodFor(text)).toString().toByteArray()) }
                if (conn.responseCode != 200) { main.post { if (mine == generation) onFail() }; return@Thread }
                val audio = JSONObject(conn.inputStream.bufferedReader().readText()).optString("audio")
                val b64 = audio.substringAfter("base64,", "")
                if (b64.isEmpty()) { main.post { if (mine == generation) onFail() }; return@Thread }
                val file = File(app.cacheDir, "miradge-voice-" + mine + ".mp3")
                file.writeBytes(Base64.decode(b64, Base64.DEFAULT))
                main.post {
                    if (mine != generation) { file.delete(); return@post }
                    try {
                        val p = MediaPlayer()
                        p.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                        p.setDataSource(file.absolutePath)
                        p.setOnCompletionListener { try { it.release() } catch (_: Exception) {}; if (player === it) player = null; file.delete(); if (mine == generation) onEnd() }
                        p.setOnErrorListener { mp, _, _ -> try { mp.release() } catch (_: Exception) {}; if (player === mp) player = null; file.delete(); if (mine == generation) onFail(); true }
                        p.setOnPreparedListener { it.start() }
                        player = p
                        p.prepareAsync()
                    } catch (_: Exception) { file.delete(); onFail() }
                }
            } catch (_: Exception) {
                main.post { if (mine == generation) onFail() }
            }
        }.start()
    }
}

/**
 * Hands-free listening has no wake word, so it needs a filter: only phrases that sound like an instruction are
 * acted on. TV, music and chatter that do not start with an action verb are ignored. Risky actions still ask first.
 */
object CommandGate {
    private val verbs = setOf(
        "open", "launch", "start", "call", "dial", "text", "message", "send", "whatsapp", "play", "pause", "stop",
        "search", "google", "find", "turn", "switch", "set", "go", "take", "show", "read", "tell", "remind",
        "navigate", "scroll", "click", "tap", "type", "write", "close", "mute", "unmute", "increase", "decrease",
        "kholo", "khol", "chalao", "chala", "bhejo", "bhej", "lagao", "laga", "dikhao", "batao", "karo", "band",
    )
    private val standalone = setOf("home", "back", "stop", "cancel", "yes", "no")

    fun looksLikeCommand(raw: String): Boolean {
        val words = raw.lowercase().replace(Regex("[^\\p{L}\\p{N}\\s]"), " ").trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (words.isEmpty() || words.size > 25) return false
        if (words.size == 1) return words[0] in standalone
        return words[0] in verbs || (words[0] == "please" && words.size > 2 && words[1] in verbs) || FastSpeechIntent.extractOpenApp(raw) != null
    }
}

/** Delivery style from how the reply reads, sent to the voice service as an allow-listed word. */
private fun moodFor(text: String): String {
    val t = text.lowercase()
    return when {
        Regex("!|\\b(done|nice|awesome|great|got it|finished)\\b").containsMatchIn(t) -> "excited"
        Regex("\\b(sir|obviously|naturally|of course|as you wish)\\b").containsMatchIn(t) -> "dry"
        Regex("\\b(sorry|couldn't|can't|unable|error|failed|careful)\\b").containsMatchIn(t) -> "calm"
        else -> "warm"
    }
}
