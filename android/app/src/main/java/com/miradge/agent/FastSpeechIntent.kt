package com.miradge.agent

/** Fast, reversible actions from interim speech results. */
object FastSpeechIntent {
    // "open <anything short>" at the end of what has been heard so far. Whether it is a real app is decided by an exact name match on the phone.
    private val appPattern = Regex(
        "(?:^|\\b)(?:(?:hey|okay|ok|miradge|mirage|miraj|jarvis)\\s*[,!.]?\\s*)*(?:please\\s+)?(?:open|launch|start)\\s+(?:the\\s+)?([\\p{L}\\p{N}][\\p{L}\\p{N} ]{1,28}?)(?:\\s+app)?\\s*$",
        RegexOption.IGNORE_CASE
    )
    private val aliases = mapOf(
        "whats app" to "whatsapp", "insta" to "instagram", "ig" to "instagram", "yt" to "youtube", "you tube" to "youtube",
        "snap" to "snapchat", "snap chat" to "snapchat", "fb" to "facebook", "face book" to "facebook", "gmail" to "gmail",
        "g pay" to "google pay", "gpay" to "google pay", "phonepe" to "phonepe", "phone pe" to "phonepe", "play store" to "play store",
    )

    fun extractOpenApp(partialTranscript: String): String? {
        val match = appPattern.find(partialTranscript.trim()) ?: return null
        val name = match.groupValues.getOrNull(1)?.lowercase()?.trim().orEmpty()
        if (name.isEmpty()) return null
        return aliases[name] ?: name
    }
}
