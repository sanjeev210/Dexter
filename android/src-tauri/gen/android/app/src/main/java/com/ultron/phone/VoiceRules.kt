package com.ultron.phone

/** One voice of the phone's text-to-speech, without Android types, so a plain test can check the choice. */
data class VoiceInfo(val name: String, val lang: String, val country: String, val quality: Int, val network: Boolean, val installed: Boolean = true)

/** Which voice speaks. Android doesn't say whether a voice is male, so its name has to tell. */
object VoiceRules {
    // Google's voices are named like "en-in-x-end-local"; the three letters are the speaker.
    private val MALE = setOf("end", "ene", "gbb", "gbd", "rjs", "iol", "iom", "tpd", "hid", "hie", "ptd")
    private val FEMALE = setOf("ena", "enc", "gba", "gbc", "gbg", "fis", "sfg", "iob", "iog", "tpc", "tpf", "hia", "hic", "cfn", "afs", "pte")

    /** true = male, false = female, null = the name doesn't say. */
    fun isMale(name: String): Boolean? {
        val n = name.lowercase()
        val who = Regex("-x-([a-z]{3})").find(n)?.groupValues?.get(1)
        return when {
            who in MALE -> true
            who in FEMALE -> false
            Regex("female|smtf\\d").containsMatchIn(n) -> false // Samsung: en-IN-SMTf00, en-IN-SMTm00
            Regex("male|smtm\\d").containsMatchIn(n) -> true
            else -> null
        }
    }

    /** A voice can be spoken offline when installed, or online while the network voice is reachable. */
    fun usable(v: VoiceInfo, unavailable: Set<String> = emptySet()): Boolean =
        v.name !in unavailable && (v.installed || v.network)

    /** Same accent as well as same language: Android locales are ISO-3 here (eng / IND). */
    fun sameLocale(v: VoiceInfo, lang: String, country: String): Boolean = v.lang == lang && v.country == country

    /**
     * The best voice of that language and sex: the same country first, then offline, then quality.
     * An offline voice still to be downloaded stays silent; its online twin speaks meanwhile.
     */
    fun pick(voices: List<VoiceInfo>, lang: String, country: String, male: Boolean): VoiceInfo? =
        voices.filter { it.lang == lang && isMale(it.name) == male && (it.installed || it.network) }
            .sortedBy { it.name }
            .maxWithOrNull(compareBy({ it.country == country }, { !it.network }, { it.quality }))

    /** Voices for the language, ready to offer in Settings: same accent first, then natural (higher quality). */
    fun forLanguage(voices: List<VoiceInfo>, lang: String, country: String, unavailable: Set<String> = emptySet()): List<VoiceInfo> =
        voices.filter { it.lang == lang && usable(it, unavailable) }
            .sortedWith(
                compareByDescending<VoiceInfo> { it.country == country }
                    .thenBy { it.network }
                    .thenByDescending { it.quality }
                    .thenBy { it.name },
            )

    /**
     * An explicitly chosen voice only when it is still present for that language and accent and
     * hasn't failed on this engine. Otherwise null, so callers use pick() as the safe fallback
     * instead of forcing an incompatible accent onto the engine.
     */
    fun explicit(
        voices: List<VoiceInfo>,
        name: String,
        lang: String,
        country: String,
        unavailable: Set<String> = emptySet(),
    ): VoiceInfo? = voices.firstOrNull { it.name == name && sameLocale(it, lang, country) && usable(it, unavailable) }

    /** Explicit choice if valid, otherwise the best compatible voice of the same language and sex. */
    fun resolve(
        voices: List<VoiceInfo>,
        requestedName: String,
        lang: String,
        country: String,
        male: Boolean,
        unavailable: Set<String> = emptySet(),
    ): VoiceInfo? =
        explicit(voices, requestedName, lang, country, unavailable)
            ?: pick(usableFilter(voices, unavailable), lang, country, male)

    private fun usableFilter(voices: List<VoiceInfo>, unavailable: Set<String>): List<VoiceInfo> =
        voices.filter { usable(it, unavailable) }
}
