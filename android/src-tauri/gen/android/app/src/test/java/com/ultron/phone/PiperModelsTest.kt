package com.ultron.phone

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PiperModelsTest {
    @Test fun pinsTheEnglishAndHindiModels() {
        assertEquals("en_US-hfc_male-medium", PiperModels.english.modelFile.removeSuffix(".onnx"))
        assertEquals("hi_IN-pratham-medium", PiperModels.hindi.modelFile.removeSuffix(".onnx"))
        assertEquals("en-us", PiperModels.english.phonemizerVoice)
        assertEquals("hi", PiperModels.hindi.phonemizerVoice)
        assertEquals(64, PiperModels.english.sha256.length)
        assertEquals(64, PiperModels.hindi.sha256.length)
        assertTrue(PiperModels.english.url.endsWith("vits-piper-en_US-hfc_male-medium.tar.bz2"))
        assertTrue(PiperModels.hindi.url.endsWith("vits-piper-hi_IN-pratham-medium.tar.bz2"))
    }

    @Test fun mapsLocalesAndUsesPiperOnlyForMaleEnglishOrHindi() {
        assertEquals(PiperModels.english, PiperModels.forLanguage("en-IN"))
        assertEquals(PiperModels.english, PiperModels.forLanguage("en_US"))
        assertEquals(PiperModels.hindi, PiperModels.forLanguage("hi-IN"))
        assertNull(PiperModels.forLanguage("pt-BR"))
        assertNull(PiperModels.forLanguage(""))

        assertTrue(PiperModels.usesPiper("en-US", true))
        assertTrue(PiperModels.usesPiper("hi-IN", true))
        assertFalse(PiperModels.usesPiper("en-US", false))
        assertFalse(PiperModels.usesPiper("hi-IN", false))
        assertFalse(PiperModels.usesPiper("pt-BR", true))
    }

    @Test fun checksAllRequiredFilesForAnInstalledVoice() {
        val dir = Files.createTempDirectory("piper-models-test").toFile()
        try {
            val filesDir = File(dir, "files")
            val spec = PiperModels.english
            val modelDir = PiperModels.modelDir(filesDir, spec)
            assertFalse(PiperModels.isInstalled(filesDir, spec))

            modelDir.mkdirs()
            File(modelDir, spec.modelFile).writeText("model")
            File(modelDir, spec.tokensFile).writeText("tokens")
            assertFalse(PiperModels.isInstalled(filesDir, spec))

            File(modelDir, spec.configFile).writeText("")
            assertFalse(PiperModels.isInstalled(filesDir, spec))

            File(modelDir, spec.configFile).writeText("{}")
            assertTrue(PiperModels.isInstalled(filesDir, spec))
            assertEquals("en_US-hfc_male-medium", PiperModels.voiceName(spec))
        } finally {
            dir.deleteRecursively()
        }
    }
}
