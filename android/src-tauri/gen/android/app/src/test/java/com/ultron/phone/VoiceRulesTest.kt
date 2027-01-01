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

    @Test fun neverAnotherLanguage() = assertNull(VoiceRules.pick(phone, "por", "BRA", true))

    @Test fun namesOfOtherMakers() {
        assertEquals(true, VoiceRules.isMale("en-IN-SMTm00"))
        assertEquals(false, VoiceRules.isMale("en-IN-SMTf00"))
        assertEquals(false, VoiceRules.isMale("English Female 1"))
        assertNull(VoiceRules.isMale("en-US-language"))
    }

    @Test fun explicitVoiceMustMatchLanguageAndAccent() {
        assertEquals("en-in-x-ena-local", VoiceRules.explicit(phone, "en-in-x-ena-local", "eng", "IND")?.name)
        // A British or Hindi voice is not compatible with an Indian English request.
        assertNull(VoiceRules.explicit(phone, "en-gb-x-gbb-local", "eng", "IND"))
        assertNull(VoiceRules.explicit(phone, "hi-in-x-hia-local", "eng", "IND"))
        assertNull(VoiceRules.explicit(phone, "missing", "eng", "IND"))
    }

    @Test fun explicitVoiceNeedsToBeInstalledOrOnlineAndNotBroken() {
        val fresh = listOf(v("en-in-x-end-local", "eng", "IND").copy(installed = false))
        assertNull(VoiceRules.explicit(fresh, "en-in-x-end-local", "eng", "IND"))
        val online = listOf(v("en-in-x-end-network", "eng", "IND", network = true).copy(installed = false))
        assertEquals("en-in-x-end-network", VoiceRules.explicit(online, "en-in-x-end-network", "eng", "IND")?.name)
        assertNull(VoiceRules.explicit(phone, "en-in-x-ena-local", "eng", "IND", setOf("en-in-x-ena-local")))
    }

    @Test fun resolveFallsBackSafelyWhenExplicitVoiceIsUnavailableOrIncompatible() {
        assertEquals("en-in-x-ena-local", VoiceRules.resolve(phone, "en-in-x-ena-local", "eng", "IND", false)?.name)
        // Wrong accent: fall back to the best Indian English female voice.
        assertEquals("en-in-x-ena-local", VoiceRules.resolve(phone, "en-gb-x-gbb-local", "eng", "IND", false)?.name)
        // Missing voice: fall back to the requested sex for that locale.
        assertEquals("en-in-x-end-local", VoiceRules.resolve(phone, "gone", "eng", "IND", true)?.name)
        // Broken explicit voice: fall back to another compatible voice.
        assertEquals("en-in-x-ene-network", VoiceRules.resolve(phone, "en-in-x-end-local", "eng", "IND", true, setOf("en-in-x-end-local"))?.name)
    }

    @Test fun forLanguageOrdersNaturalCompatibleVoicesAndHidesUnusableOnes() {
        val many = phone + listOf(
            v("en-in-x-end-network", "eng", "IND", true),
            v("en-in-uninstalled", "eng", "IND").copy(installed = false),
        )
        val names = VoiceRules.forLanguage(many, "eng", "IND").map { it.name }
        // Same country first, offline before online, higher quality first; never other languages.
        assertEquals(listOf("en-in-x-ena-local", "en-in-x-end-local", "en-in-x-end-network", "en-in-x-ene-network"), names.take(4))
        assertEquals(Boolean.FALSE, names.contains("en-in-uninstalled"))
        assertEquals(Boolean.FALSE, names.contains("hi-in-x-hia-local"))
        assertEquals(Boolean.TRUE, names.containsAll(listOf("en-gb-x-gbb-local", "en-US-language")))
    }
}
