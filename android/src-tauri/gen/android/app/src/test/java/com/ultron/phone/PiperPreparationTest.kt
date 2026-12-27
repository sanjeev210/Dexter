package com.ultron.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PiperPreparationTest {
    @Test fun speaksWithAndroidWhilePreparingAndRetriesAfterCooldown() {
        var now = 1_000L
        val state = PiperPreparationState(retryCooldownMs = 5_000L, clock = { now })

        // Not ready yet: speak with Android immediately and start one background preparation.
        val first = state.decide("en")
        assertEquals(PiperRoute.ANDROID_TTS, first.route)
        assertTrue(first.startPreparation)
        assertNull(first.lastError)

        // A second sentence while still preparing speaks with Android and does not start a duplicate job.
        val second = state.decide("en")
        assertEquals(PiperRoute.ANDROID_TTS, second.route)
        assertFalse(second.startPreparation)

        // Only once model and engine are ready does Piper own the sentence.
        state.markReady("en")
        val ready = state.decide("en")
        assertEquals(PiperRoute.PIPER, ready.route)
        assertFalse(ready.startPreparation)

        // A failure makes the next sentence fall back immediately, with no tight retry loop.
        state.markError("en", "model load timed out")
        val failed = state.decide("en")
        assertEquals(PiperRoute.ANDROID_TTS, failed.route)
        assertFalse(failed.startPreparation)
        assertEquals("model load timed out", failed.lastError)

        now += 5_000L
        val retry = state.decide("en")
        assertEquals(PiperRoute.ANDROID_TTS, retry.route)
        assertTrue(retry.startPreparation)
        assertNull(retry.lastError)

        // Explicit retry is allowed immediately, but never starts a second parallel attempt.
        assertFalse(state.beginExplicit("en"))
        state.markError("en", "checksum mismatch")
        assertTrue(state.beginExplicit("en"))
        assertFalse(state.beginExplicit("en"))
        assertEquals(PiperPreparationState.Phase.PREPARING, state.phase("en"))
    }
}
