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

/**
 * Runs a downloaded Piper voice fully offline: piper-phonemize (espeak-ng) turns
 * text into phoneme ids, sherpa-onnx's VITS model generates PCM, and AudioTrack
 * plays it. Any failure throws so VoicePlugin can fall back to Android TTS.
 */
class PiperEngine(context: Context) {
    private val appContext = context.applicationContext
    private val lock = Any()
    private var tts: OfflineTts? = null
    private var loadedLanguage: String? = null
    private var phonemizerReady = false

    @Volatile private var stopGeneration = 0
    @Volatile private var activeTrack: AudioTrack? = null

    /** Synthesize and play one sentence. Returns normally when playback finished or was stopped. */
    fun speak(text: String, spec: PiperModelSpec, modelDir: File, rate: Float) {
        val generation = stopGeneration
        val engine = ensureEngine(spec, modelDir)
        if (generation != stopGeneration) return
        val audio = synthesize(engine, text, spec, rate, generation)
        if (generation != stopGeneration) return
        play(audio.samples, audio.sampleRate, generation)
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
        stop()
        synchronized(lock) {
            tts?.release()
            tts = null
            loadedLanguage = null
        }
    }

    private fun ensureEngine(spec: PiperModelSpec, modelDir: File): OfflineTts = synchronized(lock) {
        val current = tts
        if (current != null && loadedLanguage == spec.language) return current
        current?.release()
        tts = null
        loadedLanguage = null
        if (!phonemizerReady) {
            // espeak_Initialize returns the sample rate (> 0) on success, -1 on failure.
            if (piperPhonemizeInitialize(appContext) <= 0) {
                throw IllegalStateException("Could not load espeak-ng data")
            }
            phonemizerReady = true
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
        val built = OfflineTts(assetManager = null, config = config)
        tts = built
        loadedLanguage = spec.language
        built
    }

    private fun synthesize(
        engine: OfflineTts,
        text: String,
        spec: PiperModelSpec,
        rate: Float,
        generation: Int,
    ) = synchronized(lock) {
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
        // The callback lets Stop abort a sentence that is still being generated.
        engine.generateWithConfigAndCallback(text = "", config = config) {
            if (generation == stopGeneration) 1 else 0
        }
    }

    private fun play(samples: FloatArray, sampleRate: Int, generation: Int) {
        if (samples.isEmpty() || generation != stopGeneration) return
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
            while (offset < samples.size && generation == stopGeneration) {
                val count = minOf(4096, samples.size - offset)
                val written = track.write(samples, offset, count, AudioTrack.WRITE_BLOCKING)
                if (written <= 0) break
                offset += written
            }
            // Let the audio still in AudioTrack's buffer finish before releasing it.
            val deadline = SystemClock.elapsedRealtime() + (samples.size * 1000L / sampleRate) + 1_000L
            while (generation == stopGeneration && SystemClock.elapsedRealtime() < deadline) {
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
