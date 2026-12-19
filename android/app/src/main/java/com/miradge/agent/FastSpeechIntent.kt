package com.miradge.agent

/** Fast, reversible actions from interim speech results. */
object FastSpeechIntent {
    private val appPattern = Regex(
        "(?:^|\\b)(?:(?:hey|okay|ok|miradge|mirage|miraj|jarvis)\\s*[,!.]?\\s*)*(?:please\\s+)?(?:open|launch|start)\\s+(whatsapp|chrome|calculator|settings|camera|maps|telegram|messages|phone|notepad|explorer)\\b",
        RegexOption.IGNORE_CASE
    )

    fun extractOpenApp(partialTranscript: String): String? {
        val match = appPattern.find(partialTranscript.trim()) ?: return null
        return match.groupValues.getOrNull(1)?.lowercase()
    }
}
