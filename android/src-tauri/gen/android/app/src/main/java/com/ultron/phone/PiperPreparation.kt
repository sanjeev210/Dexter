package com.ultron.phone

/** Time bounds for each offline Piper stage so a stuck download/load/synthesis cannot hang speech. */
data class PiperTimeouts(
    val connectMs: Int = 10_000,
    val readMs: Int = 20_000,
    val downloadMs: Long = 120_000L,
    val checksumMs: Long = 20_000L,
    val extractMs: Long = 60_000L,
    val modelLoadMs: Long = 30_000L,
    val speakMs: Long = 20_000L,
    val retryCooldownMs: Long = 15_000L,
    val retryDelayMs: Long = 500L,
    val downloadAttempts: Int = 2,
    val lockWaitMs: Long = 5_000L,
)

enum class PiperRoute { ANDROID_TTS, PIPER }

data class PiperSpeakDecision(
    val route: PiperRoute,
    val startPreparation: Boolean,
    val lastError: String? = null,
)

/**
 * Decides whether a sentence can use Piper yet. Piper never owns a sentence until
 * its model has been downloaded, extracted and loaded; until then speech uses
 * Android TTS immediately while at most one background preparation runs per language.
 */
class PiperPreparationState(
    private val retryCooldownMs: Long,
    private val clock: () -> Long = { System.currentTimeMillis() },
) {
    enum class Phase { IDLE, PREPARING, READY, ERROR }

    private data class Entry(
        var phase: Phase = Phase.IDLE,
        var error: String? = null,
        var retryAt: Long = 0L,
    )

    private val entries = HashMap<String, Entry>()

    @Synchronized
    fun decide(language: String): PiperSpeakDecision {
        val entry = entries.getOrPut(language) { Entry() }
        if (entry.phase == Phase.READY) return PiperSpeakDecision(PiperRoute.PIPER, false)
        val now = clock()
        val start = entry.phase == Phase.IDLE || (entry.phase == Phase.ERROR && now >= entry.retryAt)
        if (start) {
            entry.phase = Phase.PREPARING
            entry.error = null
            entry.retryAt = 0L
        }
        return PiperSpeakDecision(PiperRoute.ANDROID_TTS, start, entry.error)
    }

    /** Explicit Retry: allowed even during the error cooldown, but never duplicates a running attempt. */
    @Synchronized
    fun beginExplicit(language: String): Boolean {
        val entry = entries.getOrPut(language) { Entry() }
        if (entry.phase == Phase.PREPARING) return false
        entry.phase = Phase.PREPARING
        entry.error = null
        entry.retryAt = 0L
        return true
    }

    @Synchronized
    fun markReady(language: String) {
        val entry = entries.getOrPut(language) { Entry() }
        entry.phase = Phase.READY
        entry.error = null
        entry.retryAt = 0L
    }

    @Synchronized
    fun markError(language: String, message: String) {
        val entry = entries.getOrPut(language) { Entry() }
        entry.phase = Phase.ERROR
        entry.error = message
        entry.retryAt = clock() + retryCooldownMs
    }

    @Synchronized
    fun phase(language: String): Phase = entries[language]?.phase ?: Phase.IDLE

    @Synchronized
    fun error(language: String): String? = entries[language]?.error
}
