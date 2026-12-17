package com.miradge.agent

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.view.Gravity
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.TextView
import java.util.Locale

/**
 * Phone control: opens apps, taps, types, scrolls and reads the screen by voice, over any app.
 * Shows a small "MIRADGE" pill on top of every app (like Skydive); tap it and speak.
 * Never reads or types into password fields. Risky taps (send, buy, delete...) need "confirm" first.
 */
class MiradgeAccessibilityService : AccessibilityService() {
    private val main = Handler(Looper.getMainLooper())
    private var pill: TextView? = null
    private var recognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var listening = false

    override fun onServiceConnected() {
        instance = this
        tts = TextToSpeech(this) { status ->
            if (status == TextToSpeech.SUCCESS) {
                ttsReady = true
                tts?.language = Locale("hi", "IN")
            }
        }
        showPill()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}

    override fun onDestroy() {
        instance = null
        main.post { removePill(); recognizer?.destroy(); recognizer = null }
        tts?.shutdown()
        super.onDestroy()
    }

    // ---- overlay pill -------------------------------------------------------------------------

    private fun showPill() {
        val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val view = TextView(this).apply {
            text = "MIRADGE"
            setTextColor(Color.WHITE)
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            setPadding(36, 18, 36, 18)
            background = GradientDrawable().apply { cornerRadius = 80f; setColor(Color.parseColor("#E6000000")) }
            setOnClickListener { toggleListening() }
        }
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        ).apply { gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL; y = 60 }
        try { wm.addView(view, params); pill = view } catch (_: Exception) {}
    }

    private fun removePill() {
        val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        pill?.let { try { wm.removeView(it) } catch (_: Exception) {} }
        pill = null
    }

    private fun setPill(text: String) = main.post { pill?.text = text }

    // ---- voice --------------------------------------------------------------------------------

    private fun toggleListening() {
        if (listening) { recognizer?.stopListening(); return }
        if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            say("Open the MIRADGE app once and allow the microphone.")
            startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) { say("Speech recognition is not available on this phone."); return }
        recognizer?.destroy()
        val r = SpeechRecognizer.createSpeechRecognizer(this)
        recognizer = r
        r.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(p: Bundle?) { listening = true; setPill("Listening…") }
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(v: Float) {}
            override fun onBufferReceived(b: ByteArray?) {}
            override fun onEndOfSpeech() { setPill("Thinking…") }
            override fun onError(error: Int) { listening = false; setPill("MIRADGE") }
            override fun onPartialResults(p: Bundle?) {
                p?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.let { setPill(it.take(40)) }
            }
            override fun onEvent(t: Int, p: Bundle?) {}
            override fun onResults(res: Bundle?) {
                listening = false
                val text = res?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                if (text.isNullOrBlank()) { setPill("MIRADGE"); return }
                val reply = handleCommand(text)
                setPill("MIRADGE")
                if (reply.isNotEmpty()) say(reply)
            }
        })
        r.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "hi-IN")
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        })
    }

    fun say(text: String) {
        setPill(text.take(40))
        if (ttsReady) tts?.speak(text.take(300), TextToSpeech.QUEUE_FLUSH, null, "miradge")
        main.postDelayed({ if (!listening) setPill("MIRADGE") }, 4000)
    }

    // ---- commands -----------------------------------------------------------------------------

    /** Runs a spoken command and returns a short reply to speak. Commands the phone cannot do go to the PC. */
    fun handleCommand(raw: String): String = when (val a = PhoneIntents.parse(raw)) {
        is PhoneAction.OpenApp -> if (openApp(a.name)) "Opening ${a.name}" else "I could not find ${a.name}"
        is PhoneAction.ClickText -> clickText(a.text, a.confirmed)
        is PhoneAction.TypeText -> typeText(a.text)
        is PhoneAction.Scroll -> if (scroll(a.down)) "" else "Nothing to scroll here"
        PhoneAction.Back -> { performGlobalAction(GLOBAL_ACTION_BACK); "" }
        PhoneAction.Home -> { performGlobalAction(GLOBAL_ACTION_HOME); "" }
        PhoneAction.Recents -> { performGlobalAction(GLOBAL_ACTION_RECENTS); "" }
        PhoneAction.Notifications -> { performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS); "" }
        PhoneAction.LockScreen -> { if (Build.VERSION.SDK_INT >= 28) performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN); "" }
        PhoneAction.ReadScreen -> readScreen()
        is PhoneAction.SendToPc -> {
            if (MainActivity.sendToPc(a.goal)) "Sent to your computer" else "Open the MIRADGE app to send this to your computer"
        }
    }

    private fun openApp(name: String): Boolean {
        val pm = packageManager
        val launch = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val want = name.lowercase().replace(" ", "")
        val apps = pm.queryIntentActivities(launch, 0)
        val match = apps.firstOrNull { it.loadLabel(pm).toString().lowercase().replace(" ", "") == want }
            ?: apps.firstOrNull { it.loadLabel(pm).toString().lowercase().replace(" ", "").contains(want) }
            ?: return false
        val intent = pm.getLaunchIntentForPackage(match.activityInfo.packageName) ?: return false
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        startActivity(intent)
        return true
    }

    private fun clickText(text: String, confirmed: Boolean): String {
        if (PhoneIntents.isRisky(text) && !confirmed) return "That looks risky. Say confirm, then click $text, if you really want it."
        val root = rootInActiveWindow ?: return "I cannot see the screen"
        val nodes = root.findAccessibilityNodeInfosByText(text)
        val node = nodes.firstOrNull { !it.isPassword && it.isVisibleToUser } ?: return "I could not find $text"
        var target: AccessibilityNodeInfo? = node
        while (target != null && !target.isClickable) target = target.parent
        return if ((target ?: node).performAction(AccessibilityNodeInfo.ACTION_CLICK)) "" else "I could not tap $text"
    }

    private fun typeText(text: String): String {
        if (PhoneIntents.isSensitive(text)) return "I do not type passwords, codes or card details."
        val root = rootInActiveWindow ?: return "I cannot see the screen"
        val field = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: findEditable(root) ?: return "I could not find a text box"
        if (field.isPassword) return "I do not type into password fields."
        val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
        return if (field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) "" else "I could not type that"
    }

    private fun findEditable(node: AccessibilityNodeInfo?): AccessibilityNodeInfo? {
        if (node == null) return null
        if (node.isEditable && node.isVisibleToUser) return node
        for (i in 0 until node.childCount) findEditable(node.getChild(i))?.let { return it }
        return null
    }

    private fun scroll(down: Boolean): Boolean {
        val node = findScrollable(rootInActiveWindow) ?: return false
        return node.performAction(if (down) AccessibilityNodeInfo.ACTION_SCROLL_FORWARD else AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD)
    }

    private fun findScrollable(node: AccessibilityNodeInfo?): AccessibilityNodeInfo? {
        if (node == null) return null
        if (node.isScrollable && node.isVisibleToUser) return node
        for (i in 0 until node.childCount) findScrollable(node.getChild(i))?.let { return it }
        return null
    }

    private fun readScreen(): String {
        val out = StringBuilder()
        fun walk(n: AccessibilityNodeInfo?, depth: Int) {
            if (n == null || depth > 25 || out.length > 400) return
            if (!n.isPassword && n.isVisibleToUser) {
                val t = n.text?.toString()?.trim().orEmpty()
                if (t.isNotEmpty()) out.append(t).append(". ")
            }
            for (i in 0 until n.childCount) walk(n.getChild(i), depth + 1)
        }
        walk(rootInActiveWindow, 0)
        return if (out.isEmpty()) "I could not read anything here" else out.toString().take(400)
    }

    companion object {
        @Volatile var instance: MiradgeAccessibilityService? = null
        fun isRunning() = instance != null
    }
}
