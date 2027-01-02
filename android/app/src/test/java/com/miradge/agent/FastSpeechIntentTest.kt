package com.miradge.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FastSpeechIntentTest {
    @Test fun opensAllowlistedAppBeforeUtteranceCompletes() {
        assertEquals("whatsapp", FastSpeechIntent.extractOpenApp("open WhatsApp and call"))
        assertEquals("chrome", FastSpeechIntent.extractOpenApp("please launch Chrome now"))
        assertEquals("whatsapp", FastSpeechIntent.extractOpenApp("Hey MIRADGE, open WhatsApp and call"))
    }
    @Test fun doesNotSpeculateConsequentialOrUnknownActions() {
        assertNull(FastSpeechIntent.extractOpenApp("call Alex"))
        assertNull(FastSpeechIntent.extractOpenApp("open my bank and transfer money"))
        assertNull(FastSpeechIntent.extractOpenApp("send a WhatsApp message"))
    }
    @Test fun supportsPartialHindiEnglishPhrase() {
        assertEquals("whatsapp", FastSpeechIntent.extractOpenApp("please open WhatsApp aur"))
    }
    @Test fun worksForAnyAppNameAndAliases() {
        assertEquals("snapchat", FastSpeechIntent.extractOpenApp("open Snapchat"))
        assertEquals("snapchat", FastSpeechIntent.extractOpenApp("miradge open snap chat"))
        assertEquals("instagram", FastSpeechIntent.extractOpenApp("open insta"))
    }
}
