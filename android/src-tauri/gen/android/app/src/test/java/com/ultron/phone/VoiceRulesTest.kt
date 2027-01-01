package com.ultron.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class VoiceRulesTest {
    private fun v(name: String, lang: String, country: String, network: Boolean = false) = VoiceInfo(name, lang, country, 400, network)
    private val phone = listOf(
        v("en-in-x-ena-local", "eng", "IND"), v("en-in-x-ene-network", "eng", "IND", true), v("en-in-x-end-local", "eng", "IND"),
        v("en-gb-x-gbb-local", "eng", "GBR"), v("en-US-language", "eng", "USA"), v("hi-in-x-hia-local", "hin", "IND"), v("hi-in-x-hid-local", "hin", "IND"),
    )

    @Test fun picksTheSexYouChose() {
        assertEquals("en-in-x-end-local", VoiceRules.pick(phone, "eng", "IND", true)?.name)
        assertEquals("en-in-x-ena-local", VoiceRules.pick(phone, "eng", "IND", false)?.name)
        assertEquals("hi-in-x-hid-local", VoiceRules.pick(phone, "hin", "IND", true)?.name)
    }

    @Test fun anotherCountryBeforeTheWrongSex() =
        assertEquals("en-gb-x-gbb-local", VoiceRules.pick(phone.filter { "en-in" !in it.name }, "eng", "IND", true)?.name)

    @Test fun onlineUntilTheOfflineOneIsDownloaded() {
        val fresh = listOf(v("en-in-x-end-local", "eng", "IND").copy(installed = false), v("en-in-x-end-network", "eng", "IND", true).copy(installed = false))
        assertEquals("en-in-x-end-network", VoiceRules.pick(fresh, "eng", "IND", true)?.name)
        assertNull(VoiceRules.pick(fresh.take(1), "eng", "IND", true))
    }

    @Test fun theMoreNaturalVoiceWinsEvenWhenItNeedsTheNetwork() {
        val natural = listOf(
            VoiceInfo("en-in-x-end-local", "eng", "IND", 200, false),
            VoiceInfo("en-in-x-end-network", "eng", "IND", 400, true),
        )
        assertEquals("en-in-x-end-network", VoiceRules.pick(natural, "eng", "IND", true)?.name)
        // Equal quality: the offline voice still wins (no network dependency).
        val equal = listOf(
            VoiceInfo("en-in-x-end-local", "eng", "IND", 400, false),
            VoiceInfo("en-in-x-end-network", "eng", "IND", 400, true),
        )
        assertEquals("en-in-x-end-local", VoiceRules.pick(equal, "eng", "IND", true)?.name)
        // The right country still beats a better voice from another one.
        val abroad = listOf(
            VoiceInfo("en-in-x-end-local", "eng", "IND", 200, false),
            VoiceInfo("en-in-x-gbb-network", "eng", "GBR", 400, true),
        )
        assertEquals("en-in-x-end-local", VoiceRules.pick(abroad, "eng", "IND", true)?.name)
    }

    @Test fun neverAnotherLanguage() = assertNull(VoiceRules.pick(phone, "por", "BRA", true))

    @Test fun namesOfOtherMakers() {
        assertEquals(true, VoiceRules.isMale("en-IN-SMTm00"))
        assertEquals(false, VoiceRules.isMale("en-IN-SMTf00"))
        assertEquals(false, VoiceRules.isMale("English Female 1"))
        assertNull(VoiceRules.isMale("en-US-language"))
    }
}
