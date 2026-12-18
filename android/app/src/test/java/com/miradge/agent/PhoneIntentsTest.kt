package com.miradge.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PhoneIntentsTest {
    @Test fun opensApps() {
        assertEquals(PhoneAction.OpenApp("whatsapp"), PhoneIntents.parse("Open WhatsApp"))
        assertEquals(PhoneAction.OpenApp("youtube"), PhoneIntents.parse("youtube kholo"))
    }

    @Test fun navigation() {
        assertEquals(PhoneAction.Back, PhoneIntents.parse("wapas"))
        assertEquals(PhoneAction.Home, PhoneIntents.parse("Home."))
        assertEquals(PhoneAction.Scroll(true), PhoneIntents.parse("neeche"))
        assertEquals(PhoneAction.Scroll(false), PhoneIntents.parse("scroll up"))
    }

    @Test fun looseNavigationPhrases() {
        assertEquals(PhoneAction.Home, PhoneIntents.parse("go to home screen"))
        assertEquals(PhoneAction.Home, PhoneIntents.parse("please take me home"))
        assertEquals(PhoneAction.Home, PhoneIntents.parse("होम स्क्रीन पर जाओ"))
        assertEquals(PhoneAction.Back, PhoneIntents.parse("go back please"))
    }

    @Test fun clickAndConfirm() {
        assertEquals(PhoneAction.ClickText("search", false), PhoneIntents.parse("tap search"))
        assertEquals(PhoneAction.ClickText("send", true), PhoneIntents.parse("confirm click send"))
        assertTrue(PhoneIntents.isRisky("Send"))
        assertFalse(PhoneIntents.isRisky("Search"))
    }

    @Test fun typePreservesCase() {
        assertEquals(PhoneAction.TypeText("Hello Rahul"), PhoneIntents.parse("type Hello Rahul"))
    }

    @Test fun pcGoalsAreForwarded() {
        assertEquals(PhoneAction.SendToPc("open youtube and play lofi"), PhoneIntents.parse("open youtube and play lofi on my pc"))
        assertEquals(PhoneAction.SendToPc("chrome kholo"), PhoneIntents.parse("pc pe chrome kholo"))
        assertEquals(PhoneAction.Agent("summarise my downloads folder"), PhoneIntents.parse("summarise my downloads folder"))
    }

    @Test fun secretsAreNeverTyped() {
        assertTrue(PhoneIntents.isSensitive("my password is 1234"))
        assertFalse(PhoneIntents.isSensitive("hello"))
    }

    @Test fun multiStepGoalIsNotAnAppName() {
        assertEquals(PhoneAction.Agent("open youtube and play lofi"), PhoneIntents.parse("open youtube and play lofi"))
    }
}
