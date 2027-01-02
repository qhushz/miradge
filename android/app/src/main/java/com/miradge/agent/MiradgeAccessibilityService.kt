package com.miradge.agent

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.graphics.Rect
import org.json.JSONArray
import org.json.JSONObject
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
import android.graphics.Bitmap
import android.util.Base64
import android.view.Display
import android.view.Gravity
import java.io.ByteArrayOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import java.util.Locale

/**
 * Phone control: opens apps, taps, types, scrolls and reads the screen by voice, over any app.
 * Shows a small "MIRADGE" pill on top of every app (like Skydive); tap it and speak.
 * Never reads or types into password fields. Risky taps (send, buy, delete...) need "confirm" first.
 */
class MiradgeAccessibilityService : AccessibilityService() {
    val main = Handler(Looper.getMainLooper())
    private var pill: LinearLayout? = null
    private var recognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var listening = false
    // Reversible app launches may start from interim speech; consequential actions wait for final speech.
    @Volatile private var speculativeAppForUtterance: String? = null
    @Volatile private var lastSpeculativeLaunch: String? = null
    val agent = PhoneAgent(this)
    @Volatile private var pendingConfirm: ((Boolean) -> Unit)? = null

    class Observation(val json: String, val nodes: List<AccessibilityNodeInfo>)

    override fun onCreate() { super.onCreate(); instance = this; Prefs.log(this, "service created") }

    override fun onServiceConnected() {
        instance = this
        Prefs.log(this, "service connected")
        Quiet.unmute(this)
        tts = TextToSpeech(this) { status ->
            if (status == TextToSpeech.SUCCESS) {
                ttsReady = true
                tts?.language = Locale("en", "IN")
                tts?.setOnUtteranceProgressListener(object : android.speech.tts.UtteranceProgressListener() {
                    override fun onStart(id: String?) {}
                    override fun onError(id: String?) { main.post { scheduleRestart(300) } }
                    override fun onDone(id: String?) { main.post { scheduleRestart(300) } }
                })
            }
        }
        showPill()
        Link.key(this)
        registerCommandReceiver()
        main.post(object : Runnable { override fun run() { Link.beat(this@MiradgeAccessibilityService); if (instance != null) main.postDelayed(this, 5000) } })
        main.post(object : Runnable { override fun run() { recognizerWatchdog(); if (instance != null) main.postDelayed(this, 2000) } })
        always = Prefs.always(this)
        KeepAliveService.start(this)
        if (always) main.postDelayed({ scheduleRestart(500) }, 1500)
        agent.startRemotePolling()
    }

    private var cmdReceiver: android.content.BroadcastReceiver? = null

    /** Commands from the app when it cannot reach this object directly (separate process). */
    private fun registerCommandReceiver() {
        if (cmdReceiver != null) return
        val r = object : android.content.BroadcastReceiver() {
            override fun onReceive(c: Context?, i: Intent?) {
                if (i == null || i.getStringExtra("key") != Link.key(this@MiradgeAccessibilityService)) return
                i.getStringExtra("goal")?.let { g -> main.post { val reply = handleCommand(g.take(2000)); if (reply.isNotEmpty()) say(reply) } }
                if (i.hasExtra("always")) setAlwaysListening(i.getBooleanExtra("always", false))
                if (i.hasExtra("listen")) main.post { toggleListening() }
            }
        }
        val f = android.content.IntentFilter(Link.ACTION)
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(r, f, Context.RECEIVER_NOT_EXPORTED) else registerReceiver(r, f)
        cmdReceiver = r
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}

    override fun onUnbind(intent: Intent?): Boolean { Prefs.log(this, "service unbound"); return super.onUnbind(intent) }

    override fun onDestroy() {
        Prefs.log(this, "service destroyed")
        agent.stopRemotePolling()
        if (instance === this) instance = null
        main.removeCallbacks(restartTask)
        KeepAliveService.stop(this)
        Quiet.unmute(this)
        try { cmdReceiver?.let { unregisterReceiver(it) } } catch (_: Exception) {}
        cmdReceiver = null
        main.post { removePill(); recognizer?.destroy(); recognizer = null }
        tts?.shutdown()
        super.onDestroy()
    }

