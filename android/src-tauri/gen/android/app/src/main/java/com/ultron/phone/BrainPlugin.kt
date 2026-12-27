package com.ultron.phone

import android.app.Activity
import android.app.ActivityManager
import android.app.DownloadManager
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Base64
import android.util.Log
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

@InvokeArg
class CloudArgs {
    var url: String = ""
    var key: String = ""
    var body: String = ""
    lateinit var onData: Channel
}

@InvokeArg
class Turn {
    var role: String = ""
    var text: String = ""
}

@InvokeArg
class GemmaArgs {
    var system: String = ""
    var turns: Array<Turn> = emptyArray()
    var ask: String = ""
    var image: String = "" // base64 JPEG
    lateinit var onData: Channel
}

@InvokeArg
class OpenArgs {
    var page: String = ""
}

@InvokeArg
class VaultArgs {
    var data: String = ""
}

/**
 * Ultron's brain on the phone, without the PC.
 * cloud: a chat request to an AI service that refuses calls from web pages (no CORS),
 *   only the ones listed in CLOUDS. Answers line by line.
 * gemma: Google's Gemma, running on this phone (LiteRT-LM). Nothing leaves the phone.
 * gemmawarm: loads it before you ask, so the first answer comes sooner.
 * gemmaget / gemmastatus / gemmadelete: its one-time download, by Android's own
 *   DownloadManager (goes on in the background, resumes), checked before use.
 * open / paste: the key pages in the browser, and the key you copied there.
 */
@TauriPlugin
class BrainPlugin(private val activity: Activity) : Plugin(activity) {
    private val work = Executors.newCachedThreadPool()
    @Volatile private var stopNow: () -> Unit = {}

    private fun text(channel: Channel, text: String) = channel.send(JSObject().apply { put("text", text) })
    /** Sent through the channel, not as the command's result: that one may overtake the last words. */
    private fun end(channel: Channel) = channel.send(JSObject().apply { put("end", true) })

    // ---------------------------------------------------------------- cloud
    @Command
    fun cloud(invoke: Invoke) {
        val args = invoke.parseArgs(CloudArgs::class.java)
        val uri = Uri.parse(args.url)
        if (uri.scheme != "https" || uri.authority !in CLOUDS || uri.path?.endsWith("/chat/completions") != true)
            return invoke.reject("Not an AI service Dexter knows")
        work.execute {
            var c: HttpURLConnection? = null
            try {
                c = URL(args.url).openConnection() as HttpURLConnection
                val conn = c
                stopNow = { work.execute { conn.disconnect() } }
                conn.instanceFollowRedirects = false // the key goes nowhere else
                conn.connectTimeout = 10_000
                conn.readTimeout = 30_000
                conn.requestMethod = "POST"
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.setRequestProperty("Authorization", "Bearer ${args.key}")
                conn.outputStream.use { it.write(args.body.toByteArray()) }
                if (conn.responseCode != 200) return@execute invoke.reject("${conn.responseCode}")
                conn.inputStream.bufferedReader().forEachLine { if (it.isNotEmpty()) text(args.onData, it) }
                end(args.onData)
                invoke.resolve()
            } catch (e: Exception) {
                invoke.reject(e.javaClass.simpleName) // never the message: it may hold the address
            } finally {
                c?.disconnect()
            }
        }
    }

    @Command
    fun aistop(invoke: Invoke) {
        stopNow()
        invoke.resolve()
    }

    // ---------------------------------------------------------------- gemma
    private val prefs = activity.getSharedPreferences("gemma", Context.MODE_PRIVATE)
    private val downloads = activity.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
    private val model get() = File(activity.getExternalFilesDir(null), "gemma.litertlm")
    /** Android may save it as gemma-1.part, after a restart for example: clear them all, or 2.5 GB stays behind. */
    private fun clearParts() = activity.getExternalFilesDir(null)?.listFiles { f -> f.name.endsWith(".part") }?.forEach { it.delete() }
    @Volatile private var checking = false

