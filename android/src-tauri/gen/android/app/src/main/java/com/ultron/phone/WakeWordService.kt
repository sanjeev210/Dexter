package com.ultron.phone

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import app.tauri.plugin.JSObject

/**
 * Optional hands-free wake-word foreground service. It listens only while the
 * user has switched it on, shows a persistent notification with Stop, and pauses
 * as soon as it hears the configured phrase. Audio is never stored or uploaded;
 * Android's own SpeechRecognizer turns speech into text, which is handed to the
 * frontend wake event only when the wake phrase matched.
 */
class WakeWordService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var active = false
    private var paused = false
    private var phrase = WakeWordRules.DEFAULT_PHRASE
    private var lang = "en-US"
    private var error = ""
    private var generation = 0
    private var hardErrors = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createChannel()
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        phrase = WakeWordRules.normalize(prefs.getString(PREF_PHRASE, WakeWordRules.DEFAULT_PHRASE) ?: WakeWordRules.DEFAULT_PHRASE)
            .ifEmpty { WakeWordRules.DEFAULT_PHRASE }
        lang = prefs.getString(PREF_LANG, "en-US")?.ifEmpty { "en-US" } ?: "en-US"
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopAll("")
                return START_NOT_STICKY
            }
            ACTION_PAUSE -> {
                pause()
                return START_NOT_STICKY
            }
            ACTION_RESUME -> {
                resume()
                return START_NOT_STICKY
            }
            ACTION_SET_PHRASE -> {
                val next = WakeWordRules.normalize(intent?.getStringExtra(EXTRA_PHRASE) ?: "")
                if (WakeWordRules.error(next) == null) {
                    phrase = next
                    getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(PREF_PHRASE, phrase).apply()
                    if (active) {
                        updateNotification()
                        publish()
                    } else publish()
                }
                return START_NOT_STICKY
            }
            ACTION_START -> {
                val requested = WakeWordRules.normalize(intent?.getStringExtra(EXTRA_PHRASE) ?: phrase)
                val requestedLang = intent?.getStringExtra(EXTRA_LANG)?.ifEmpty { "en-US" } ?: lang
                if (WakeWordRules.error(requested) == null) phrase = requested
                lang = requestedLang
                getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                    .putString(PREF_PHRASE, phrase)
                    .putString(PREF_LANG, lang)
                    .apply()
                active = true
                paused = false
                error = ""
                hardErrors = 0
                startForegroundCompat()
                updateNotification()
                publish()
                startListening()
                return START_NOT_STICKY
            }
            else -> {
                // Started without a command (e.g. after an unexpected recreation): do not listen silently.
                if (!active) {
                    stopAll("")
                }
                return START_NOT_STICKY
            }
        }
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val channel = NotificationChannel(CHANNEL_ID, "Hands-free wake word", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Shown while Dexter listens for your wake phrase."
            }
            manager.createNotificationChannel(channel)
        }
    }

    private fun notification(): Notification {
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val stop = PendingIntent.getService(
            this,
            1,
            Intent(this, WakeWordService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val text = when {
            error.isNotEmpty() -> error
            paused -> "Paused — tap Dexter to listen again."
            else -> "Say “$phrase” to wake Dexter."
        }
        @Suppress("DEPRECATION")
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            Notification.Builder(this)
        }
        return builder
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Hands-free is on")
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .addAction(android.R.drawable.ic_media_pause, "Stop", stop)
            .build()
    }

    private fun startForegroundCompat() {
        val n = notification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } else {
            startForeground(NOTIFICATION_ID, n)
        }
    }

    private fun updateNotification() {
        if (!active) return
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(NOTIFICATION_ID, notification())
    }

    private fun recognitionIntent(): Intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        putStringArrayListExtra(
            "android.speech.extra.BIASING_STRINGS",
            arrayListOf(phrase, WakeWordRules.DEFAULT_PHRASE, "orb mode", "humanoid mode", "Pilot"),
        )
    }

    private fun startListening() {
        if (!active || paused) return
        val gen = ++generation
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            failAndStop("This phone has no speech recognizer.")
            return
        }
        val r = try {
            recognizer ?: SpeechRecognizer.createSpeechRecognizer(this).also { recognizer = it }
        } catch (_: Exception) {
            null
        }
        if (r == null) {
            failAndStop("This phone's speech recognizer is unavailable.")
            return
        }
        r.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
            override fun onPartialResults(partialResults: Bundle?) {}

            override fun onResults(results: Bundle?) {
                if (gen != generation || !active || paused) return
                val raw = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?.firstOrNull()?.trim().orEmpty()
                val command = WakeWordRules.followUp(raw, phrase)
                if (command == null) {
                    clearTransientError()
                    restart(gen, 150L)
                    return
                }
                hardErrors = 0
                error = ""
                paused = true
                generation++
                runCatching { recognizer?.cancel() }
                updateNotification()
                publish()
                WakeWordPlugin.dispatch("wake", JSObject().apply {
                    put("raw", raw)
                    put("command", command)
                })
            }

            override fun onError(err: Int) {
                if (gen != generation || !active || paused) return
                when (err) {
                    SpeechRecognizer.ERROR_NO_MATCH,
                    SpeechRecognizer.ERROR_SPEECH_TIMEOUT,
                    SpeechRecognizer.ERROR_CLIENT,
                    SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> {
                        clearTransientError()
                        restart(gen, 200L)
                    }
                    SpeechRecognizer.ERROR_SERVER_DISCONNECTED -> {
                        clearTransientError()
                        runCatching { recognizer?.destroy() }
                        recognizer = null
                        restart(gen, 1_200L)
                    }
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> failAndStop("Microphone permission denied.")
                    else -> {
                        hardErrors++
                        error = "Speech recognizer error $err."
                        updateNotification()
                        publish()
                        if (hardErrors >= 3) {
                            failAndStop("Speech recognition stopped working (error $err).")
                        } else {
                            restart(gen, 900L)
                        }
                    }
                }
            }
        })
        try {
            r.startListening(recognitionIntent())
        } catch (e: Exception) {
            failAndStop("Speech recognizer couldn't start: ${e.message ?: "unknown error"}")
        }
    }

    private fun clearTransientError() {
        if (error.isNotEmpty()) {
            error = ""
            updateNotification()
            publish()
        }
    }

    /** Restart after delay; increments generation so only one retry can run. */
    private fun restart(gen: Int, delay: Long) {
        if (gen != generation || !active || paused) return
        val next = ++generation
        main.postDelayed({
            if (next == generation && active && !paused) startListening()
        }, delay)
    }

    private fun pause() {
        if (active && !paused) {
            paused = true
            generation++
            runCatching { recognizer?.cancel() }
            updateNotification()
        }
        publish()
    }

    private fun resume() {
        if (!active) {
            publish()
            return
        }
        if (paused) {
            paused = false
            error = ""
            updateNotification()
            publish()
            startListening()
        } else publish()
    }

    private fun failAndStop(message: String) {
        error = message
        active = false
        paused = false
        generation++
        runCatching { recognizer?.cancel() }
        runCatching { recognizer?.destroy() }
        recognizer = null
        publish()
        stopForeground(true)
        stopSelf()
    }

    private fun stopAll(message: String) {
        active = false
        paused = false
        error = message
        generation++
        main.removeCallbacksAndMessages(null)
        runCatching { recognizer?.cancel() }
        runCatching { recognizer?.destroy() }
        recognizer = null
        publish()
        stopForeground(true)
        stopSelf()
    }

    override fun onDestroy() {
        active = false
        generation++
        main.removeCallbacksAndMessages(null)
        runCatching { recognizer?.destroy() }
        recognizer = null
        if (stateRunning) publish()
        super.onDestroy()
    }

    private fun publish() {
        setState(active, paused, phrase, lang, error)
        WakeWordPlugin.dispatch("status", status(this))
    }

    companion object {
        const val ACTION_START = "com.ultron.phone.wake.START"
        const val ACTION_STOP = "com.ultron.phone.wake.STOP"
        const val ACTION_PAUSE = "com.ultron.phone.wake.PAUSE"
        const val ACTION_RESUME = "com.ultron.phone.wake.RESUME"
        const val ACTION_SET_PHRASE = "com.ultron.phone.wake.SET_PHRASE"
        const val EXTRA_PHRASE = "phrase"
        const val EXTRA_LANG = "lang"
        const val PREFS = "dexter_wake"
        const val PREF_PHRASE = "phrase"
        const val PREF_LANG = "lang"
        const val CHANNEL_ID = "dexter_wake"
        const val NOTIFICATION_ID = 4211

        private val lock = Any()

        @Volatile private var stateRunning = false
        @Volatile private var statePaused = false
        @Volatile private var statePhrase = WakeWordRules.DEFAULT_PHRASE
        @Volatile private var stateLang = "en-US"
        @Volatile private var stateError = ""

        private fun setState(r: Boolean, p: Boolean, ph: String, l: String, e: String) {
            synchronized(lock) {
                stateRunning = r
                statePaused = p
                statePhrase = ph
                stateLang = l
                stateError = e
            }
        }

        /** Reflect a start request before Android delivers onStartCommand, so the HUD doesn't flicker off. */
        fun markStarting(context: Context, nextPhrase: String, nextLang: String) {
            val cleanLang = nextLang.ifEmpty { "en-US" }
            setState(true, false, nextPhrase, cleanLang, "")
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString(PREF_PHRASE, nextPhrase)
                .putString(PREF_LANG, cleanLang)
                .apply()
        }

        fun markStartFailed(nextError: String) {
            setState(false, false, statePhrase, stateLang, nextError)
        }

        fun updatePhrase(context: Context, nextPhrase: String) {
            setState(stateRunning, statePaused, nextPhrase, stateLang, stateError)
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(PREF_PHRASE, nextPhrase).apply()
        }

        fun isRunning(): Boolean = stateRunning

        fun status(context: Context): JSObject {
            val p: String
            val l: String
            val r: Boolean
            val pa: Boolean
            val e: String
            synchronized(lock) {
                r = stateRunning
                pa = statePaused
                e = stateError
                if (stateRunning) {
                    p = statePhrase
                    l = stateLang
                } else {
                    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    p = WakeWordRules.normalize(prefs.getString(PREF_PHRASE, statePhrase) ?: statePhrase)
                        .ifEmpty { WakeWordRules.DEFAULT_PHRASE }
                    l = prefs.getString(PREF_LANG, stateLang)?.ifEmpty { "en-US" } ?: "en-US"
                }
            }
            return JSObject().apply {
                put("running", r)
                put("paused", pa)
                put("phrase", p)
                put("lang", l)
                put("error", e)
            }
        }
    }
}
