package com.ultron.phone

import android.content.Context
import android.util.Log
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Content
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.Message
import com.google.ai.edge.litertlm.SamplerConfig
import java.io.File
import kotlinx.coroutines.runBlocking

/**
 * One LiteRT-LM Gemma engine shared by BrainPlugin (chat, camera vision) and
 * PilotService ("ye kya hai?" screen vision), so two 2.5 GB models are never
 * loaded at the same time.
 */
object GemmaRuntime {
    class Cancelled : Exception()

    private const val PREFS = "gemma"
    private const val GPU_STRIKES = "gpu_strikes"
    private val lock = Any()
    private var engine: Engine? = null
    private var onGpu = false

    private fun prefs(ctx: Context) = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun model(ctx: Context) = File(ctx.applicationContext.getExternalFilesDir(null), "gemma.litertlm")
    fun hasModel(context: Context): Boolean = model(context).isFile

    private fun strike(ctx: Context) {
        val p = prefs(ctx)
        p.edit().putInt(GPU_STRIKES, p.getInt(GPU_STRIKES, 0) + 1).commit()
    }

    private fun clearStrikes(ctx: Context) {
        if (prefs(ctx).getInt(GPU_STRIKES, 0) != 0) prefs(ctx).edit().putInt(GPU_STRIKES, 0).apply()
    }

    private fun markNoGpu(ctx: Context) = prefs(ctx).edit().putInt(GPU_STRIKES, 2).commit()

    private fun start(ctx: Context, backend: Backend): Engine =
        Engine(EngineConfig(model(ctx).path, backend, visionBackend = backend, maxNumTokens = 4096, cacheDir = ctx.cacheDir.path))
            .also { it.initialize() }

    private fun engine(ctx: Context): Engine {
        engine?.let { return it }
        if (prefs(ctx).getInt(GPU_STRIKES, 0) < 2) {
            strike(ctx)
            try {
                val started = start(ctx, Backend.GPU())
                engine = started
                onGpu = true
                clearStrikes(ctx)
                return started
            } catch (_: Throwable) {
                markNoGpu(ctx)
            }
        }
        val started = start(ctx, Backend.CPU())
        engine = started
        onGpu = false
        return started
    }

    fun warm(context: Context) = synchronized(lock) {
        if (hasModel(context)) engine(context.applicationContext)
    }

    fun close(context: Context? = null) = synchronized(lock) {
        if (context != null && onGpu) clearStrikes(context.applicationContext)
        runCatching { engine?.close() }
        engine = null
        onGpu = false
    }

    /**
     * Run Gemma with an optional image. [onText] receives each streamed chunk.
     * [bindStop] receives a callback that cancels the active conversation, so
     * BrainPlugin's aistop can still interrupt it.
     */
    fun respond(
        context: Context,
        system: String,
        turns: List<Pair<String, String>>,
        ask: String,
        image: ByteArray?,
        bindStop: ((() -> Unit) -> Unit)? = null,
        isStopped: () -> Boolean = { false },
        onText: (String) -> Unit,
    ) {
        val ctx = context.applicationContext
        var spoke = false

        fun reply() = synchronized(lock) {
            val chat = ConversationConfig(
                systemInstruction = Contents.of(system),
                initialMessages = turns.map { (role, text) ->
                    if (role == "assistant") Message.model(text) else Message.user(text)
                },
                samplerConfig = SamplerConfig(topK = 40, topP = 0.95, temperature = 0.6),
            )
            engine(ctx).createConversation(chat).use { c ->
                bindStop?.invoke { c.cancelProcess() }
                if (isStopped()) throw Cancelled()
                val contents = buildList {
                    if (image != null && image.isNotEmpty()) add(Content.ImageBytes(image))
                    add(Content.Text(ask))
                }
                if (onGpu) strike(ctx)
                runBlocking {
                    c.sendMessageAsync(Contents.of(contents)).collect {
                        if (isStopped()) throw Cancelled()
                        if (onGpu && !spoke) clearStrikes(ctx)
                        spoke = true
                        onText(it.toString())
                    }
                }
            }
        }

        try {
            reply()
        } catch (e: Throwable) {
            if ((e is Cancelled || isStopped()) && onGpu) clearStrikes(ctx)
            if (e is Cancelled || isStopped() || spoke || !onGpu) throw e
            Log.w("Ultron", "Gemma on the graphics chip", e)
            synchronized(lock) {
                markNoGpu(ctx)
                runCatching { engine?.close() }
                engine = null
                onGpu = false
            }
            reply()
        }
    }
}
