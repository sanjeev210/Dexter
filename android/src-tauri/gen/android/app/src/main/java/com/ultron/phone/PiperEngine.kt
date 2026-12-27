package com.ultron.phone

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.SystemClock
import com.github.csukuangfj.piper.phonemize.piperPhonemizeInitialize
import com.github.csukuangfj.piper.phonemize.piperPhonemizeText
import com.k2fsa.sherpa.onnx.GenerationConfig
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsVitsModelConfig
import java.io.File
import java.io.IOException
import java.util.concurrent.Callable
import java.util.concurrent.CancellationException
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Runs a downloaded Piper voice fully offline: piper-phonemize (espeak-ng) turns
 * text into phoneme ids, sherpa-onnx's VITS model generates PCM, and AudioTrack
 * plays it. Model loading is bounded by a timeout; any failure throws so
 * VoicePlugin can fall back to Android TTS.
 */
class PiperEngine(context: Context) {
    private val appContext = context.applicationContext
    private val stateLock = Any()
    private val loadLock = Any()
    private val speakLock = Any()
    private val loadExecutor = Executors.newCachedThreadPool { runnable ->
        Thread(runnable, "dexter-piper-load").apply { isDaemon = true }
    }
    private var tts: OfflineTts? = null
    private var loadedLanguage: String? = null
    private var phonemizerReady = false
    @Volatile private var closed = false

    @Volatile private var stopGeneration = 0
    @Volatile private var activeTrack: AudioTrack? = null

    /** Download-independent model load, bounded so a stuck native initializer cannot hold preparation forever. */
    fun prepare(spec: PiperModelSpec, modelDir: File, timeoutMs: Long) {
        if (closed) throw IOException("offline voice engine is closed")
        synchronized(loadLock) {
            if (closed) throw IOException("offline voice engine is closed")
            val existing = synchronized(stateLock) {
                if (loadedLanguage == spec.language) tts else null
            }
            if (existing != null) return

            val built = buildWithTimeout(spec, modelDir, timeoutMs)
            val old = synchronized(stateLock) {
                if (closed) {
                    null
                } else {
                    val previous = tts
                    tts = built
                    loadedLanguage = spec.language
                    previous
                }
            }
            if (closed) {
                runCatching { built.release() }
                throw IOException("offline voice engine is closed")
            }
            if (old != null && old !== built) {
                synchronized(speakLock) { runCatching { old.release() } }
            }
        }
    }

    private fun buildWithTimeout(spec: PiperModelSpec, modelDir: File, timeoutMs: Long): OfflineTts {
        val cancelled = AtomicBoolean(false)
        val future: Future<OfflineTts> = loadExecutor.submit(Callable {
            val built = buildEngine(spec, modelDir)
            if (cancelled.get()) {
                runCatching { built.release() }
                throw CancellationException("model load cancelled")
            }
            built
        })
        return try {
            future.get(timeoutMs.coerceAtLeast(1L), TimeUnit.MILLISECONDS)
        } catch (e: TimeoutException) {
            cancelled.set(true)
            future.cancel(true)
            throw IOException("offline voice model load timed out")
        } catch (e: InterruptedException) {
            cancelled.set(true)
            future.cancel(true)
            Thread.currentThread().interrupt()
            throw IOException("offline voice model load interrupted", e)
        } catch (e: CancellationException) {
            cancelled.set(true)
            throw IOException("offline voice model load cancelled", e)
        } catch (e: ExecutionException) {
            val cause = e.cause
            when (cause) {
                is IOException -> throw cause
                is CancellationException -> throw IOException("offline voice model load cancelled", cause)
                else -> throw IOException(cause?.message ?: "could not load offline voice model", cause)
            }
        }
    }

    private fun buildEngine(spec: PiperModelSpec, modelDir: File): OfflineTts {
        synchronized(stateLock) {
            if (!phonemizerReady) {
                // espeak_Initialize returns the sample rate (> 0) on success, -1 on failure.
                if (piperPhonemizeInitialize(appContext) <= 0) {
                    throw IOException("could not load espeak-ng data")
                }
                phonemizerReady = true
            }
        }
        val config = OfflineTtsConfig(
            model = OfflineTtsModelConfig(
                vits = OfflineTtsVitsModelConfig(
                    model = File(modelDir, spec.modelFile).absolutePath,
                    tokens = File(modelDir, spec.tokensFile).absolutePath,
                ),
                numThreads = 2,
                debug = false,
                provider = "cpu",
            ),
            maxNumSentences = 1,
            silenceScale = 0.2f,
        )
        return OfflineTts(assetManager = null, config = config)
    }

