package com.ultron.phone

/**
 * Pure wake-phrase matching and validation, mirrored from frontend/src/lib/handsFree.ts
 * so the foreground service and Settings agree on what counts as the wake phrase.
 */
object WakeWordRules {
    const val DEFAULT_PHRASE = "Dexter"
    const val MAX_LENGTH = 40

    // Common ways Android's recognizer writes "Dexter" (kept in step with handsFree.ts).
    private val dexterAliases = listOf(
        "dexter", "dextars", "dester", "destra", "dexster", "deckster", "dextron",
        "dex ter", "de ster", "deck star", "डेक्सटर", "डेक्स्टर",
    )

    fun normalize(raw: String): String = raw.trim().replace(Regex("\\s+"), " ")

    /** Why a phrase cannot be used, or null when it is valid. */
    fun error(raw: String): String? {
        val phrase = normalize(raw)
        if (phrase.isEmpty()) return "Enter a wake phrase, for example “Dexter”."
        if (phrase.length < 2) return "Use at least two letters."
        if (phrase.length > MAX_LENGTH) return "Keep it under $MAX_LENGTH characters."
        if (!Regex("\\p{L}").containsMatchIn(phrase)) return "Include at least one letter."
        val forbidden = "<>{}[]\\|`~^\$*_=+/"
        if (phrase.any { it in forbidden }) {
            return "Use letters, numbers, spaces, apostrophes or hyphens only."
        }
        if (phrase.split(Regex("\\s+")).size > 5) return "Use five words or fewer."
        return null
    }

    private fun aliasPattern(text: String): String =
        text.split(" ").filter { it.isNotEmpty() }.joinToString("\\s+") { Regex.escape(it) }

    private fun phrasePattern(phrase: String): String {
        val clean = normalize(phrase).ifEmpty { DEFAULT_PHRASE }
        if (clean.equals(DEFAULT_PHRASE, ignoreCase = true)) {
            return dexterAliases.joinToString("|") { aliasPattern(it) }
        }
        return aliasPattern(clean)
    }

    /**
     * What followed the wake phrase, or null when the phrase was not said.
     * Returns "" when only the phrase was heard.
     */
    fun followUp(said: String, phrase: String = DEFAULT_PHRASE): String? {
        val re = Regex(
            "(^|[^\\p{L}\\p{N}])(" + phrasePattern(phrase) + ")(?=\$|[^\\p{L}\\p{N}])",
            RegexOption.IGNORE_CASE,
        )
        val match = re.find(said) ?: return null
        return said.substring(match.range.last + 1)
            .replace(Regex("^[\\s,.!?;:—–-]+"), "")
            .trim()
    }

    /** Same shape as frontend stripWakePhrase: rest of the sentence, or "Yes?" for the bare phrase. */
    fun extractCommand(said: String, phrase: String = DEFAULT_PHRASE): String? =
        followUp(said, phrase)?.ifEmpty { "Yes?" }

    fun hasPhrase(said: String, phrase: String = DEFAULT_PHRASE): Boolean = followUp(said, phrase) != null
}