    @Command
    fun gemmawarm(invoke: Invoke) {
        if (model.exists()) work.execute {
            try { GemmaRuntime.warm(activity) } catch (e: Throwable) { Log.w("Ultron", "Gemma", e) }
        }
        invoke.resolve()
    }

    @Command
    fun gemma(invoke: Invoke) {
        val args = invoke.parseArgs(GemmaArgs::class.java)
        if (!model.exists()) return invoke.reject("Gemma is not on this phone yet")
        work.execute {
            var stopped = false
            stopNow = { stopped = true } // Stop works while the model is still loading, too
            try {
                val image = if (args.image.isNotEmpty()) Base64.decode(args.image, Base64.DEFAULT) else null
                GemmaRuntime.respond(
                    context = activity,
                    system = args.system,
                    turns = args.turns.map { it.role to it.text },
                    ask = args.ask,
                    image = image,
                    bindStop = { cancel -> stopNow = { stopped = true; cancel() } },
                    isStopped = { stopped },
                    onText = { text(args.onData, it) },
                )
                end(args.onData)
                stopNow = {}
                invoke.resolve()
            } catch (e: Throwable) {
                stopNow = {}
                Log.w("Ultron", "Gemma", e) // the engine's own words help nobody on screen
                invoke.reject(
                    if (e is GemmaRuntime.Cancelled || stopped) "Stopped"
                    else "Gemma couldn’t run on this phone. Close other apps and try again, or add a free AI key."
                )
            }
        }
    }

    @Command
    fun gemmaget(invoke: Invoke) {
        val dir = activity.getExternalFilesDir(null) ?: return invoke.reject("This phone has no storage for it")
        downloads.remove(prefs.getLong(ID, -1))
        clearParts()
        if (dir.usableSpace < SIZE + 500_000_000) return invoke.reject("Gemma needs 3 GB of free space. Clear some and try again.")
        val r = DownloadManager.Request(Uri.parse(MODEL_URL))
            .setTitle("Gemma for Dexter")
            .setDestinationInExternalFilesDir(activity, null, "gemma.part")
            .setAllowedOverMetered(false) // 2.5 GB: not on mobile data
        prefs.edit().putLong(ID, downloads.enqueue(r)).remove(GPU_STRIKES).remove(FAILED).commit()
        invoke.resolve()
    }

    /** The setup screen asks this once a second while it shows. */
    @Command
    fun gemmastatus(invoke: Invoke) {
        val out = JSObject()
        val ram = ActivityManager.MemoryInfo().also {
            (activity.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(it)
        }.totalMem
        out.put("lowMemory", ram < 5_500_000_000) // phones sold as "6 GB" report a little less
        out.put("done", 0)
        out.put("state", when {
            model.exists() -> "ready"
            checking -> "checking"
            else -> downloads.query(DownloadManager.Query().setFilterById(prefs.getLong(ID, -1))).use { q ->
                fun num(column: String) = q.getLong(q.getColumnIndexOrThrow(column))
                if (!q.moveToFirst()) return@use if (prefs.getBoolean(FAILED, false)) "failed" else "none"
                out.put("done", num(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR).toDouble() / SIZE)
                when (num(DownloadManager.COLUMN_STATUS).toInt()) {
                    DownloadManager.STATUS_SUCCESSFUL -> {
                        val at = Uri.parse(q.getString(q.getColumnIndexOrThrow(DownloadManager.COLUMN_LOCAL_URI))).path!!
                        check(File(at))
                        "checking"
                    }
                    DownloadManager.STATUS_FAILED -> "failed"
                    DownloadManager.STATUS_PAUSED -> "waiting"
                    else -> "loading"
                }
            }
        })
        invoke.resolve(out)
    }

    /** Only the exact file Google published is ever loaded. */
    private fun check(part: File) {
        checking = true
        work.execute {
            try {
                val sha = MessageDigest.getInstance("SHA-256")
                part.inputStream().use { f ->
                    val buf = ByteArray(1 shl 20)
                    while (true) { val n = f.read(buf); if (n < 0) break; sha.update(buf, 0, n) }
                }
                val ok = sha.digest().joinToString("") { "%02x".format(it) } == SHA256 && part.renameTo(model)
                if (!ok) prefs.edit().putBoolean(FAILED, true).commit()
            } catch (_: Exception) {
                prefs.edit().putBoolean(FAILED, true).commit()
            } finally {
                downloads.remove(prefs.getLong(ID, -1)) // forgets the download; the renamed file stays
                checking = false
            }
        }
    }

    @Command
    fun gemmadelete(invoke: Invoke) {
        work.execute {
            GemmaRuntime.close(activity)
            downloads.remove(prefs.getLong(ID, -1))
            clearParts()
            model.delete()
            prefs.edit().clear().commit()
            invoke.resolve()
        }
    }

    // ------------------------------------------------------- getting a key
    @Command
    fun open(invoke: Invoke) {
        val url = PAGES[invoke.parseArgs(OpenArgs::class.java).page] ?: return invoke.reject("Unknown page")
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
            invoke.resolve()
        } catch (_: Exception) {
            invoke.reject("No browser on this phone. Open $url on another device.")
        }
    }

