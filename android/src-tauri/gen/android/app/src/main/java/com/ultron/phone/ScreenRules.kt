package com.ultron.phone

import kotlin.math.max
import kotlin.math.roundToInt

/** Pure helpers for on-demand MediaProjection screen capture (plain tests, no Android types). */
object ScreenRules {
    const val MAX_EDGE = 1280
    private const val DARK_SUM = 24 // r + g + b <= 24 counts as near-black
    private const val TRANSPARENT = 0

    /** Downscale large screens so one transient JPEG stays small. */
    fun scaledSize(width: Int, height: Int, maxEdge: Int = MAX_EDGE): Pair<Int, Int> {
        if (width <= 0 || height <= 0) return 1 to 1
        val longest = max(width, height)
        if (longest <= maxEdge) return width to height
        val scale = maxEdge.toDouble() / longest
        return max(1, (width * scale).roundToInt()) to max(1, (height * scale).roundToInt())
    }

    private fun nearBlack(pixel: Int): Boolean {
        val alpha = (pixel ushr 24) and 0xFF
        if (alpha == TRANSPARENT) return true
        val r = (pixel ushr 16) and 0xFF
        val g = (pixel ushr 8) and 0xFF
        val b = pixel and 0xFF
        return r + g + b <= DARK_SUM
    }

    /**
     * Protected apps (passwords, banking, DRM video) come back black from Android's
     * MediaProjection. Treat an all-black frame or a black center region as blank so
     * the app explains it instead of sending an empty picture to an AI.
     */
    fun isBlank(pixels: IntArray, width: Int, height: Int): Boolean {
        if (pixels.isEmpty() || width <= 0 || height <= 0 || pixels.size < width * height) return true
        var dark = 0
        for (i in 0 until width * height) {
            if (nearBlack(pixels[i])) dark++
        }
        if (dark.toLong() * 100 >= width.toLong() * height.toLong() * 99) return true

        val left = width / 5
        val right = width - left
        val top = height / 5
        val bottom = height - top
        if (right <= left || bottom <= top) return false
        var centerDark = 0
        var centerTotal = 0
        for (y in top until bottom) {
            val row = y * width
            for (x in left until right) {
                centerTotal++
                if (nearBlack(pixels[row + x])) centerDark++
            }
        }
        return centerTotal > 0 && centerDark.toLong() * 100 >= centerTotal.toLong() * 99
    }

    fun blankMessage(width: Int, height: Int): String =
        "The captured screen is black (${width}×${height}). Android protects some apps, such as passwords, banking and DRM video, " +
            "from screen capture, so I can't see this one. Sharing was not sent to any AI."
}
