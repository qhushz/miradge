package com.miradge.agent

/** What the user asked the phone to do. Parsed from speech, Hindi/Hinglish or English. No Android types, so it is unit-testable. */
sealed class PhoneAction {
    data class OpenApp(val name: String) : PhoneAction()
    data class ClickText(val text: String, val confirmed: Boolean) : PhoneAction()
    data class TypeText(val text: String) : PhoneAction()
    data class Scroll(val down: Boolean) : PhoneAction()
    object Back : PhoneAction()
    object Home : PhoneAction()
    object Recents : PhoneAction()
    object Notifications : PhoneAction()
    object LockScreen : PhoneAction()
    object ReadScreen : PhoneAction()
    /** The user said to do it on their computer. */
    data class SendToPc(val goal: String) : PhoneAction()
    /** Anything else is a goal for the phone agent (brain on the server, hands on this phone). */
    data class Agent(val goal: String) : PhoneAction()
}

object PhoneIntents {
    private val risky = Regex("\\b(send|submit|buy|pay|purchase|order|checkout|delete|remove|post|publish|confirm|transfer|subscribe|log ?out|sign out|uninstall|install|share)\\b")
    private val sensitive = Regex("\\b(password|passcode|otp|one[- ]time|cvv|card number|upi pin|atm pin|seed phrase|private key)\\b")
    private val openWords = listOf("open", "launch", "start", "kholo", "khol do", "khol", "chalu karo", "chalao")
    /** "on my pc", "in the laptop", "to desktop", "pc pe", "laptop mein" and similar. */
    private val pcPhrase = Regex("\\b(on|in|to|at)\\s+(my\\s+|the\\s+)(pc|computer|laptop|desktop)\\b|\\b(on|to)\\s+(pc|computer|laptop)\\b|\\b(pc|computer|laptop|desktop)\\s+(pe|par|me|mein|men|mai|ko)\\b")

    private val fileSendPhrase = Regex("\\b(send|share|bhej|bhejo|bhej do|transfer|move)\\b.*\\b(photo|photos|pic|pics|picture|pictures|image|images|video|videos|file|files|document|doc|pdf|screenshot|song|audio|recording)\\b")

    fun isSensitive(text: String) = sensitive.containsMatchIn(text.lowercase())
    fun isRisky(label: String) = risky.containsMatchIn(label.lowercase())

    /** "open youtube and play lofi" is a task, not an app name. */
    private fun isAppName(name: String) = name.split(" ").size <= 3 && !Regex("\\b(and|then|aur|phir)\\b").containsMatchIn(name)

    // Google sometimes returns Hindi words in Devanagari; map the command words back to the ones we know.
    private val devanagari = listOf(
        "होम स्क्रीन" to "home", "होम" to "home", "वापस" to "back", "पीछे" to "back", "नोटिफिकेशन" to "notifications",
        "लॉक" to "lock", "स्क्रीन" to "screen", "खोलो" to "kholo", "खोल" to "khol", "ओपन" to "open", "पर" to "par", "जाओ" to "jao", "करो" to "karo"
    )
    private val filler = Regex("\\b(please|plz|hey|ok|okay|miradge|jarvis|the|to|me|take|go|jao|ja|karo|kar|do|screen|par|pe|ko)\\b")

