package com.ultron.phone

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale

/**
 * Speaks the pill's answer with the phone's offline Piper voice when that
 * voice is installed, otherwise with Android's built-in TextToSpeech.
 */
class PillSpeaker(context: Context) {
    private val appContext = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val piperEngine by lazy { PiperEngine(appContext) }
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var pending: String? = null
    private var pendingLang: String = "en"
    private var generation = 0

    fun speak(text: String, lang: String = languageFor(text)) {
        val clean = text.trim()
        if (clean.isEmpty()) return
        val token = ++generation
        val spec = PiperModels.forLanguage(lang)
        val filesDir = appContext.filesDir
        if (spec != null && PiperModels.isInstalled(filesDir, spec)) {
            Thread({
                if (token != generation) return@Thread
                try {
                    piperEngine.speak(clean, spec, PiperModels.modelDir(filesDir, spec), 1f)
                } catch (_: Throwable) {
                    if (token == generation) speakWithTts(clean, lang)
                }
            }, "ultron-pill-voice").start()
            return
        }
        speakWithTts(clean, lang)
    }

    fun stop() {
        generation++
        runCatching { piperEngine.stop() }
        main.post { runCatching { tts?.stop() } }
    }

    fun release() {
        stop()
        main.post {
            runCatching { tts?.shutdown() }
            tts = null
            ttsReady = false
            pending = null
        }
        runCatching { piperEngine.release() }
    }

    private fun speakWithTts(text: String, lang: String) {
        main.post {
            if (!ttsReady) {
                pending = text
                pendingLang = lang
                if (tts == null) initTts()
                return@post
            }
            sayNow(text, lang)
        }
    }

    private fun initTts() {
        tts = TextToSpeech(appContext) { status ->
            main.post {
                ttsReady = status == TextToSpeech.SUCCESS
                if (!ttsReady) {
                    runCatching { tts?.shutdown() }
                    tts = null
                    pending = null
                    return@post
                }
                tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(id: String) {}
                    override fun onDone(id: String) {}
                    @Deprecated("Deprecated in Java")
                    override fun onError(id: String) {}
                    override fun onError(id: String, errorCode: Int) {}
                })
                val queued = pending
                pending = null
                if (queued != null) sayNow(queued, pendingLang)
            }
        }
    }

    private fun sayNow(text: String, lang: String) {
        val engine = tts ?: return
        val want = Locale.forLanguageTag(if (lang == "hi") "hi-IN" else "en-US")
        val supported = engine.setLanguage(want) >= TextToSpeech.LANG_AVAILABLE
        if (!supported) engine.setLanguage(Locale.US)
        engine.speak(text, TextToSpeech.QUEUE_FLUSH, null, "pill-${System.nanoTime()}")
    }

    private fun languageFor(text: String): String =
        if (text.any { it.code in 0x0900..0x097F }) "hi" else "en"
}
