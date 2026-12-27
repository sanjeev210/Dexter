package com.ultron.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Pure tests for the screen-island pill's "ye kya hai?" rules: sensitive-screen
 * blocking and the same cloud consent/routing order as the app's camera vision.
 * The overlay itself (cutout, screenshot, TTS) still needs a phone to verify.
 */
class PilotScreenIslandTest {

    @Test fun blocksBankingPaymentAndPasswordScreens() {
        assertTrue(VisionPolicy.blockedScreen("com.phonepe.app", "PhonePe", false))
        assertTrue(VisionPolicy.blockedScreen("com.google.android.apps.nbu.paisa.user", "Google Pay", false))
        assertTrue(VisionPolicy.blockedScreen("net.one97.paytm", "Paytm", false))
        assertTrue(VisionPolicy.blockedScreen("com.dreamplug.androidapp", "CRED", false))
        assertTrue(VisionPolicy.blockedScreen("com.android.bank", "Bank", false))
        assertTrue(VisionPolicy.blockedScreen("com.android.payment", "Payment", false))
        assertTrue(VisionPolicy.blockedScreen("com.android.password", "Password", false))
        assertTrue("A password box blocks even a normal app",
            VisionPolicy.blockedScreen("com.android.clock", "Clock", true))
    }

    @Test fun allowsNormalScreens() {
        assertFalse(VisionPolicy.blockedScreen("com.android.clock", "Clock", false))
        assertFalse(VisionPolicy.blockedScreen("com.android.browser", "Browser", false))
        assertTrue(PilotRules.secretField("Enter your PIN", ""))
        assertTrue(PilotRules.secretField("", "password_field"))
        assertFalse(PilotRules.secretField("Search", "search_box"))
    }

    @Test fun noCloudWithoutConfiguredKeys() {
        assertTrue(VisionPolicy.cloudTargets(emptyMap()).isEmpty())
        assertTrue(VisionPolicy.cloudTargets(emptyMap(), paid = "claude").isEmpty())
        assertTrue(VisionPolicy.cloudTargets(emptyMap(), paid = "other").isEmpty())
    }

    @Test fun freeProvidersAreUsedOnlyWhenConfiguredAndNotOff() {
        val keys = mapOf("nvidia" to "nv-key", "google" to "goog-key")
        val both = VisionPolicy.cloudTargets(keys)
        assertEquals(listOf("nvidia", "nvidia", "google", "google"), both.map { it.provider })
        assertEquals("nv-key", both.first().key)

        val onlyNvidia = VisionPolicy.cloudTargets(keys, off = setOf("google"))
        assertTrue(onlyNvidia.isNotEmpty())
        assertTrue(onlyNvidia.all { it.provider == "nvidia" })

        assertTrue(VisionPolicy.cloudTargets(keys, off = setOf("nvidia", "google", "openrouter")).isEmpty())
    }

    @Test fun paidProviderNeedsExplicitConsentAndIsTriedFirst() {
        val keys = mapOf("claude" to "cl-key", "nvidia" to "nv-key")
        val withoutConsent = VisionPolicy.cloudTargets(keys, paid = "")
        assertTrue(withoutConsent.none { it.provider == "claude" })
        assertTrue(withoutConsent.any { it.provider == "nvidia" })

        val withConsent = VisionPolicy.cloudTargets(keys, paid = "claude")
        assertEquals("claude", withConsent.first().provider)
        assertTrue(withConsent.any { it.provider == "nvidia" })
    }

    @Test fun customOtherRequiresOtherSelectedAndKey() {
        val keys = mapOf(
            "other.base" to "https://my-ai.example/v1/",
            "other.key" to "pc-other-key",
            "other.model" to "my-model",
        )
        assertTrue(VisionPolicy.cloudTargets(keys, paid = "").isEmpty())

        val custom = VisionPolicy.cloudTargets(keys, paid = "other")
        assertEquals(1, custom.size)
        assertEquals("other", custom.single().provider)
        assertEquals("Your PC’s AI", custom.single().name)
        assertEquals("https://my-ai.example/v1", custom.single().base)

        val own = VisionPolicy.cloudTargets(
            keys + mapOf("cloudKey" to "own-key"),
            paid = "other",
            cloudBase = "https://own.example/v1",
            cloudModel = "own-model",
        )
        assertEquals("Your AI", own.first().name)
        assertEquals("own-key", own.first().key)
        assertEquals("https://own.example/v1", own.first().base)
    }

    @Test fun pillQuestionAndAnswerCleaning() {
        assertEquals("ye kya hai?", VisionPolicy.QUESTION)
        assertEquals("A chat screen.", VisionPolicy.clean(" <think>maybe</think>\nA chat screen. "))
    }

    @Test fun riskyTapsStillRequireConfirmation() {
        assertTrue(PilotRules.risky("Send", ""))
        assertTrue(PilotRules.risky("Pay", ""))
        assertTrue(PilotRules.risky("Delete", ""))
        assertFalse(PilotRules.risky("Search", ""))
        assertFalse(PilotRules.risky("Alarm", ""))
    }
}
