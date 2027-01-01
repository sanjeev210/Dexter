package com.ultron.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ScreenRulesTest {
    @Test fun scalesLargeScreensAndKeepsSmallOnes() {
        assertEquals(1280 to 720, ScreenRules.scaledSize(1920, 1080))
        assertEquals(720 to 1280, ScreenRules.scaledSize(1080, 1920))
        assertEquals(800 to 600, ScreenRules.scaledSize(800, 600))
        assertEquals(1 to 1, ScreenRules.scaledSize(0, 600))
    }

    @Test fun detectsBlackProtectedFramesAndAllowsRealContent() {
        val w = 20
        val h = 20
        val dark = 0xFF000000.toInt()
        val bright = 0xFFFFFFFF.toInt()

        assertTrue(ScreenRules.isBlank(IntArray(w * h) { dark }, w, h))
        assertTrue(ScreenRules.isBlank(IntArray(w * h) { 0 }, w, h))

        // Black app content under a visible bright status bar: still protected/blank in the center.
        val statusBar = IntArray(w * h) { i ->
            val y = i / w
            if (y < 2) bright else dark
        }
        assertTrue(ScreenRules.isBlank(statusBar, w, h))

        // A normal screen with readable content in the middle is not blank.
        val content = IntArray(w * h) { i ->
            val x = i % w
            val y = i / w
            if (x in 6 until 14 && y in 6 until 14) bright else dark
        }
        assertFalse(ScreenRules.isBlank(content, w, h))

        assertTrue(ScreenRules.isBlank(IntArray(0), w, h))
        assertTrue(ScreenRules.blankMessage(1280, 720).contains("protects"))
    }
}
