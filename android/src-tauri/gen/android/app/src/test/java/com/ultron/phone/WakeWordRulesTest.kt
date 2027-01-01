package com.ultron.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WakeWordRulesTest {
    @Test fun validatesAndNormalizesPhrases() {
        assertEquals("Hey Dexter", WakeWordRules.normalize("  Hey   Dexter  "))
        assertNull(WakeWordRules.error("Dexter"))
        assertNull(WakeWordRules.error("Hey Dexter"))
        assertTrue(WakeWordRules.error("  ")!!.contains("Enter a wake phrase"))
        assertTrue(WakeWordRules.error("X")!!.contains("at least two"))
        assertTrue(WakeWordRules.error("a".repeat(41))!!.contains("under 40"))
        assertTrue(WakeWordRules.error("<script>")!!.contains("letters"))
        assertTrue(WakeWordRules.error("one two three four five six")!!.contains("five words"))
    }

    @Test fun matchesDefaultPhraseAndCommonMishearings() {
        assertEquals("open WhatsApp", WakeWordRules.followUp("Dexter, open WhatsApp"))
        assertEquals("what time is it", WakeWordRules.followUp("hey deckster what time is it"))
        assertEquals("कैमरा खोलो", WakeWordRules.followUp("डेक्सटर, कैमरा खोलो"))
        assertEquals("", WakeWordRules.followUp("Dexter"))
        assertEquals("Yes?", WakeWordRules.extractCommand("Dexter"))
        assertNull(WakeWordRules.followUp("open WhatsApp"))
    }

    @Test fun supportsCustomPhraseWithoutMatchingInsideWords() {
        val phrase = "Hey Nova"
        assertTrue(WakeWordRules.hasPhrase("Hey Nova, call mom", phrase))
        assertEquals("call mom", WakeWordRules.followUp("hey   nova call mom", phrase))
        assertFalse(WakeWordRules.hasPhrase("Hey Novalin call mom", phrase))
        assertFalse(WakeWordRules.hasPhrase("Dexter call mom", phrase))
    }
}
