package com.ultron.phone

import java.io.File

/**
 * The two offline Piper voices Dexter downloads on demand.
 *
 * Keep the URLs, sizes and SHA-256 checksums in sync with frontend/src/lib/piper.ts.
 * Nothing here is bundled in the APK: VoicePlugin downloads and verifies the archive
 * the first time that voice is needed, and falls back to Android TTS on any failure.
 */
data class PiperModelSpec(
    val language: String,
    val label: String,
    val archiveName: String,
    val rootDir: String,
    val modelFile: String,
    val tokensFile: String,
    val configFile: String,
    val phonemizerVoice: String,
    val url: String,
    val sha256: String,
    val bytes: Long,
)

object PiperModels {
    private const val RELEASE = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models"

    val english = PiperModelSpec(
        language = "en",
        label = "English",
        archiveName = "vits-piper-en_US-hfc_male-medium.tar.bz2",
        rootDir = "vits-piper-en_US-hfc_male-medium",
        modelFile = "en_US-hfc_male-medium.onnx",
        tokensFile = "tokens.txt",
        configFile = "en_US-hfc_male-medium.onnx.json",
        phonemizerVoice = "en-us",
        url = "$RELEASE/vits-piper-en_US-hfc_male-medium.tar.bz2",
        sha256 = "76388f84acfca8ba5c0ed1636a26ada14c598abd52e76f110d4756fe326fc5f2",
        bytes = 67_214_049L,
    )

    val hindi = PiperModelSpec(
        language = "hi",
        label = "Hindi",
        archiveName = "vits-piper-hi_IN-pratham-medium.tar.bz2",
        rootDir = "vits-piper-hi_IN-pratham-medium",
        modelFile = "hi_IN-pratham-medium.onnx",
        tokensFile = "tokens.txt",
        configFile = "hi_IN-pratham-medium.onnx.json",
        phonemizerVoice = "hi",
        url = "$RELEASE/vits-piper-hi_IN-pratham-medium.tar.bz2",
        sha256 = "2084d321e1d2752f2b64ed3012ba27751df01a80da46f52920098cdcb7e35648",
        bytes = 67_238_438L,
    )

    val all: List<PiperModelSpec> = listOf(english, hindi)

    /** Map a BCP-47 locale or voice-mode language to a Piper model, if supported. */
    fun forLanguage(lang: String): PiperModelSpec? =
        when (lang.trim().lowercase().replace('_', '-').substringBefore('-')) {
            "en" -> english
            "hi" -> hindi
            else -> null
        }

    /**
     * Piper's shipped models here are male. Male English/Hindi use Piper; female and
     * other locales keep Android's TTS voice (so existing female commands still work).
     */
    fun usesPiper(lang: String, male: Boolean): Boolean = male && forLanguage(lang) != null

    fun modelDir(filesDir: File, spec: PiperModelSpec): File = File(File(filesDir, "piper"), spec.language)

    fun isInstalled(filesDir: File, spec: PiperModelSpec): Boolean {
        val dir = modelDir(filesDir, spec)
        fun present(name: String) = File(dir, name).let { it.isFile && it.length() > 0L }
        return present(spec.modelFile) && present(spec.tokensFile) && present(spec.configFile)
    }

    /** Name shown to users in the status payload, e.g. en_US-hfc_male-medium. */
    fun voiceName(spec: PiperModelSpec): String = spec.modelFile.removeSuffix(".onnx")
}
