package com.ultron.phone

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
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
import org.json.JSONArray
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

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
    var voice: String = ""
    var engine: String = ""
}

@InvokeArg
class VoiceListArgs {
    var lang: String = ""
}

@InvokeArg
class SetVoiceArgs {
    var engine: String = ""
    var voice: String = ""
    var lang: String = "en-US"
    var male: Boolean = true
}

@InvokeArg
class QrArgs {
    var gray: String = "" // base64, one brightness byte per pixel
    var width: Int = 0
}

/**
 * The phone's own ears and voice for the Dexter HUD (Android's WebView has no
 * Web Speech API). listen: one sentence via SpeechRecognizer. speak: Android
 * TextToSpeech, resolved when the sentence finishes. stop: cut both off.
 * qr: the text of a QR code in one camera picture (Android's web BarcodeDetector
 * needs a Google module many phones lack, and then silently finds nothing).
 * TTS engine and voice choices are persisted in SharedPreferences, restored on
 * launch, and fall back safely when an engine or voice is missing.
 * Nothing here talks to the network itself; Android's recognizer and network
 * voices may.
 */
@TauriPlugin(
    permissions = [Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone")]
)
class VoicePlugin(private val activity: Activity) : Plugin(activity) {
    private companion object {
        const val LISTEN_TIMEOUT_MS = 20_000L // a recognizer that never answers is cancelled
        const val TTS_READY_TIMEOUT_MS = 5_000L // waiting for TextToSpeech to initialise
        const val SPEAK_TIMEOUT_MS = 30_000L // TTS queue with no onStart/onDone progress
        const val PARTIAL_GRACE_MS = 900L // end of speech heard, waiting for the final transcript
        const val PREFS = "dexter_tts"
        const val PREF_ENGINE = "engine"
        const val PREF_VOICE = "voice"
        const val PREF_LANG = "lang"
        const val PREF_MALE = "male"
    }

    private val main = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var pending: Invoke? = null // the listen call still waiting for a sentence
    private var watchdog: Runnable? = null // resolves a listen the recognizer never answers
    private var disconnects = 0 // error 11s in a row, without a sentence in between

    private val prefs by lazy { activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE) }
    private var tts: TextToSpeech? = null
    @Volatile private var ttsReady = false
    @Volatile private var ttsFailed = false
    // The engine actually requested of TextToSpeech ('' = Android's default engine).
    private var loadedEngine: String = ""
    // The engine the user chose, kept even while we fall back to Android's default.
    private var requestedEngine: String = ""
    @Volatile private var engineFallback = false
    private var retriedDefaultEngine = false
    private var initGeneration = 0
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
    @Volatile private var usingFallback = false
    @Volatile private var onlineAgain = 0L // no internet: leave the online voices alone until then
    private val speaking = ConcurrentHashMap<String, Invoke>()
    private val voiceWaiters = mutableListOf<Pair<Invoke, SetVoiceArgs>>()
    private val voiceListWaiters = mutableListOf<Pair<Invoke, VoiceListArgs>>()

    private var audioManager: AudioManager? = null
    private var focusHeld = false
    private var focusRequest: AudioFocusRequest? = null
    private val audioAttributes: AudioAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()

    override fun load(webView: WebView) {
        audioManager = activity.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        requestedEngine = prefs.getString(PREF_ENGINE, "") ?: ""
        retriedDefaultEngine = false
        engineFallback = false
        createTts(requestedEngine, fallback = false)
    }

    /** Create (or recreate) the engine. Safe to call from any thread; releases happen on the UI thread. */
    private fun createTts(engineName: String, fallback: Boolean) {
        loadedEngine = engineName
        engineFallback = fallback
        ttsReady = false
        ttsFailed = false
        configuredKey = null
        configuredRate = null
        using = null
        usingFallback = false
        val generation = ++initGeneration
        activity.runOnUiThread {
            releaseTts()
            if (generation != initGeneration) return@runOnUiThread
            val listener = TextToSpeech.OnInitListener { status -> main.post { onTtsInit(generation, status) } }
            tts = try {
                if (engineName.isBlank()) TextToSpeech(activity, listener) else TextToSpeech(activity, listener, engineName)
            } catch (_: Exception) {
                null
            }
            if (tts == null) onTtsInit(generation, TextToSpeech.ERROR)
        }
    }

    private fun releaseTts() {
        val old = tts
        tts = null
        old?.let {
            runCatching { it.setOnUtteranceProgressListener(null) }
            runCatching { it.stop() }
            runCatching { it.shutdown() }
        }
    }

    private fun onTtsInit(generation: Int, status: Int) {
        if (generation != initGeneration) return
        if (status != TextToSpeech.SUCCESS) {
            // A saved engine that has been uninstalled or is broken must not leave the phone mute:
            // retry once with Android's default engine and remember that we fell back.
            if (loadedEngine.isNotEmpty() && !retriedDefaultEngine) {
                retriedDefaultEngine = true
                createTts("", fallback = true)
                return
            }
            ttsFailed = true
            ttsReady = false
            failPendingSpeaks("Text-to-speech is not ready")
            rejectVoiceWaiters("Text-to-speech is not ready")
            rejectVoiceListWaiters("Text-to-speech is not ready")
            return
        }
        val engine = tts ?: return
        runCatching { engine.setAudioAttributes(audioAttributes) }
        engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String) {
                touchTtsProgress()
                val out = JSObject()
                out.put("id", id)
                main.post { trigger("ttsStart", out) }
            }
            override fun onDone(id: String) = finish(id)
            @Deprecated("Deprecated in Java")
            override fun onError(id: String) = failed(id)
            override fun onError(id: String, errorCode: Int) = failed(id)
            override fun onStop(id: String, interrupted: Boolean) = finish(id)
            override fun onAudioAvailable(id: String, audio: ByteArray) {
                val out = JSObject()
                out.put("id", id)
                out.put("bytes", audio.size)
                main.post { trigger("ttsAudio", out) }
            }
            override fun onBeginSynthesis(id: String, sampleRateInHz: Int, audioFormat: Int, channelCount: Int) {}
        })
        ttsReady = true
        ttsFailed = false
        // Restore the saved voice before the first sentence arrives, so Settings and the
        // very first utterance agree and a missing saved voice falls back visibly.
        val savedVoice = prefs.getString(PREF_VOICE, "") ?: ""
        if (savedVoice.isNotEmpty()) {
            val savedLang = prefs.getString(PREF_LANG, "en-US")?.ifEmpty { "en-US" } ?: "en-US"
            val savedMale = prefs.getBoolean(PREF_MALE, true)
            runCatching { choose(engine, Locale.forLanguageTag(savedLang), savedMale, savedVoice) }
            configuredKey = null
        }
        applyVoiceListWaiters()
        applyVoiceWaiters()
        flushPendingSpeaks()
        main.post { syncAudioFocus() }
    }

    private fun armReadyWatchdog() {
        synchronized(pendingTts) {
            if (readyWatchdog != null) return
            val task = Runnable {
                synchronized(pendingTts) { readyWatchdog = null }
                failPendingSpeaks("Text-to-speech is not ready")
                rejectVoiceWaiters("Text-to-speech is not ready")
                rejectVoiceListWaiters("Text-to-speech is not ready")
            }
            readyWatchdog = task
            main.postDelayed(task, TTS_READY_TIMEOUT_MS)
        }
    }

    private fun clearReadyWatchdog() {
        synchronized(pendingTts) {
            readyWatchdog?.let { main.removeCallbacks(it) }
            readyWatchdog = null
        }
    }

    private fun queuePendingSpeak(id: String, args: SpeakArgs): Boolean {
        synchronized(pendingTts) {
            if (ttsReady) return false
            pendingTts.addLast(id to args)
        }
        armReadyWatchdog()
        return true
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
        main.post { syncAudioFocus() }
    }

    private fun queueVoiceWaiter(invoke: Invoke, args: SetVoiceArgs) {
        synchronized(voiceWaiters) { voiceWaiters.add(invoke to args) }
        armReadyWatchdog()
    }

    private fun applyVoiceWaiters() {
        val waiters = synchronized(voiceWaiters) {
            val copy = voiceWaiters.toList()
            voiceWaiters.clear()
            copy
        }
        for ((invoke, args) in waiters) {
            val t = tts
            if (!ttsReady || t == null) {
                runCatching { invoke.reject("Text-to-speech is not ready") }
                continue
            }
            runCatching { applySetVoice(t, args, invoke) }
                .onFailure { invoke.reject(it.message ?: "Text-to-speech is not ready") }
        }
    }

    private fun rejectVoiceWaiters(message: String) {
        val waiters = synchronized(voiceWaiters) {
            val copy = voiceWaiters.toList()
            voiceWaiters.clear()
            copy
        }
        waiters.forEach { runCatching { it.first.reject(message) } }
    }

    private fun rejectVoiceListWaiters(message: String) {
        val waiters = synchronized(voiceListWaiters) {
            val copy = voiceListWaiters.toList()
            voiceListWaiters.clear()
            copy
        }
        waiters.forEach { runCatching { it.first.reject(message) } }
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
                active.forEach { it.reject("Text-to-speech stopped responding.") }
                main.post { syncAudioFocus() }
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

    // ---------------------------------------------------------------- audio focus
    private fun syncAudioFocus() {
        val am = audioManager ?: return
        val need = speaking.isNotEmpty()
        if (need && !focusHeld) requestAudioFocus(am)
        else if (!need && focusHeld) abandonAudioFocus(am)
    }

    private fun requestAudioFocus(am: AudioManager) {
        val granted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                .setAudioAttributes(audioAttributes)
                .setAcceptsDelayedFocusGain(false)
                .setOnAudioFocusChangeListener { change -> onFocusChange(change) }
                .build()
            focusRequest = request
            am.requestAudioFocus(request) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        } else {
            @Suppress("DEPRECATION")
            val result = am.requestAudioFocus(
                { change -> onFocusChange(change) },
                AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN_TRANSIENT,
            )
            result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        }
        focusHeld = granted
    }

    private fun abandonAudioFocus(am: AudioManager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            focusRequest?.let { am.abandonAudioFocusRequest(it) }
            focusRequest = null
        } else {
            @Suppress("DEPRECATION")
            am.abandonAudioFocus(null)
        }
        focusHeld = false
    }

    private fun onFocusChange(change: Int) {
        if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            main.post {
                focusHeld = false
                stopSpeakingAndResolve()
            }
        }
    }

    // ------------------------------------------------------------------- listening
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
        var resultGrace: Runnable? = null
        fun clearGrace() {
            resultGrace?.let { main.removeCallbacks(it) }
            resultGrace = null
        }
        r.setRecognitionListener(object : RecognitionListener {
            override fun onResults(results: Bundle) {
                if (pending !== invoke || recognizer !== r) return
                clearGrace()
                val text = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?.firstOrNull()?.trim().orEmpty()
                answer(invoke, text.ifEmpty { lastPartial })
            }
            override fun onError(error: Int) {
                // A dropped recognizer may send more errors after its first: those are not about the new one.
                if (pending !== invoke || recognizer !== r) return
                clearGrace()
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
            override fun onEndOfSpeech() {
                if (pending !== invoke || recognizer !== r) return
                val out = JSObject()
                main.post { trigger("speechEnd", out) }
                // Some recognizers send partials and then stall before onResults, or never send
                // a final result at all once the user stops talking. Wait a short grace period,
                // then use the last partial only if it is non-empty and this listen is still active.
                if (lastPartial.isNotEmpty() && resultGrace == null) {
                    val task = Runnable {
                        resultGrace = null
                        if (pending === invoke && recognizer === r) {
                            answer(invoke, lastPartial)
                            recognizer?.cancel()
                        }
                    }
                    resultGrace = task
                    main.postDelayed(task, PARTIAL_GRACE_MS)
                }
            }
            override fun onPartialResults(partialResults: Bundle?) {
                if (pending !== invoke || recognizer !== r) return
                val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?.firstOrNull()?.trim().orEmpty()
                if (text.isEmpty() || text == lastPartial) return
                lastPartial = text
                val out = JSObject()
                out.put("text", text)
                main.post { trigger("partial", out) }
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

    // ----------------------------------------------------------------------- TTS
    private fun currentEngine(): String {
        if (loadedEngine.isNotEmpty()) return loadedEngine
        return runCatching { tts?.defaultEngine }.getOrNull().orEmpty()
    }

    /** The voice you chose in Settings, else the best voice of that language. Falls back safely. */
    private fun choose(t: TextToSpeech, want: Locale, male: Boolean, preferredName: String = "") {
        // Without that language Android silently keeps the last one: English read by a Hindi voice.
        val locale = if (t.setLanguage(want) >= TextToSpeech.LANG_AVAILABLE) want else Locale.US.also { t.language = it }
        val key = "${locale.toLanguageTag()} $male $preferredName"
        // Cache only automatic choices; an explicit voice is still verified live below.
        if (preferredName.isEmpty()) {
            chosen[key]?.let { cached ->
                val live = runCatching { t.voices }.getOrNull()?.firstOrNull { it.name == cached.name }
                if (live != null && t.setVoice(live) == TextToSpeech.SUCCESS) {
                    using = live
                    usingFallback = false
                    t.setPitch(1f)
                    return
                }
            }
        }
        val all = runCatching { t.voices.orEmpty().filterNotNull() }.getOrDefault(emptyList())
            .filter { it.name !in broken && (!it.isNetworkConnectionRequired || System.currentTimeMillis() > onlineAgain) }
        val infos = all.map {
            VoiceInfo(
                it.name,
                iso(it.locale),
                land(it.locale),
                it.quality,
                it.isNetworkConnectionRequired,
                TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features.orEmpty(),
            )
        }
        val explicit = if (preferredName.isNotEmpty()) {
            VoiceRules.explicit(infos, preferredName, iso(locale), land(locale), broken)
        } else null
        val best = explicit ?: VoiceRules.pick(infos, iso(locale), land(locale), male)
        val candidate = all.firstOrNull { it.name == best?.name }
        val applied = candidate?.takeIf { t.setVoice(it) == TextToSpeech.SUCCESS }
        using = applied
        usingFallback = preferredName.isNotEmpty() && applied?.name != preferredName
        if (applied != null && preferredName.isEmpty() && !applied.isNetworkConnectionRequired) chosen[key] = applied
        val sex = if (applied != null) male else runCatching { t.voice?.name }.getOrNull()?.let { VoiceRules.isMale(it) }
        t.setPitch(if (sex == male) 1f else if (male) 0.75f else 1.2f)
    }

    /** One sentence. A voice that turns out not to work is left out from then on, and the sentence said again. */
    private fun say(id: String, args: SpeakArgs) {
        val t = tts ?: return finish(id)
        synchronized(speaking) {
            val preferred = args.voice.trim().ifEmpty { prefs.getString(PREF_VOICE, "") ?: "" }
            // Sentences are queued with QUEUE_ADD while the previous one is still speaking:
            // only reconfigure the engine when the voice, language or engine actually changes.
            val key = "${args.lang} ${args.male} $preferred ${loadedEngine}"
            if (configuredKey != key) {
                choose(t, Locale.forLanguageTag(args.lang), args.male, preferred)
                configuredKey = key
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
        main.post { syncAudioFocus() }
    }

    private fun failed(id: String) {
        val (args, voice) = sentences.remove(id) ?: return finish(id)
        if (!speaking.containsKey(id)) return finish(id) // you stopped it
        if (voice == null) {
            // No usable voice is left: report the failure instead of pretending the sentence played.
            speaking.remove(id)?.reject("Text-to-speech failed on this phone.")
            touchTtsProgress()
            main.post { syncAudioFocus() }
            return
        }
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
        main.post { syncAudioFocus() }
    }

    private fun stopSpeakingAndResolve() {
        clearTtsProgress()
        val active = synchronized(speaking) {
            val copy = speaking.values.toList()
            speaking.clear()
            copy
        }
        sentences.clear()
        tts?.stop()
        active.forEach { it.resolve() }
        main.post { syncAudioFocus() }
    }

    private fun iso(l: Locale) = runCatching { l.isO3Language }.getOrDefault(l.language)
    private fun land(l: Locale) = runCatching { l.isO3Country }.getOrDefault(l.country)

    @Command
    fun speak(invoke: Invoke) {
        val args = invoke.parseArgs(SpeakArgs::class.java)
        val askedEngine = args.engine.trim()
        val askedVoice = args.voice.trim()
        if (askedEngine.isNotEmpty() && askedEngine != requestedEngine) {
            requestedEngine = askedEngine
            prefs.edit().putString(PREF_ENGINE, askedEngine).apply()
        }
        if (askedVoice.isNotEmpty()) {
            prefs.edit()
                .putString(PREF_VOICE, askedVoice)
                .putString(PREF_LANG, args.lang.trim().ifEmpty { "en-US" })
                .putBoolean(PREF_MALE, args.male)
                .apply()
        }
        // Switch to a newly asked engine, or re-attempt a failed initialisation once.
        if (askedEngine.isNotEmpty() && askedEngine != loadedEngine && !(engineFallback && askedEngine == requestedEngine)) {
            retriedDefaultEngine = false
            engineFallback = false
            resolveActiveSpeaks()
            createTts(askedEngine, fallback = false)
        } else if (ttsFailed) {
            retriedDefaultEngine = false
            createTts(loadedEngine, fallback = false)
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

    /** Resolve active speaks and keep anything still queued for TextToSpeech initialisation. */
    private fun resolveActiveSpeaks(keepPending: Boolean = true) {
        val pendingIds = if (keepPending) synchronized(pendingTts) { pendingTts.map { it.first }.toSet() } else emptySet()
        val ids = synchronized(speaking) { speaking.keys.filter { it !in pendingIds } }
        ids.forEach { id ->
            sentences.remove(id)
            speaking.remove(id)?.resolve()
        }
        clearTtsProgress()
    }

    @Command
    fun listEngines(invoke: Invoke) {
        val out = JSObject()
        val arr = JSONArray()
        val t = tts
        val defaultEngine = runCatching { t?.defaultEngine }.getOrNull().orEmpty()
        val seen = mutableSetOf<String>()
        val engines = runCatching { t?.engines.orEmpty() }.getOrDefault(emptyList())
        for (e in engines) {
            if (!seen.add(e.name)) continue
            val o = JSObject()
            o.put("id", e.name)
            o.put("label", e.label.ifBlank { e.name })
            o.put("default", e.name == defaultEngine)
            arr.put(o)
        }
        if (defaultEngine.isNotEmpty() && seen.add(defaultEngine)) {
            val o = JSObject()
            o.put("id", defaultEngine)
            o.put("label", defaultEngine)
            o.put("default", true)
            arr.put(o)
        }
        out.put("engines", arr)
        out.put("defaultEngine", defaultEngine)
        out.put("engine", currentEngine())
        out.put("preferredEngine", requestedEngine)
        out.put("engineFallback", engineFallback)
        out.put("ready", ttsReady)
        invoke.resolve(out)
    }

    @Command
    fun listVoices(invoke: Invoke) {
        val args = invoke.parseArgs(VoiceListArgs::class.java)
        if (!ttsReady && !ttsFailed) {
            synchronized(voiceListWaiters) { voiceListWaiters.add(invoke to args) }
            armReadyWatchdog()
            return
        }
        resolveVoiceList(invoke, args)
    }

    private fun applyVoiceListWaiters() {
        val waiters = synchronized(voiceListWaiters) {
            val copy = voiceListWaiters.toList()
            voiceListWaiters.clear()
            copy
        }
        for ((invoke, args) in waiters) resolveVoiceList(invoke, args)
    }

    private fun resolveVoiceList(invoke: Invoke, args: VoiceListArgs) {
        val out = JSObject()
        out.put("ready", ttsReady)
        out.put("engine", currentEngine())
        out.put("preferredEngine", requestedEngine)
        out.put("engineFallback", engineFallback)
        out.put("preferredVoice", prefs.getString(PREF_VOICE, "") ?: "")
        out.put("selected", using?.name ?: "")
        out.put("fallback", usingFallback)
        val arr = JSONArray()
        val t = tts
        if (ttsReady && t != null) {
            val tag = args.lang.trim()
            val wantLocale = if (tag.isNotEmpty()) Locale.forLanguageTag(tag) else null
            val wantLang = wantLocale?.let { iso(it) }
            val wantCountry = wantLocale?.let { land(it) }
            val pairs = runCatching { t.voices.orEmpty().filterNotNull() }.getOrDefault(emptyList())
                .map {
                    it to VoiceInfo(
                        it.name,
                        iso(it.locale),
                        land(it.locale),
                        it.quality,
                        it.isNetworkConnectionRequired,
                        TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features.orEmpty(),
                    )
                }
                .sortedWith(
                    compareBy<Pair<Voice, VoiceInfo>> { if (wantLang != null && it.second.lang != wantLang) 1 else 0 }
                        .thenBy { if (wantCountry != null && it.second.country != wantCountry) 1 else 0 }
                        .thenBy { it.second.network }
                        .thenByDescending { it.second.quality }
                        .thenBy { it.first.name },
                )
            for ((voice, info) in pairs) {
                val o = JSObject()
                o.put("id", voice.name)
                o.put("name", voice.name)
                o.put("locale", runCatching { voice.locale.toLanguageTag() }.getOrDefault(""))
                o.put("language", info.lang)
                o.put("country", info.country)
                o.put("quality", voice.quality)
                o.put("network", voice.isNetworkConnectionRequired)
                o.put("installed", info.installed)
                val male = VoiceRules.isMale(voice.name)
                o.put("male", male ?: false)
                o.put("gender", when (male) {
                    true -> "male"
                    false -> "female"
                    else -> "unknown"
                })
                o.put("compatible", wantLang == null || info.lang == wantLang)
                o.put("localeMatch", wantLang == null || (info.lang == wantLang && info.country == wantCountry))
                arr.put(o)
            }
        }
        out.put("voices", arr)
        invoke.resolve(out)
    }

    @Command
    fun setVoice(invoke: Invoke) {
        val args = invoke.parseArgs(SetVoiceArgs::class.java)
        val engine = args.engine.trim()
        requestedEngine = engine
        prefs.edit()
            .putString(PREF_ENGINE, engine)
            .putString(PREF_VOICE, args.voice.trim())
            .putString(PREF_LANG, args.lang.trim())
            .putBoolean(PREF_MALE, args.male)
            .apply()
        if (engine != loadedEngine || engineFallback || !ttsReady) {
            retriedDefaultEngine = false
            engineFallback = false
            resolveActiveSpeaks()
            createTts(engine, fallback = false)
            queueVoiceWaiter(invoke, args)
            return
        }
        val t = tts
        if (t == null) {
            invoke.reject("Text-to-speech is not ready")
            return
        }
        applySetVoice(t, args, invoke)
    }

    private fun applySetVoice(t: TextToSpeech, args: SetVoiceArgs, invoke: Invoke) {
        val lang = args.lang.trim().ifEmpty { "en-US" }
        val preferred = args.voice.trim().ifEmpty { prefs.getString(PREF_VOICE, "") ?: "" }
        choose(t, Locale.forLanguageTag(lang), args.male, preferred)
        configuredKey = null
        val out = JSObject()
        out.put("ready", true)
        out.put("engine", currentEngine())
        out.put("preferredEngine", requestedEngine)
        out.put("engineFallback", engineFallback)
        out.put("voice", using?.name ?: "")
        out.put("preferredVoice", preferred)
        out.put("fallback", usingFallback)
        invoke.resolve(out)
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
        stopSpeakingAndResolve()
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
        rejectVoiceWaiters("Text-to-speech is not ready")
        rejectVoiceListWaiters("Text-to-speech is not ready")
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
        active.forEach { it.resolve() }
        audioManager?.let { if (focusHeld) abandonAudioFocus(it) }
        recognizer?.destroy()
        releaseTts()
        super.onDestroy()
    }
}