    /**
     * Synthesize and play one sentence from the already-prepared model. Returns
     * normally when playback finished, was stopped, or [isActive] became false.
     */
    fun speak(
        text: String,
        spec: PiperModelSpec,
        modelDir: File,
        rate: Float,
        timeoutMs: Long = PiperTimeouts().modelLoadMs,
        isActive: () -> Boolean = { true },
    ) {
        val generation = stopGeneration
        if (!isActive() || generation != stopGeneration) return
        val engine = synchronized(stateLock) { tts?.takeIf { loadedLanguage == spec.language } }
            ?: run {
                prepare(spec, modelDir, timeoutMs)
                synchronized(stateLock) {
                    tts?.takeIf { loadedLanguage == spec.language }
                        ?: throw IOException("offline voice model is not loaded")
                }
            }
        if (!isActive() || generation != stopGeneration) return
        synchronized(speakLock) {
            if (!isActive() || generation != stopGeneration) return
            val audio = synthesize(engine, text, spec, rate, generation, isActive)
            if (!isActive() || generation != stopGeneration) return
            play(audio.samples, audio.sampleRate, generation, isActive)
        }
    }

    /** Stop current playback and abort any in-flight synthesis. */
    fun stop() {
        stopGeneration++
        val track = activeTrack
        activeTrack = null
        if (track != null) {
            runCatching { track.pause() }
            runCatching { track.flush() }
            runCatching { track.stop() }
            runCatching { track.release() }
        }
    }

    fun release() {
        closed = true
        stop()
        loadExecutor.shutdownNow()
        val old = synchronized(stateLock) {
            val previous = tts
            tts = null
            loadedLanguage = null
            previous
        }
        if (old != null) {
            synchronized(speakLock) { runCatching { old.release() } }
        }
    }

    private data class Audio(val samples: FloatArray, val sampleRate: Int)

    private fun synthesize(
        engine: OfflineTts,
        text: String,
        spec: PiperModelSpec,
        rate: Float,
        generation: Int,
        isActive: () -> Boolean,
    ): Audio {
        val result = piperPhonemizeText(text, spec.phonemizerVoice)
            ?: throw IllegalStateException("Could not phonemize text")
        val phonemes = try {
            Array(result.numSentences) { i -> result.getPhonemes(i) }
        } finally {
            result.close()
        }
        if (phonemes.isEmpty()) throw IllegalStateException("No phonemes for text")
        val config = GenerationConfig(
            phonemeCodepoints = phonemes,
            speed = rate.coerceIn(0.5f, 2f),
        )
        // The callback lets Stop/timeout abort a sentence that is still being generated.
        val audio = engine.generateWithConfigAndCallback(text = "", config = config) {
            if (!isActive() || generation != stopGeneration) 1 else 0
        }
        return Audio(audio.samples, audio.sampleRate)
    }

    private fun play(samples: FloatArray, sampleRate: Int, generation: Int, isActive: () -> Boolean) {
        if (samples.isEmpty() || !isActive() || generation != stopGeneration) return
        val bufferBytes = AudioTrack.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_FLOAT,
        ).let { if (it > 0) it else 16_384 }.coerceAtLeast(16_384)
        val track = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build(),
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .setSampleRate(sampleRate)
                    .build(),
            )
            .setBufferSizeInBytes(bufferBytes)
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build()
        activeTrack = track
        try {
            track.play()
            var offset = 0
            while (offset < samples.size && isActive() && generation == stopGeneration) {
                val count = minOf(4096, samples.size - offset)
                val written = track.write(samples, offset, count, AudioTrack.WRITE_BLOCKING)
                if (written <= 0) break
                offset += written
            }
            // Let the audio still in AudioTrack's buffer finish before releasing it.
            val deadline = SystemClock.elapsedRealtime() + (samples.size * 1000L / sampleRate) + 1_000L
            while (isActive() && generation == stopGeneration && SystemClock.elapsedRealtime() < deadline) {
                val position = runCatching { track.playbackHeadPosition }.getOrDefault(0)
                if (position >= samples.size) break
                Thread.sleep(10)
            }
        } finally {
            if (activeTrack === track) activeTrack = null
            runCatching { track.stop() }
            runCatching { track.flush() }
            runCatching { track.release() }
        }
    }
}
