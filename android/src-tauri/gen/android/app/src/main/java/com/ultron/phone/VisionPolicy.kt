package com.ultron.phone

/**
 * Pure rules for the "ye kya hai?" screen-vision path. No Android imports so
 * PilotScreenIslandTest can exercise them on any PC.
 *
 * Routing mirrors frontend/src/lib/brain.ts: a cloud provider is only offered
 * when the user has stored its key (encrypted vault), a paid provider only when
 * that provider is switched on, and free providers the user switched off are
 * skipped. Gemma on the phone is tried first whenever its model is present.
 */
object VisionPolicy {
    const val QUESTION = "ye kya hai?"
    const val ASK = "ye kya hai? This picture is a screenshot of my phone's screen right now. " +
        "Say briefly what is shown and what it means. Answer in the language I asked in."
    const val SYSTEM = "You are Dexter, a helpful assistant on the user's phone. " +
        "Answer questions about the screenshot briefly (one or two sentences). " +
        "Never repeat passwords, PINs, card numbers, OTPs or banking details."

    val FREE_PROVIDERS = listOf("nvidia", "openrouter", "google")
    val PAID_PROVIDERS = listOf("claude", "openai")
    private const val OTHER = "other"

    private val BASES = mapOf(
        "nvidia" to "https://integrate.api.nvidia.com/v1",
        "openrouter" to "https://openrouter.ai/api/v1",
        "google" to "https://generativelanguage.googleapis.com/v1beta/openai",
        "claude" to "https://api.anthropic.com/v1",
        "openai" to "https://api.openai.com/v1",
    )
    private val NAMES = mapOf(
        "nvidia" to "NVIDIA",
        "openrouter" to "OpenRouter",
        "google" to "Google",
        "claude" to "Claude",
        "openai" to "OpenAI",
    )
    private val SEES = mapOf(
        "nvidia" to listOf("nvidia/nemotron-3-nano-omni-30b-a3b-reasoning", "nvidia/nemotron-3.5-super-vl-120b-a12b"),
        "openrouter" to listOf("google/gemma-4-26b-a4b-it:free", "google/gemma-4-31b-it:free", "nvidia/nemotron-3.5-super-vl:free"),
        "google" to listOf("gemini-3.5-flash-lite", "gemini-3.8-flash"),
        "claude" to listOf("claude-haiku-5-5"),
        "openai" to listOf("gpt-6-luna"),
    )

    data class CloudTarget(
        val provider: String,
        val name: String,
        val base: String,
        val key: String,
        val model: String,
    )

    /** Banking, payment and password screens are never captured or sent. */
    fun blockedScreen(pkg: String?, appName: String?, hasSecretField: Boolean): Boolean =
        hasSecretField || PilotRules.blocked(pkg, appName)

    /**
     * [keys] holds the decrypted vault values by provider (nvidia, openrouter,
     * google, claude, openai, cloudKey, other.base/key/model).
     * [paid] is link.paid, [off] the free providers the user disabled.
     */
    fun cloudTargets(
        keys: Map<String, String>,
        paid: String = "",
        off: Set<String> = emptySet(),
        cloudBase: String = "",
        cloudModel: String = "",
    ): List<CloudTarget> {
        val out = ArrayList<CloudTarget>()
        fun add(provider: String, name: String, base: String, key: String, model: String) {
            if (key.isBlank() || base.isBlank() || model.isBlank()) return
            out.add(CloudTarget(provider, name, base.trimEnd('/'), key.trim(), model.trim()))
        }

        if (paid == OTHER) {
            val customKey = keys["cloudKey"].orEmpty()
            val pcKey = keys["other.key"].orEmpty()
            val pcBase = keys["other.base"].orEmpty()
            val pcModel = keys["other.model"].orEmpty()
            if (customKey.isNotBlank() && cloudBase.isNotBlank() && cloudModel.isNotBlank()) {
                add(OTHER, "Your AI", cloudBase, customKey, cloudModel)
            } else if (pcKey.isNotBlank() && pcBase.isNotBlank() && pcModel.isNotBlank()) {
                add(OTHER, "Your PC’s AI", pcBase, pcKey, pcModel)
            }
        }

        val free = FREE_PROVIDERS.filter { it !in off }
        val order = if (paid in PAID_PROVIDERS) listOf(paid) + free else free
        for (p in order) {
            val key = keys[p].orEmpty()
            if (key.isBlank()) continue
            val base = BASES[p] ?: continue
            val name = NAMES[p] ?: p
            for (model in SEES[p].orEmpty()) add(p, name, base, key, model)
        }
        return out
    }

    fun clean(text: String): String =
        text.replace(Regex("(?s)<" + "think>.*?</" + "think>"), "").trim()
}
