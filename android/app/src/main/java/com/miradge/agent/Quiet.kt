package com.miradge.agent

import android.content.Context
import android.media.AudioManager

/**
 * The system speech recognizer plays a start and stop chime every time it opens, which while always-listening
 * means every few seconds. Mute the chime streams while it is open and put them back afterwards. Whatever was
 * muted is remembered on disk, so even if the process dies mid-mute the next start restores the sound.
 */
object Quiet {
    private const val FILE = "miradge_quiet"
    private var mutedStreams: List<Int> = emptyList()

    @Synchronized fun mute(c: Context) {
        if (mutedStreams.isNotEmpty()) return
        val am = c.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        // Never touch the music stream while something is playing, so a video or song is not cut off.
        val streams = buildList {
            add(AudioManager.STREAM_NOTIFICATION); add(AudioManager.STREAM_SYSTEM)
            if (!am.isMusicActive) add(AudioManager.STREAM_MUSIC)
        }
        val done = streams.filter { s -> try { am.adjustStreamVolume(s, AudioManager.ADJUST_MUTE, 0); true } catch (_: Exception) { false } }
        mutedStreams = done
        c.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putString("streams", done.joinToString(",")).apply()
    }

    @Synchronized fun unmute(c: Context) {
        val am = c.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
        val prefs = c.getSharedPreferences(FILE, Context.MODE_PRIVATE)
        val remembered = prefs.getString("streams", "").orEmpty().split(",").mapNotNull { it.toIntOrNull() }
        for (s in (mutedStreams + remembered).distinct()) {
            try { am.adjustStreamVolume(s, AudioManager.ADJUST_UNMUTE, 0) } catch (_: Exception) {}
        }
        mutedStreams = emptyList()
        prefs.edit().remove("streams").apply()
    }
}