    /** Only when you tap Paste (Android shows its own notice too). */
    @Command
    fun paste(invoke: Invoke) {
        activity.runOnUiThread {
            val clip = (activity.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).primaryClip
            val out = JSObject()
            out.put("text", clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(activity)?.toString() ?: "")
            invoke.resolve(out)
        }
    }

    // ------------------------------------------------------- encrypted key vault
    @Command
    fun vaultget(invoke: Invoke) {
        work.execute {
            invoke.resolve(JSObject().apply { put("data", SecretVault.read(activity)) })
        }
    }

    @Command
    fun vaultset(invoke: Invoke) {
        val args = invoke.parseArgs(VaultArgs::class.java)
        work.execute {
            try {
                SecretVault.write(activity, args.data)
                invoke.resolve()
            } catch (e: Exception) {
                Log.w("Ultron", "Vault write", e)
                invoke.reject(e.javaClass.simpleName)
            }
        }
    }

    override fun onDestroy() {
        work.execute { GemmaRuntime.close(activity) } // closed, not crashed
        super.onDestroy()
    }

    private companion object {
        val CLOUDS = setOf("integrate.api.nvidia.com", "api.anthropic.com", "api.z.ai")
        val PAGES = mapOf(
            "openrouter" to "https://openrouter.ai/settings/keys",
            "nvidia" to "https://build.nvidia.com/settings/api-keys",
            "google" to "https://aistudio.google.com/apikey",
            "claude" to "https://platform.claude.com/settings/keys",
            "openai" to "https://platform.openai.com/api-keys",
            "star" to "https://github.com/sanjeev210/Dexter",
            "problem" to "https://github.com/sanjeev210/Dexter/issues/new",
            "releases" to "https://github.com/sanjeev210/Dexter/releases",
            "privacy" to "https://github.com/sanjeev210/Dexter#privacy",
            "credits" to "https://github.com/sanjeev210/Dexter/blob/main/android/CREDITS.md",
        )
        // Gemma 4 E2B (Apache 2.0), text and pictures, pinned to one published version.
        const val MODEL_URL = "https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/c6a1202a829ddd234650c1adaebfa7215c935c8b/gemma-4-E2B-it.litertlm"
        const val SIZE = 2_481_831_936L
        const val SHA256 = "3bbd6af6e175fec302cf1a0ebbbf13a0dd15a446215e20abec980042d9f27415"
        const val ID = "download"
        const val FAILED = "failed"
        const val GPU_STRIKES = "gpu_strikes"
    }
}
