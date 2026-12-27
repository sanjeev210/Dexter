package com.ultron.phone

import org.junit.Assert.assertTrue
import org.junit.Assert.assertFalse
import org.junit.Test

/**
 * Tests for the screen-island pill functionality: blocking sensitive screens
 * and the "ye kya hai?" vision question flow.
 *
 * NOTE: Full integration tests require a physical device with a front-camera
 * cutout and an Android accessibility service. These tests verify the logic
 * that can be exercised without the device framework.
 */
class PilotScreenIslandTest {

    @Test fun blocksBankingApps() {
        // Banking apps should be blocked from vision analysis
        assertTrue("Banking app should be blocked",
            PilotRules.blocked("com.android.bank", "Bank"))
        assertTrue("Payment app should be blocked",
            PilotRules.blocked("com.android.payment", "Payment"))
        assertTrue("Password manager should be blocked",
            PilotRules.blocked("com.android.password", "Password"))
    }

    @Test fun allowsNonSensitiveApps() {
        // Normal apps should not be blocked
        assertFalse("Clock should not be blocked",
            PilotRules.blocked("com.android.clock", "Clock"))
        assertFalse("Browser should not be blocked",
            PilotRules.blocked("com.android.browser", "Browser"))
    }

    @Test fun riskyTapsRequireConfirmation() {
        // Risky taps should still require confirmation (existing behavior preserved)
        assertTrue("Send button should be risky", PilotRules.risky("Send", ""))
        assertTrue("Pay button should be risky", PilotRules.risky("Pay", ""))
        assertTrue("Delete button should be risky", PilotRules.risky("Delete", ""))
    }

    @Test fun safeTapsDoNotRequireConfirmation() {
        // Safe taps should not require confirmation
        assertFalse("Search button should be safe", PilotRules.risky("Search", ""))
        assertFalse("Alarm button should be safe", PilotRules.risky("Alarm", ""))
    }
}