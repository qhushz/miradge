package com.miradge.agent

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast

/** Share sheet entry: "Share > MIRADGE" sends the shared files to the linked computer, then closes at once. */
class ShareToPcActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val uris = ArrayList<Uri>()
        val action = intent?.action
        if (action == Intent.ACTION_SEND) {
            val one = readOne()
            if (one != null) uris.add(one)
        } else if (action == Intent.ACTION_SEND_MULTIPLE) {
            uris.addAll(readMany())
        }
        if (uris.isEmpty()) { Toast.makeText(this, "MIRADGE can send files and photos. Share one from your gallery or files.", Toast.LENGTH_LONG).show(); finish(); return }
        Toast.makeText(this, "Sending to your computer...", Toast.LENGTH_SHORT).show()
        val app = applicationContext
        // Stay open until the files are read: the share permission lasts only while this screen is alive.
        FileTransfer.sendUris(app, uris) { msg -> runOnUiThread { Toast.makeText(app, msg, Toast.LENGTH_LONG).show(); finish() } }
    }

    @Suppress("DEPRECATION")
    private fun readOne(): Uri? = intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)

    @Suppress("DEPRECATION")
    private fun readMany(): List<Uri> = intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM) ?: emptyList()
}