    fun parse(raw: String): PhoneAction {
        var norm = raw
        for ((from, to) in devanagari) norm = norm.replace(from, " $to ")
        val t = norm.trim().lowercase().replace(Regex("[.!?,]+$"), "").replace(Regex("\\s+"), " ")
        val core = t.replace(filler, " ").replace(Regex("\\s+"), " ").trim()
        when (core) {
            "home", "homescreen", "ghar", "main" -> return PhoneAction.Home
            "back", "wapas", "peeche", "piche" -> return PhoneAction.Back
            "recents", "recent apps", "recent" -> return PhoneAction.Recents
            "notifications", "notification", "show notifications" -> return PhoneAction.Notifications
        }
        if (t.isEmpty()) return PhoneAction.Agent(raw.trim())
        // "send the ship photo to my pc": a file job for the phone agent (open it, Share, pick "Send to my PC").
        if (fileSendPhrase.containsMatchIn(t) && (pcPhrase.containsMatchIn(t) || Regex("\\b(pc|computer|laptop)\\b").containsMatchIn(t))) {
            return PhoneAction.Agent("Send a file to the user's computer. Request: \"" + raw.trim() + "\". Find that file or photo (Gallery, Photos or Files; search for it by name or look at recent items), open it, tap Share, then choose 'Send to my PC' in the share sheet. Do nothing else with it.")
        }
        if (pcPhrase.containsMatchIn(t) || t.startsWith("pc ") || t.startsWith("computer ") || t.startsWith("laptop ")) {
            var goal = pcPhrase.replace(t, " ")
            goal = goal.replace(Regex("^(pc|computer|laptop)\\s+"), "").replace(Regex("\\s+"), " ").trim()
            return PhoneAction.SendToPc(if (goal.isEmpty()) raw.trim() else goal)
        }
        // "back to home", "go to the home screen", "take me home", "return to homescreen" and similar are one button press, not an AI task.
        if (Regex("^(?:please\\s+)?(?:go |come |get |take me |bring me |return |back )*(?:back )?(?:to )?(?:the |my )?home ?(?:screen|page)?(?: now)?$").matches(t)) return PhoneAction.Home
        when (t) {
            "back", "go back", "wapas", "peeche", "piche", "wapas jao" -> return PhoneAction.Back
            "home", "go home", "home screen", "ghar", "home jao" -> return PhoneAction.Home
            "recents", "recent apps", "show recents", "recent" -> return PhoneAction.Recents
            "notifications", "show notifications", "notification dikhao", "notification kholo" -> return PhoneAction.Notifications
            "lock", "lock phone", "lock screen", "phone lock karo", "screen lock karo" -> return PhoneAction.LockScreen
            "read screen", "read the screen", "screen padho", "screen par kya hai", "what is on the screen" -> return PhoneAction.ReadScreen
            "scroll down", "neeche", "niche", "neeche scroll karo", "niche scroll karo", "down" -> return PhoneAction.Scroll(true)
            "scroll up", "upar", "oopar", "upar scroll karo", "up" -> return PhoneAction.Scroll(false)
        }
        // "open whatsapp" / "whatsapp kholo"
        for (w in openWords) {
            if (t.startsWith("$w ")) {
                val name = t.removePrefix("$w ").removePrefix("the ").removeSuffix(" app").trim()
                if (name.isNotEmpty() && isAppName(name)) return PhoneAction.OpenApp(name)
            }
            if (t.endsWith(" $w")) {
                val name = t.removeSuffix(" $w").removeSuffix(" app").trim()
                if (name.isNotEmpty() && isAppName(name)) return PhoneAction.OpenApp(name)
            }
        }
        // "open chat of Rahul", "Rahul ki chat kholo", "chat with Rahul": find the chat in the list, never the profile photo.
        val chatOf = Regex("^(?:open |kholo |show )?(?:the )?(?:whatsapp |snapchat |instagram |telegram )?(?:chat|chats|conversation|message|messages) (?:of|with|from|ka|ki|ke) ([\\p{L}][\\p{L} ]{0,30})$").find(t)
            ?: Regex("^([\\p{L}][\\p{L} ]{0,30}?) (?:ki|ka|ke|ki wali) (?:chat|chats|conversation|message|messages)(?: kholo| khol do| open| dikhao)?$").find(t)
        if (chatOf != null) {
            val who = chatOf.groupValues[1].trim()
            val app = Regex("\\b(whatsapp|snapchat|instagram|telegram)\\b").find(t)?.value ?: "WhatsApp"
            return PhoneAction.Agent("Open the $app chat with \"$who\". Open $app, tap the search (magnifier) icon, type the name, and tap the matching CHAT ROW by its name text. Never tap the round profile photo: that only opens a picture preview. Verify the conversation screen is open with $who in the header. If several people match, read them out and ask which one.")
        }
        // "click send" / "tap on search" / "confirm click send"
        val confirmed = t.startsWith("confirm ")
        val body = t.removePrefix("confirm ").trim()
        for (w in listOf("click on", "tap on", "press on", "click", "tap", "press", "dabao", "daba do")) {
            if (body.startsWith("$w ")) {
                val label = body.removePrefix("$w ").trim()
                if (label.isNotEmpty()) return PhoneAction.ClickText(label, confirmed)
            }
        }
        for (w in listOf("type", "write", "likho", "likh do")) {
            if (body.startsWith("$w ")) {
                val text = raw.trim().substring(raw.trim().indexOf(' ') + 1).trim()
                if (text.isNotEmpty()) return PhoneAction.TypeText(text)
            }
        }
        return PhoneAction.Agent(raw.trim())
    }
}
