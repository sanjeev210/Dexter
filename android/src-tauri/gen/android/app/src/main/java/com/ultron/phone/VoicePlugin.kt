package com.ultron.phone

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import android.util.Base64
import android.webkit.WebView
import app.tauri.PermissionState
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import com.google.zxing.BinaryBitmap
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.io.File
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

@InvokeArg
class ListenArgs {
    var lang: String = "en-US"
}

@InvokeArg
class SpeakArgs {
    var text: String = ""
    var lang: String = "en-US"
    var male: Boolean = true
    var rate: Float = 1f
}

@InvokeArg
class QrArgs {
    var gray: String = "" // base64, one brightness byte per pixel
    var width: Int = 0
}

@InvokeArg
class PiperLanguageArgs {
    var lang: String = "en"
}

/**
 * The phone's own ears and voice for the Dexter HUD (Android's WebView has no
 * Web Speech API). listen: one sentence via SpeechRecognizer. speak: male
 * English/Hindi uses offline Piper (downloaded on first use, with Android
 * TextToSpeech as fallback), while female and other locales use Android
 * TextToSpeech directly; each sentence resolves when it finishes. stop: cut
 * both off. qr: the text of a QR code in one camera picture (Android's web
 * BarcodeDetector needs a Google module many phones lack, and then silently
 * finds nothing). Nothing here talks to the network itself except the one-time
 * Piper voice model download; Android's recognizer may.
 */