    // ---- overlay pill -------------------------------------------------------------------------

    private var orb: ImageView? = null
    private var caption: TextView? = null
    private var pillParams: WindowManager.LayoutParams? = null

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    /** A round MIRADGE mark floating over every app. Tap to talk, drag to move. Status shows in a small caption. */
    private fun showPill() {
        val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val orbView = ImageView(this).apply {
            setImageResource(R.drawable.ic_orb_face)
            setPadding(dp(10), dp(10), dp(10), dp(10))
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.parseColor("#F2050505")); setStroke(dp(2), Color.parseColor("#55FFFFFF")) }
            elevation = dp(6).toFloat()
        }
        val cap = TextView(this).apply {
            setTextColor(Color.WHITE); textSize = 12f; maxWidth = minOf(dp(240), (resources.displayMetrics.widthPixels * 0.45).toInt()); maxLines = 2; ellipsize = android.text.TextUtils.TruncateAt.END; visibility = View.GONE
            setPadding(dp(12), dp(6), dp(12), dp(6))
            background = GradientDrawable().apply { cornerRadius = dp(14).toFloat(); setColor(Color.parseColor("#E6000000")) }
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL
            addView(orbView, LinearLayout.LayoutParams(dp(56), dp(56)))
            addView(cap, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(6) })
        }
        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply { gravity = Gravity.TOP or Gravity.START; x = resources.displayMetrics.widthPixels - dp(76); y = dp(120) }
        var downX = 0f; var downY = 0f; var startX = 0; var startY = 0; var dragging = false; var longFired = false
        val longPress = Runnable { longFired = true; setAlwaysListening(!always) }
        box.setOnTouchListener { _, e ->
            when (e.action) {
                MotionEvent.ACTION_DOWN -> { downX = e.rawX; downY = e.rawY; startX = params.x; startY = params.y; dragging = false; longFired = false; main.postDelayed(longPress, 700); true }
                MotionEvent.ACTION_MOVE -> {
                    if (Math.abs(e.rawX - downX) > dp(8) || Math.abs(e.rawY - downY) > dp(8)) { dragging = true; main.removeCallbacks(longPress) }
                    if (dragging) { params.x = startX + (e.rawX - downX).toInt(); params.y = startY + (e.rawY - downY).toInt(); try { wm.updateViewLayout(box, params) } catch (_: Exception) {} }
                    true
                }
                MotionEvent.ACTION_UP -> { main.removeCallbacks(longPress); if (!dragging && !longFired) { if (agent.isRunning()) agent.stop() else toggleListening() }; true }
                else -> false
            }
        }
        try { wm.addView(box, params); pill = box; orb = orbView; caption = cap; pillParams = params } catch (_: Exception) {}
    }

    private fun removePill() {
        val wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        pill?.let { try { wm.removeView(it) } catch (_: Exception) {} }
        orbPulse?.cancel(); orbSpin?.cancel(); orbMode = -1; glow.hide()
        pill = null; orb = null; caption = null
    }

    /** "MIRADGE" means idle: only the orb shows. Anything else is shown as a short caption under it. */
    private fun setPill(text: String) = main.post {
        val idle = text == "MIRADGE"
        caption?.apply { this.text = text; visibility = if (idle) View.GONE else View.VISIBLE }
        (orb?.background as? GradientDrawable)?.setStroke(dp(2), Color.parseColor(
            if (text.startsWith("Listening")) "#FF2DD4BF" else if (idle) "#55FFFFFF" else "#FFC5A85A"))
        animateOrb(if (text.startsWith("Listening")) 1 else if (idle) 0 else 2)
    }

    private var orbMode = -1
    private var orbPulse: android.animation.ObjectAnimator? = null
    private var orbSpin: android.animation.ObjectAnimator? = null

    /** Quiet motion only: 0 idle (still), 1 listening (slow breathing), 2 working (faster pulse and a thin glow round the screen edge). */
    private fun animateOrb(mode: Int) {
        val v = orb ?: return
        if (mode == orbMode) return
        orbMode = mode
        orbPulse?.cancel(); orbSpin?.cancel(); orbPulse = null; orbSpin = null
        v.animate().cancel()
        v.scaleX = 1f; v.scaleY = 1f; v.rotation = 0f; v.alpha = 1f
        if (mode == 1) {
            orbPulse = android.animation.ObjectAnimator.ofPropertyValuesHolder(
                v,
                android.animation.PropertyValuesHolder.ofFloat(View.SCALE_X, 1f, 1.08f),
                android.animation.PropertyValuesHolder.ofFloat(View.SCALE_Y, 1f, 1.08f)
            ).apply { duration = 900; repeatCount = android.animation.ValueAnimator.INFINITE; repeatMode = android.animation.ValueAnimator.REVERSE; interpolator = android.view.animation.AccelerateDecelerateInterpolator(); start() }
        } else if (mode == 2) {
            orbPulse = android.animation.ObjectAnimator.ofPropertyValuesHolder(
                v,
                android.animation.PropertyValuesHolder.ofFloat(View.SCALE_X, 1f, 1.14f),
                android.animation.PropertyValuesHolder.ofFloat(View.SCALE_Y, 1f, 1.14f)
            ).apply { duration = 550; repeatCount = android.animation.ValueAnimator.INFINITE; repeatMode = android.animation.ValueAnimator.REVERSE; interpolator = android.view.animation.AccelerateDecelerateInterpolator(); start() }
        }
        if (mode == 2) glow.show() else glow.hide()
    }

    private val glow by lazy { EdgeGlow(applicationContext) }

    // ---- voice --------------------------------------------------------------------------------

    // Always-listening: the recognizer is restarted after every phrase. Say "Miradge ..." (or "Jarvis ...") and the
    // command runs; after a reply there is a short window where you can keep talking without the wake word.
    @Volatile private var always = false
    @Volatile private var manualSession = false
    @Volatile private var windowUntil = 0L
    private val wakeWord = Regex("(?:\\b(?:miradge|mirage|miraj|meeraj|meerage|miraaj|mirach|miradj|mirarj|meraj|marage|mirege|jarvis)\\b|^\\s*(?:mira|meera|maya|merge|mirror|mirrors|my rage|me raj|mi raj|meerut)\\b)[,.!]?\\s*", RegexOption.IGNORE_CASE)

    fun isAlwaysListening() = always
    fun setAlwaysListening(on: Boolean) {
        always = on
        Prefs.setAlways(this, on)
        KeepAliveService.start(this)
        main.post {
            if (on) { say("Always listening. Say Miradge, then what you want."); scheduleRestart(1500) }
            else { main.removeCallbacks(restartTask); recognizer?.cancel(); listening = false; say("Always listening is off") }
        }
    }

    private val restartTask = Runnable { startRecognizer(false) }

    // Watchdog for a recogniser that hangs mid-sentence (it shows a partial caption, then never reports a result
    // or an error). After 2.5 s without new words we ask it to finish; if it still says nothing we rebuild it.
    @Volatile private var lastRecEvent = 0L
    @Volatile private var lastPartialAt = 0L
    @Volatile private var forcedStopAt = 0L
    private fun recognizerWatchdog() {
        if (!always || !listening) return
        val now = System.currentTimeMillis()
        if (lastPartialAt != 0L && forcedStopAt == 0L && now - lastPartialAt > 2500) {
            forcedStopAt = now
            try { recognizer?.stopListening() } catch (_: Exception) {}
            return
        }
        val since = if (forcedStopAt != 0L) forcedStopAt else lastRecEvent
        if (since != 0L && now - since > (if (forcedStopAt != 0L) 4000L else 20000L)) {
            try { recognizer?.destroy() } catch (_: Exception) {}
            recognizer = null; listening = false; lastPartialAt = 0L; forcedStopAt = 0L
            Prefs.log(this, "recognizer watchdog restart")
            scheduleRestart(200)
        }
    }
    private fun scheduleRestart(ms: Long) { main.removeCallbacks(restartTask); if (always) main.postDelayed(restartTask, ms) }
    private fun openWindow() { windowUntil = System.currentTimeMillis() + 9000 }
    private fun inWindow() = System.currentTimeMillis() < windowUntil

    /** Taps on the orb: listen once without needing the wake word. */
    fun toggleListening() {
        if (listening && manualSession) { recognizer?.stopListening(); return }
        main.removeCallbacks(restartTask)
        recognizer?.cancel()
        startRecognizer(true)
    }

    private fun startRecognizer(manual: Boolean) {
        if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            always = false
            say("Open the MIRADGE app once and allow the microphone.")
            startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) { say("Speech recognition is not available on this phone."); return }
        // Do not listen to ourselves, and do not listen while the agent is working (the orb tap stops it).
        if (!manual && (tts?.isSpeaking == true || agent.isRunning() && pendingConfirm == null)) { scheduleRestart(1200); return }
        manualSession = manual
        // Reuse one recognizer between sessions: tearing it down and rebuilding it each time leaves a gap of a
        // second or more in which the start of a sentence is lost. It is rebuilt after errors that need it.
        val r = recognizer ?: SpeechRecognizer.createSpeechRecognizer(this).also { recognizer = it }
        r.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(p: Bundle?) { lastRecEvent = System.currentTimeMillis(); lastPartialAt = 0L; forcedStopAt = 0L; listening = true; speculativeAppForUtterance = null; lastSpeculativeLaunch = null; if (manual || inWindow() || pendingConfirm != null) setPill("Listening…") }
            override fun onBeginningOfSpeech() { lastRecEvent = System.currentTimeMillis() }
            override fun onRmsChanged(v: Float) { lastRecEvent = System.currentTimeMillis() }
            override fun onBufferReceived(b: ByteArray?) {}
            override fun onEndOfSpeech() { if (manual || inWindow()) setPill("Thinking…") }
            override fun onError(error: Int) {
                lastPartialAt = 0L; forcedStopAt = 0L; lastRecEvent = System.currentTimeMillis()
                main.postDelayed(unmuteTask, 900)
                listening = false
                speculativeAppForUtterance = null
                lastSpeculativeLaunch = null
                if (manual || inWindow()) setPill("MIRADGE")
                if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) { always = false; say("Allow the microphone in the MIRADGE app."); return }
                val quietError = error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
                if (!quietError) { try { recognizer?.destroy() } catch (_: Exception) {}; recognizer = null; Prefs.log(this@MiradgeAccessibilityService, "recognizer error " + error) }
                scheduleRestart(if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) 1500 else if (quietError) 120 else 400)
            }
            override fun onPartialResults(p: Bundle?) {
                if (pendingConfirm != null) return
                val partial = p?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                if (partial.isBlank()) return
                lastPartialAt = System.currentTimeMillis(); lastRecEvent = lastPartialAt
                val awake = manual || inWindow() || wakeWord.containsMatchIn(partial) || (always && Prefs.handsFree(this@MiradgeAccessibilityService) && CommandGate.looksLikeCommand(partial))
                if (!awake) return
                setPill(partial.take(40))
                val commandPartial = if (wakeWord.containsMatchIn(partial)) wakeWord.replaceFirst(partial, "") else partial
                val app = FastSpeechIntent.extractOpenApp(commandPartial) ?: return
                if (speculativeAppForUtterance == app) return
                speculativeAppForUtterance = app
                // Open an allowlisted app while the user is still speaking. Interim speech can never call or send.
                main.post {
                    if (listening && speculativeAppForUtterance == app) {
                        // Only an exact app-name match is opened early; anything else waits for the finished sentence.
                        if (openAppExact(app)) {
                            lastSpeculativeLaunch = app
                            setPill("Opening $app…")
                        } else {
                            speculativeAppForUtterance = null
                        }
                    }
                }
            }
            override fun onEvent(t: Int, p: Bundle?) {}
            override fun onResults(res: Bundle?) {
                lastPartialAt = 0L; forcedStopAt = 0L; lastRecEvent = System.currentTimeMillis()
                main.postDelayed(unmuteTask, 900)
                listening = false
                val speculativeApp = speculativeAppForUtterance
                speculativeAppForUtterance = null
                if (speculativeApp != null) lastSpeculativeLaunch = speculativeApp
                val text = res?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty().trim()
                try {
                    if (text.isEmpty()) { if (manual) setPill("MIRADGE"); return }
                    val cb = pendingConfirm
                    if (cb != null) { pendingConfirm = null; setPill("MIRADGE"); cb(isYes(text)); return }
                    val awake = manual || inWindow() || (always && Prefs.handsFree(this@MiradgeAccessibilityService) && CommandGate.looksLikeCommand(text))
                    val hasWake = wakeWord.containsMatchIn(text)
                    if (!awake && !hasWake) return
                    val command = (if (hasWake) wakeWord.replaceFirst(text, "") else text).trim().trimStart(',', '.', ' ')
                    openWindow()
                    if (command.isEmpty()) { say("Yes?"); return }
                    setPill(command.take(40))
                    val reply = handleCommand(command)
                    lastSpeculativeLaunch = null
                    if (reply.isNotEmpty()) say(reply) else if (!agent.isRunning()) setPill("MIRADGE")
                } finally {
                    if (!(manual && !always)) scheduleRestart(if (tts?.isSpeaking == true || NaturalVoice.isPlaying()) 1800 else 150)
                }
            }
        })
        main.removeCallbacks(unmuteTask)
        Quiet.mute(this)
        r.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IN")
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "en-IN")
            putExtra(RecognizerIntent.EXTRA_SUPPORTED_LANGUAGES, arrayListOf("en-IN", "hi-IN"))
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        })
    }

    private val unmuteTask = Runnable { Quiet.unmute(this) }

    fun say(text: String) {
        setPill(text.take(40))
        main.removeCallbacks(unmuteTask)
        Quiet.unmute(this)
        // Never listen to our own voice: pause the recognizer while speaking; it restarts when speech ends.
        if (always) main.post { main.removeCallbacks(restartTask); if (!manualSession) { recognizer?.cancel(); listening = false } }
        // Natural voice first; the phone's own voice if it is offline, out of credits or not signed in.
        tts?.stop()
        NaturalVoice.speak(this, text, onFail = { systemSay(text) }, onEnd = { if (always) scheduleRestart(200) })
        main.postDelayed({ if (!listening) setPill("MIRADGE") }, 4000)
    }

    private fun systemSay(text: String) {
        if (!ttsReady) return
        tts?.language = if (Regex("[\\u0900-\\u097F]").containsMatchIn(text)) Locale("hi", "IN") else Locale("en", "IN")
        tts?.speak(text.take(900), TextToSpeech.QUEUE_FLUSH, null, "miradge")
    }

    // ---- commands -----------------------------------------------------------------------------

    /** Runs a spoken command and returns a short reply to speak. Commands the phone cannot do go to the PC. */
    fun handleCommand(raw: String): String = when (val a = PhoneIntents.parse(raw)) {
        is PhoneAction.OpenApp -> {
            val normalized = a.name.lowercase().replace(" ", "")
            // No spoken "Opening…": the app appearing is the answer, and talking would pause listening for seconds.
            if (lastSpeculativeLaunch?.replace(" ", "") == normalized) ""
            else if (openApp(a.name)) "" else "I could not find ${a.name}"
        }
        is PhoneAction.ClickText -> clickText(a.text, a.confirmed)
        is PhoneAction.TypeText -> typeText(a.text)
        is PhoneAction.Scroll -> if (scroll(a.down)) "" else "Nothing to scroll here"
        PhoneAction.Back -> { performGlobalAction(GLOBAL_ACTION_BACK); "" }
        PhoneAction.Home -> { performGlobalAction(GLOBAL_ACTION_HOME); "" }
        PhoneAction.Recents -> { performGlobalAction(GLOBAL_ACTION_RECENTS); "" }
        PhoneAction.Notifications -> { performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS); "" }
        PhoneAction.LockScreen -> { if (Build.VERSION.SDK_INT >= 28) performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN); "" }
        PhoneAction.ReadScreen -> readScreen()
        is PhoneAction.Agent -> { agent.start(a.goal); "" }
        is PhoneAction.SendToPc -> {
            // Direct to the cloud with this phone's token: works in the background, no app window needed.
            PcLink.send(applicationContext, a.goal) { reply -> main.post { say(reply) } }
            "Sending to your computer"
        }
    }

    // ---- agent hooks --------------------------------------------------------------------------

    /** Live caption under the orb while the agent works (what it sees and does, step by step). */
    fun showStep(text: String) = setPill(text.take(70))

    fun agentStateChanged() { setPill(if (agent.isRunning()) "Working… tap to stop" else "MIRADGE") }

    private fun isYes(text: String): Boolean {
        val t = text.lowercase()
        if (Regex("\\b(no|nahi|nahin|mat|cancel|stop|ruko|ruk)\\b").containsMatchIn(t)) return false
        return Regex("\\b(yes|yeah|yep|haan|han|ha|ok|okay|kar do|karo|theek|thik|sure|confirm|go ahead|done|ho gaya|ho gya|continue)\\b").containsMatchIn(t)
    }

    /** Asks the user by voice before a risky step. Anything but a clear yes counts as no. */
    fun askYesNo(question: String, callback: (Boolean) -> Unit) {
        pendingConfirm = callback
        main.post {
            say(question)
            // Give the spoken question time to finish, then listen for the answer.
            main.postDelayed({ if (pendingConfirm != null) toggleListening() }, 3500)
        }
    }

    /**
     * A small JPEG of the current screen as a data URL, so the brain can see photos, videos and text that the
     * accessibility tree does not expose. Android 11+. Null when the screen is protected or the call fails.
     */
    fun screenshotDataUrl(): String? {
        if (Build.VERSION.SDK_INT < 30) return null
        val latch = CountDownLatch(1)
        var out: String? = null
        try {
            takeScreenshot(Display.DEFAULT_DISPLAY, Executors.newSingleThreadExecutor(), object : TakeScreenshotCallback {
                override fun onSuccess(result: ScreenshotResult) {
                    try {
                        val hw = Bitmap.wrapHardwareBuffer(result.hardwareBuffer, result.colorSpace)
                        if (hw != null) {
                            val soft = hw.copy(Bitmap.Config.ARGB_8888, false)
                            hw.recycle()
                            if (soft != null) {
                                val scale = minOf(1f, 768f / maxOf(soft.width, soft.height))
                                val small = if (scale < 1f) Bitmap.createScaledBitmap(soft, (soft.width * scale).toInt(), (soft.height * scale).toInt(), true) else soft
                                val bytes = ByteArrayOutputStream()
                                small.compress(Bitmap.CompressFormat.JPEG, 60, bytes)
                                out = "data:image/jpeg;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
                            }
                        }
                    } catch (_: Exception) {
                    } finally {
                        try { result.hardwareBuffer.close() } catch (_: Exception) {}
                        latch.countDown()
                    }
                }
                override fun onFailure(errorCode: Int) { latch.countDown() }
            })
            latch.await(5, TimeUnit.SECONDS)
        } catch (_: Exception) {}
        return out
    }

    /** Reads what is on screen as a numbered list the brain can act on. Passwords are never read. */
    fun observeScreen(): Observation {
        val root = rootInActiveWindow ?: return Observation("{\"app\":\"\",\"elements\":[]}", emptyList())
        val nodes = ArrayList<AccessibilityNodeInfo>()
        val arr = JSONArray()
        fun walk(n: AccessibilityNodeInfo?, depth: Int) {
            if (n == null || depth > 30 || nodes.size >= 70) return
            if (n.isVisibleToUser) {
                val pwd = n.isPassword
                val label = (if (pwd) null else (n.text ?: n.contentDescription ?: if (Build.VERSION.SDK_INT >= 26) n.hintText else null))
                    ?.toString()?.trim().orEmpty()
                val editable = n.isEditable
                val worth = editable || n.isClickable || n.isCheckable || n.isScrollable || label.isNotEmpty()
                if (worth && (editable || n.isClickable || n.isCheckable || n.isScrollable || label.isNotEmpty())) {
                    val cls = n.className?.toString().orEmpty()
                    val type = when {
                        editable -> "edit"
                        n.isCheckable -> if (cls.contains("Switch")) "switch" else "check"
                        cls.contains("Button") -> "button"
                        n.isScrollable -> "list"
                        cls.contains("ImageView") -> "image"
                        n.isClickable -> "button"
                        else -> "text"
                    }
                    val o = JSONObject().put("i", nodes.size).put("t", type).put("n", label.take(80))
                    if (n.isClickable) o.put("c", true)
                    if (editable) {
                        o.put("e", true)
                        if (n.isFocused) o.put("f", true)
                        if (pwd) o.put("pwd", true)
                        else { val cur = n.text?.toString().orEmpty(); if (cur.isNotEmpty() && cur != label) o.put("v", cur.take(80)) }
                    }
                    if (n.isCheckable && n.isChecked) o.put("on", true)
                    arr.put(o); nodes.add(n)
                }
            }
            for (i in 0 until n.childCount) walk(n.getChild(i), depth + 1)
        }
        walk(root, 0)
        return Observation(JSONObject().put("app", root.packageName?.toString().orEmpty()).put("elements", arr).toString(), nodes)
    }

    /** Runs one action chosen by the brain. Returns a short result for the brain's history. */
    fun perform(action: JSONObject, obs: Observation): String {
        fun node(): AccessibilityNodeInfo? = if (action.has("i")) obs.nodes.getOrNull(action.optInt("i", -1)) else null
        return when (action.optString("action")) {
            "open_app" -> if (openApp(action.optString("name"))) "opened" else "app not found"
            "click" -> {
                val n = node() ?: return "no such element"
                if (n.isPassword) return "refused: password field"
                var t: AccessibilityNodeInfo? = n
                while (t != null && !t.isClickable) t = t.parent
                if ((t ?: n).performAction(AccessibilityNodeInfo.ACTION_CLICK)) "tapped" else if (tapCenter(n)) "tapped by position" else "tap failed"
            }
            "type" -> {
                val text = action.optString("text")
                if (PhoneIntents.isSensitive(text)) return "refused: secret"
                val n = node() ?: rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return "no field"
                if (n.isPassword) return "refused: password field"
                n.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
                val args = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
                if (n.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) "typed" else "type failed"
            }
            "scroll" -> if (scroll(action.optString("dir") == "down")) "scrolled" else "nothing to scroll"
            "back" -> { performGlobalAction(GLOBAL_ACTION_BACK); "went back" }
            "home" -> { performGlobalAction(GLOBAL_ACTION_HOME); "went home" }
            "wait" -> { try { Thread.sleep(action.optLong("ms", 800).coerceIn(200, 5000)) } catch (_: InterruptedException) {}; "waited" }
            "read" -> "read"
            else -> "unknown action"
        }
    }

    private fun tapCenter(n: AccessibilityNodeInfo): Boolean {
        val r = Rect(); n.getBoundsInScreen(r)
        if (r.isEmpty) return false
        val path = Path().apply { moveTo(r.exactCenterX(), r.exactCenterY()) }
        return dispatchGesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, 60)).build(), null, null)
    }

    /** Opens an app only when its name matches exactly (spaces ignored). Safe to call on half-heard speech. */
    private fun openAppExact(name: String): Boolean {
        val pm = packageManager
        val want = name.lowercase().replace(" ", "")
        val apps = pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
        val match = apps.firstOrNull { it.loadLabel(pm).toString().lowercase().replace(" ", "") == want } ?: return false
        val intent = pm.getLaunchIntentForPackage(match.activityInfo.packageName) ?: return false
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        startActivity(intent)
        return true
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

        /** True when the user switched the service on in Settings, even if Android has not bound it yet. */
        fun enabledInSettings(c: Context): Boolean {
            val me = "${c.packageName}/${MiradgeAccessibilityService::class.java.name}"
            val list = android.provider.Settings.Secure.getString(c.contentResolver, android.provider.Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES).orEmpty()
            return list.split(':').any { it.equals(me, true) || it.equals("${c.packageName}/.MiradgeAccessibilityService", true) }
        }
    }
}
