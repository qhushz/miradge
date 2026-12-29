package com.miradge.agent

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.provider.OpenableColumns
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Phone <-> PC file send through MIRADGE Cloud. Files go to a private bucket, last at most 24 hours, and are
 * deleted as soon as the receiving device confirms. Up to 25 MB; programs and scripts are refused by the server.
 */
object FileTransfer {
    private const val ENDPOINT = "https://www.miradge.in/api/agent/transfer"
    private const val FABRIC = "https://www.miradge.in/api/agent/fabric"
    private const val MAX = 25L * 1024 * 1024
    @Volatile private var receiving = false

    private fun call(url: String, method: String, token: String): HttpURLConnection {
        val c = URL(url).openConnection() as HttpURLConnection
        c.requestMethod = method; c.connectTimeout = 10000; c.readTimeout = 30000
        c.setRequestProperty("Authorization", "Bearer $token")
        c.setRequestProperty("Accept", "application/json")
        return c
    }

    private fun read(c: HttpURLConnection): String =
        try { (if (c.responseCode >= 400) c.errorStream else c.inputStream)?.bufferedReader()?.use { it.readText() }.orEmpty() } catch (_: Exception) { "" }

    /** Send files the user shared into MIRADGE. Runs off the main thread; [done] gets a sentence to show. */
    fun sendUris(c: Context, uris: List<Uri>, done: (String) -> Unit) {
        val app = c.applicationContext
        Thread { done(try { sendNow(app, uris) } catch (_: Exception) { "Could not send. Check the internet and try again." }) }.start()
    }

    private fun sendNow(c: Context, uris: List<Uri>): String {
        val token = Prefs.fabricToken(c)?.takeIf { it.isNotBlank() } ?: return "Open MIRADGE and sign in first."
        val list = call(FABRIC, "GET", token)
        if (list.responseCode != 200) return "Could not check your computer. Open MIRADGE and sign in again."
        val devices: JSONArray = JSONObject(read(list)).optJSONArray("devices") ?: JSONArray()
        var pc: String? = null
        for (i in 0 until devices.length()) {
            val d = devices.optJSONObject(i) ?: continue
            if (d.optString("platform") == "desktop" && d.isNull("revoked_at") && d.optBoolean("online")) { pc = d.optString("id"); break }
        }
        if (pc == null) return "Your computer is offline. Open MIRADGE on it first."
        var sent = 0
        for (uri in uris.take(5)) {
            var name = "file"; var size = -1L
            c.contentResolver.query(uri, null, null, null, null)?.use { cur ->
                if (cur.moveToFirst()) {
                    val n = cur.getColumnIndex(OpenableColumns.DISPLAY_NAME); val s = cur.getColumnIndex(OpenableColumns.SIZE)
                    if (n >= 0) name = cur.getString(n) ?: "file"
                    if (s >= 0 && !cur.isNull(s)) size = cur.getLong(s)
                }
            }
            val bytes = c.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: continue
            if (bytes.isEmpty() || bytes.size > MAX) return "Files up to 25 MB can be sent."
            if (size <= 0) size = bytes.size.toLong()
            val mime = c.contentResolver.getType(uri) ?: "application/octet-stream"
            val start = call(ENDPOINT, "POST", token)
            start.doOutput = true; start.setRequestProperty("Content-Type", "application/json")
            start.outputStream.use { it.write(JSONObject().put("toDeviceId", pc).put("name", name).put("size", bytes.size).put("mime", mime).toString().toByteArray()) }
            if (start.responseCode != 201) { val e = try { JSONObject(read(start)).optString("error") } catch (_: Exception) { "" }; return e.ifBlank { "The cloud did not accept the file." }.take(120) }
            val json = JSONObject(read(start))
            val up = URL(json.getString("uploadUrl")).openConnection() as HttpURLConnection
            up.requestMethod = "PUT"; up.doOutput = true; up.connectTimeout = 10000; up.readTimeout = 60000
            up.setRequestProperty("Content-Type", "application/octet-stream")
            up.setFixedLengthStreamingMode(bytes.size)
            up.outputStream.use { it.write(bytes) }
            if (up.responseCode !in 200..299) return "Upload failed. Try again."
            val fin = call(ENDPOINT, "PUT", token)
            fin.doOutput = true; fin.setRequestProperty("Content-Type", "application/json")
            fin.outputStream.use { it.write(JSONObject().put("id", json.getString("id")).toString().toByteArray()) }
            if (fin.responseCode == 200) sent++
        }
        return if (sent == 0) "Nothing was sent." else if (sent == 1) "Sent to your computer." else "Sent $sent files to your computer."
    }

    /** Called from the phone's background poll: saves files the PC sent into Downloads/MIRADGE. Returns names saved. */
    fun receive(c: Context): List<String> {
        if (receiving) return emptyList()
        val token = Prefs.fabricToken(c)?.takeIf { it.isNotBlank() } ?: return emptyList()
        receiving = true
        val saved = ArrayList<String>()
        try {
            val get = call(ENDPOINT, "GET", token)
            if (get.responseCode != 200) return emptyList()
            val files = JSONObject(read(get)).optJSONArray("files") ?: return emptyList()
            for (i in 0 until files.length()) {
                val f = files.optJSONObject(i) ?: continue
                val url = f.optString("downloadUrl"); val id = f.optString("id")
                if (!url.startsWith("https://") || id.isEmpty() || f.optLong("size") > MAX) continue
                val bytes = try { URL(url).openStream().use { it.readBytes() } } catch (_: Exception) { continue }
                if (bytes.isEmpty() || bytes.size > MAX) continue
                val name = f.optString("name").substringAfterLast('/').substringAfterLast('\\').ifBlank { "file" }
                if (!save(c, name, f.optString("mime"), bytes)) continue
                val del = call("$ENDPOINT?id=$id", "DELETE", token)
                read(del)
                saved.add(name)
            }
        } catch (_: Exception) {
        } finally { receiving = false }
        return saved
    }

    private fun save(c: Context, name: String, mime: String, bytes: ByteArray): Boolean = try {
        if (Build.VERSION.SDK_INT >= 29) {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name)
                put(MediaStore.Downloads.MIME_TYPE, mime.ifBlank { "application/octet-stream" })
                put(MediaStore.Downloads.RELATIVE_PATH, "Download/MIRADGE")
            }
            val uri = c.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            if (uri == null) false else { c.contentResolver.openOutputStream(uri)?.use { it.write(bytes) }; true }
        } else {
            val dir = File(c.getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS), "MIRADGE").apply { mkdirs() }
            File(dir, name).writeBytes(bytes); true
        }
    } catch (_: Exception) { false }
}