@TauriPlugin(
    permissions = [Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone")]
)
class VoicePlugin(private val activity: Activity) : Plugin(activity) {
    private companion object {
        const val LISTEN_TIMEOUT_MS = 20_000L // a recognizer that never answers is cancelled
        const val TTS_READY_TIMEOUT_MS = 5_000L // waiting for TextToSpeech to initialise
        const val SPEAK_TIMEOUT_MS = 30_000L // TTS queue with no onStart/onDone progress
        const val HINDI_MISSING_MESSAGE =
            "Hindi voice data is not installed on this phone. Install Hindi in Android text-to-speech settings."
    }

    private enum class VoiceChoice { READY, MISSING_HINDI }

    private val main = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var pending: Invoke? = null // the listen call still waiting for a sentence
    private var watchdog: Runnable? = null // resolves a listen the recognizer never answers
    private var disconnects = 0 // error 11s in a row, without a sentence in between
    private var tts: TextToSpeech? = null
    @Volatile private var ttsReady = false
    @Volatile private var ttsFailed = false
    private val pendingTts = ArrayDeque<Pair<String, SpeakArgs>>() // speaks waiting for TextToSpeech to initialise
    private var readyWatchdog: Runnable? = null
    private val progressLock = Any()
    private var progressWatchdog: Runnable? = null // resolves speaks when the TTS queue stalls
    @Volatile private var configuredKey: String? = null
    @Volatile private var configuredRate: Float? = null
    private val chosen = ConcurrentHashMap<String, Voice>() // looked up once: a phone has hundreds of voices
    private val broken = ConcurrentHashMap.newKeySet<String>() // voices that failed since the app opened
    private val sentences = ConcurrentHashMap<String, Pair<SpeakArgs, Voice?>>() // what is being said, in which chosen voice
    @Volatile private var using: Voice? = null
    @Volatile private var onlineAgain = 0L // no internet: leave the online voices alone until then
    private val speaking = ConcurrentHashMap<String, Invoke>()
    // Offline Piper voice: downloads, model storage and a serial speaker so sentence order matches TTS.
    private val piperStore by lazy { PiperVoiceStore(activity) }
    private val piperEngine by lazy { PiperEngine(activity) }
    private val piperQueue = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "dexter-piper").apply { isDaemon = true }
    }

    override fun load(webView: WebView) {
        val engine = TextToSpeech(activity) { status -> main.post { onTtsInit(status) } }
        tts = engine
    }

    private fun onTtsInit(status: Int) {
        if (status != TextToSpeech.SUCCESS) {
            ttsFailed = true
            ttsReady = false
            failPendingSpeaks("Text-to-speech is not ready")
            return
        }
        tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String) = touchTtsProgress()
            override fun onDone(id: String) = finish(id)
            @Deprecated("Deprecated in Java")
            override fun onError(id: String) = failed(id)
            override fun onStop(id: String, interrupted: Boolean) = finish(id)
        })
        ttsReady = true
        flushPendingSpeaks()
    }

    private fun queuePendingSpeak(id: String, args: SpeakArgs): Boolean {
        synchronized(pendingTts) {
            if (ttsReady) return false
            pendingTts.addLast(id to args)
            if (readyWatchdog == null) {
                val task = Runnable { failPendingSpeaks("Text-to-speech is not ready") }
                readyWatchdog = task
                main.postDelayed(task, TTS_READY_TIMEOUT_MS)
            }
            return true
        }
    }

    private fun clearReadyWatchdog() {
        synchronized(pendingTts) {
            readyWatchdog?.let { main.removeCallbacks(it) }
            readyWatchdog = null
        }
    }

    private fun flushPendingSpeaks() {
        clearReadyWatchdog()
        val pending = synchronized(pendingTts) {
            val copy = pendingTts.toList()
            pendingTts.clear()
            copy
        }
        for ((id, args) in pending) {
            if (speaking.containsKey(id)) say(id, args)
        }
    }

    private fun failPendingSpeaks(message: String) {
        clearReadyWatchdog()
        val pending = synchronized(pendingTts) {
            val copy = pendingTts.toList()
            pendingTts.clear()
            copy
        }
        for ((id, _) in pending) {
            sentences.remove(id)
            speaking.remove(id)?.reject(message)
        }
    }

    /** Any enqueue/start/end resets the stall timer: queued sentences never time out while earlier ones speak. */
    private fun touchTtsProgress() {
        synchronized(progressLock) {
            progressWatchdog?.let { main.removeCallbacks(it) }
            if (speaking.isEmpty()) {
                progressWatchdog = null
                return
            }
            val task = Runnable {
                synchronized(progressLock) { progressWatchdog = null }
                val active = synchronized(speaking) {
                    val copy = speaking.values.toList()
                    speaking.clear()
                    copy
                }
                if (active.isEmpty()) return@Runnable
                sentences.clear()
                tts?.stop()
                active.forEach { it.resolve() }
            }
            progressWatchdog = task
            main.postDelayed(task, SPEAK_TIMEOUT_MS)
        }
    }

    private fun clearTtsProgress() {
        synchronized(progressLock) {
            progressWatchdog?.let { main.removeCallbacks(it) }
            progressWatchdog = null
        }
    }

    @Command
    fun listen(invoke: Invoke) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", invoke, "micAnswered")
            return
        }
        startListening(invoke)
    }

    @PermissionCallback
    private fun micAnswered(invoke: Invoke) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) startListening(invoke)
        else invoke.reject("Microphone permission denied")
    }

    private fun startListening(invoke: Invoke) {
        val args = invoke.parseArgs(ListenArgs::class.java)
        activity.runOnUiThread {
            if (!SpeechRecognizer.isRecognitionAvailable(activity)) {
                invoke.reject("This phone has no speech recognizer")
                return@runOnUiThread
            }
            if (pending != null) {
                recognizer?.cancel()
                answer(pending, "") // a newer listen replaces it
            }
            pending = invoke
            begin(invoke, args.lang)
        }
    }

    /** Resolve a waiting listen once with what was heard ("" means listen again). */
    private fun answer(invoke: Invoke?, text: String) {
        if (invoke == null || pending !== invoke) return
        pending = null
        clearWatchdog()
        disconnects = 0
        val out = JSObject()
        out.put("text", text)
        invoke.resolve(out)
    }

    private fun fail(invoke: Invoke, error: Int) {
        if (pending !== invoke) return
        pending = null
        clearWatchdog()
        invoke.reject(if (error == SpeechRecognizer.ERROR_SERVER_DISCONNECTED) "Your phone's speech service isn't answering. Tap the core to try again." else "Speech recognizer error $error")
    }

    private fun armWatchdog(invoke: Invoke) {
        clearWatchdog()
        val task = Runnable {
            if (pending === invoke) {
                recognizer?.cancel()
                answer(invoke, "")
            }
        }
        watchdog = task
        main.postDelayed(task, LISTEN_TIMEOUT_MS)
    }

    private fun clearWatchdog() {
        watchdog?.let { main.removeCallbacks(it) }
        watchdog = null
    }

    // One recognizer, reused. Destroying and re-binding it for every sentence makes some
    // phones' recognition service drop the connection: error 11, ERROR_SERVER_DISCONNECTED.
    private fun begin(invoke: Invoke, lang: String) {
        if (pending !== invoke) return // stopped or replaced while waiting to retry
        val r = recognizer ?: SpeechRecognizer.createSpeechRecognizer(activity).also { recognizer = it }
        var lastPartial = ""
        r.setRecognitionListener(object : RecognitionListener {
            override fun onResults(results: Bundle) {
                if (pending !== invoke || recognizer !== r) return
                answer(invoke, results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: "")
            }
            override fun onError(error: Int) {
                // A dropped recognizer may send more errors after its first: those are not about the new one.
                if (pending !== invoke || recognizer !== r) return
                when (error) {
                    // silence, nothing matched, or cut off by stop: just listen again
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT,
                    SpeechRecognizer.ERROR_CLIENT, SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> answer(invoke, "")
                    // The recognition service went away (seen on an Honor and a Pixel 11, also while
                    // nobody speaks): start over with a fresh one, a few times, slower each time: a new
                    // connection made while the old one still closes is dropped with it.
                    SpeechRecognizer.ERROR_SERVER_DISCONNECTED -> {
                        recognizer?.destroy()
                        recognizer = null
                        if (++disconnects <= 3) {
                            main.postDelayed({ begin(invoke, lang) }, 1_000L * disconnects)
                        } else {
                            disconnects = 0
                            fail(invoke, error)
                        }
                    }
                    else -> fail(invoke, error)
                }
            }
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onPartialResults(partialResults: Bundle?) {
                if (pending !== invoke || recognizer !== r) return
                val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?.firstOrNull()?.trim().orEmpty()
                if (text.isEmpty() || text == lastPartial) return
                lastPartial = text
                val out = JSObject()
                out.put("text", text)
                trigger("partial", out)
            }
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        r.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            // Android 13 and newer: words of ours it otherwise hears wrong ("orb mode" became "OB mode")
            putStringArrayListExtra("android.speech.extra.BIASING_STRINGS", arrayListOf("Dexter", "orb mode", "humanoid mode", "Pilot"))
        })
        if (pending === invoke) armWatchdog(invoke)
    }

    private fun allVoices(t: TextToSpeech): List<Voice> =
        runCatching { t.voices.orEmpty().filterNotNull() }.getOrDefault(emptyList())

    private fun voiceInfo(v: Voice) = VoiceInfo(
        v.name, iso(v.locale), land(v.locale), v.quality, v.isNetworkConnectionRequired,
        TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in v.features.orEmpty()
    )

    private fun hasUsableLanguage(t: TextToSpeech, locale: Locale): Boolean {
        val voices = allVoices(t)
        // Engines that don't list voices still work; trust setLanguage in that case.
        if (voices.isEmpty()) return true
        return VoiceRules.hasUsableLanguage(voices.map(::voiceInfo), iso(locale))
    }

    /**
     * Select a voice with a known speaker for the requested language and gender.
     * Android does not expose a voice's gender, so if no known male/female voice exists
     * we keep the language's default voice at normal pitch instead of guessing by pitch.
     */
    private fun choose(t: TextToSpeech, want: Locale, male: Boolean): VoiceChoice {
        val supported = t.setLanguage(want) >= TextToSpeech.LANG_AVAILABLE
        if (want.language.equals("hi", ignoreCase = true) && (!supported || !hasUsableLanguage(t, want))) {
            return VoiceChoice.MISSING_HINDI
        }
        // Without that language Android silently keeps the last one: English read by a Hindi voice.
        val locale = if (supported) want else Locale.US.also { t.language = it }
        val key = "$locale $male"
        val voice = chosen[key] ?: find(t, locale, male)?.also { if (!it.isNetworkConnectionRequired) chosen[key] = it }
        val selected = voice?.takeIf { t.setVoice(it) == TextToSpeech.SUCCESS }
        if (selected == null) t.setLanguage(locale) // reset any voice left by a failed setVoice to the locale default
        using = selected
        t.setPitch(1f)
        return VoiceChoice.READY
    }

    private fun find(t: TextToSpeech, locale: Locale, male: Boolean): Voice? {
        val all = allVoices(t)
            .filter { it.name !in broken && (!it.isNetworkConnectionRequired || System.currentTimeMillis() > onlineAgain) }
        val best = VoiceRules.pick(all.map(::voiceInfo), iso(locale), land(locale), male)
        return all.firstOrNull { it.name == best?.name }
    }

    /** One sentence. A voice that turns out not to work is left out from then on, and the sentence said again. */
    private fun say(id: String, args: SpeakArgs) {
        val t = tts ?: return finish(id)
        synchronized(speaking) {
            // Sentences are queued with QUEUE_ADD while the previous one is still speaking:
            // only reconfigure the engine when the voice or rate actually changes.
            val key = "${args.lang} ${args.male}"
            if (configuredKey != key) {
                when (choose(t, Locale.forLanguageTag(args.lang), args.male)) {
                    VoiceChoice.MISSING_HINDI -> {
                        // setLanguage(hi) already ran: force the next English request to reconfigure.
                        configuredKey = null
                        using = null
                        sentences.remove(id)
                        speaking.remove(id)?.reject(HINDI_MISSING_MESSAGE)
                        return
                    }
                    VoiceChoice.READY -> configuredKey = key
                }
            }
            val rate = args.rate.coerceIn(0.5f, 2f)
            if (configuredRate != rate) {
                t.setSpeechRate(rate)
                configuredRate = rate
            }
            sentences[id] = args to using
            if (t.speak(args.text, TextToSpeech.QUEUE_ADD, null, id) != TextToSpeech.SUCCESS) failed(id)
            else touchTtsProgress()
        }
    }

    private fun failed(id: String) {
        val (args, voice) = sentences.remove(id) ?: return finish(id)
        if (voice == null || !speaking.containsKey(id)) return finish(id) // the usual voice failed too, or you stopped it
        if (voice.isNetworkConnectionRequired) onlineAgain = System.currentTimeMillis() + 60_000
        else {
            broken.add(voice.name)
            chosen.values.removeAll { it.name == voice.name }
        }
        configuredKey = null // pick the next voice on retry
        configuredRate = null
        say(id, args)
    }

    private fun finish(id: String) {
        sentences.remove(id)
        speaking.remove(id)?.resolve()
        touchTtsProgress()
    }

    private fun iso(l: Locale) = runCatching { l.isO3Language }.getOrDefault(l.language)
    private fun land(l: Locale) = runCatching { l.isO3Country }.getOrDefault(l.country)

    private fun isSpeaking(id: String): Boolean = speaking.containsKey(id)

    private fun emitPiperProgress(progress: PiperProgressEvent) {
        val out = JSObject()
        out.put("language", progress.language)
        out.put("phase", progress.phase)
        out.put("received", progress.received)
        out.put("total", progress.total)
        out.put("percent", progress.percent)
        if (progress.message.isNotEmpty()) out.put("message", progress.message)
        main.post { trigger("piperProgress", out) }
    }

    private fun enqueuePiper(id: String, args: SpeakArgs, spec: PiperModelSpec) {
        piperQueue.execute {
            if (!isSpeaking(id)) return@execute
            val dir = try {
                piperStore.ensureModel(spec, isActive = { isSpeaking(id) }) { progress ->
                    emitPiperProgress(progress)
                }
            } catch (t: Throwable) {
                if (!isSpeaking(id)) return@execute
                val reason = t.message ?: "download failed"
                emitPiperProgress(PiperProgressEvent(spec.language, "error", message = reason))
                fallbackToTts(id, args, reason)
                return@execute
            }
            if (!isSpeaking(id)) return@execute
            try {
                piperEngine.speak(args.text, spec, dir, args.rate)
            } catch (t: Throwable) {
                if (!isSpeaking(id)) return@execute
                val reason = t.message ?: "synthesis failed"
                emitPiperProgress(PiperProgressEvent(spec.language, "error", message = reason))
                fallbackToTts(id, args, reason)
                return@execute
            }
            finishPiper(id)
        }
    }

    private fun fallbackToTts(id: String, args: SpeakArgs, reason: String) {
        main.post {
            if (!isSpeaking(id)) return@post
            if (ttsFailed) {
                speaking.remove(id)?.reject("Offline voice failed: $reason")
                return@post
            }
            if (!ttsReady && queuePendingSpeak(id, args)) return@post
            say(id, args)
        }
    }

    private fun finishPiper(id: String) {
        val invoke = speaking.remove(id) ?: return
        main.post { invoke.resolve() }
    }

    private fun dirBytes(dir: File): Long {
        if (!dir.exists()) return 0L
        var total = 0L
        dir.walkTopDown().forEach { if (it.isFile) total += it.length() }
        return total
    }

    @Command
    fun speak(invoke: Invoke) {
        val args = invoke.parseArgs(SpeakArgs::class.java)
        val spec = if (PiperModels.usesPiper(args.lang, args.male)) PiperModels.forLanguage(args.lang) else null
        if (spec != null) {
            val id = UUID.randomUUID().toString()
            speaking[id] = invoke
            enqueuePiper(id, args, spec)
            return
        }
        if (ttsFailed) {
            invoke.reject("Text-to-speech is not ready")
            return
        }
        val id = UUID.randomUUID().toString()
        speaking[id] = invoke
        if (!ttsReady && queuePendingSpeak(id, args)) return
        say(id, args)
    }

    @Command
    fun piperStatus(invoke: Invoke) {
        val out = JSObject()
        for (spec in PiperModels.all) {
            val installed = piperStore.isInstalled(spec)
            val state = JSObject()
            state.put("installed", installed)
            state.put("bytes", if (installed) dirBytes(piperStore.modelDir(spec)) else 0L)
            state.put("voice", PiperModels.voiceName(spec))
            state.put("url", spec.url)
            out.put(spec.language, state)
        }
        invoke.resolve(out)
    }

    @Command
    fun downloadPiper(invoke: Invoke) {
        val args = invoke.parseArgs(PiperLanguageArgs::class.java)
        val spec = PiperModels.forLanguage(args.lang)
        if (spec == null) {
            invoke.reject("Unsupported offline voice")
            return
        }
        piperQueue.execute {
            try {
                piperStore.ensureModel(spec) { progress -> emitPiperProgress(progress) }
                main.post { invoke.resolve() }
            } catch (t: Throwable) {
                val reason = t.message ?: "download failed"
                emitPiperProgress(PiperProgressEvent(spec.language, "error", message = reason))
                main.post { invoke.reject(reason) }
            }
        }
    }

    @Command
    fun stop(invoke: Invoke) {
        activity.runOnUiThread {
            clearWatchdog()
            recognizer?.cancel()
            answer(pending, "") // the page stops waiting too
        }
        clearReadyWatchdog()
        synchronized(pendingTts) {
            for ((id, _) in pendingTts) speaking.remove(id)?.resolve()
            pendingTts.clear()
        }
        clearTtsProgress()
        val active = synchronized(speaking) {
            val copy = speaking.values.toList()
            speaking.clear()
            copy
        }
        sentences.clear()
        piperEngine.stop() // abort Piper download/synthesis/playback; queued jobs see speaking empty
        tts?.stop()
        active.forEach { it.resolve() }
        invoke.resolve()
    }

    @Command
    fun qr(invoke: Invoke) {
        val args = invoke.parseArgs(QrArgs::class.java)
        val gray = Base64.decode(args.gray, Base64.DEFAULT)
        val w = args.width
        if (w <= 0 || gray.size < w || gray.size > 4_000_000) return invoke.reject("Bad picture")
        val h = gray.size / w
        val out = JSObject()
        val picture = PlanarYUVLuminanceSource(gray, w, h, 0, 0, w, h, false)
        out.put("text", try {
            QRCodeReader().decode(BinaryBitmap(HybridBinarizer(picture))).text
        } catch (_: ReaderException) {
            "" // no code in this picture
        })
        invoke.resolve(out)
    }

    override fun onDestroy() {
        clearWatchdog()
        clearReadyWatchdog()
        clearTtsProgress()
        synchronized(pendingTts) {
            for ((id, _) in pendingTts) speaking.remove(id)?.resolve()
            pendingTts.clear()
        }
        val active = synchronized(speaking) {
            val copy = speaking.values.toList()
            speaking.clear()
            copy
        }
        sentences.clear()
        piperEngine.stop()
        piperQueue.shutdownNow()
        active.forEach { it.resolve() }
        recognizer?.destroy()
        tts?.shutdown()
        piperEngine.release()
        super.onDestroy()
    }
}
