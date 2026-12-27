package com.ultron.phone

import android.content.Context
import android.util.Base64
import android.util.Log
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONArray
import org.json.JSONObject

/**
 * Answers "ye kya hai?" for one screenshot, using the same brains as camera
 * vision: Gemma on the phone first when its model is present, otherwise the
 * cloud providers the user has configured in Settings (and only those).
 * Nothing is written to disk.
 */
object ScreenVision {
    fun answer(context: Context, jpeg: ByteArray): String {
        val app = context.applicationContext
        val hasGemma = GemmaRuntime.hasModel(app)
        var localError: String? = null
        if (hasGemma) {
            try {
                val said = StringBuilder()
                GemmaRuntime.respond(
                    context = app,
                    system = VisionPolicy.SYSTEM,
                    turns = emptyList(),
                    ask = VisionPolicy.ASK,
                    image = jpeg,
                    onText = { said.append(it) },
                )
                val answer = VisionPolicy.clean(said.toString())
                if (answer.isNotEmpty()) return answer
                localError = "empty answer"
            } catch (e: Throwable) {
                Log.w("Ultron", "Screen vision on Gemma", e)
                localError = e.javaClass.simpleName
            }
        }

        val config = loadConfig(app)
        val keys = loadKeys(app)
        val targets = VisionPolicy.cloudTargets(
            keys = keys,
            paid = config.paid,
            off = config.off,
            cloudBase = config.cloudBase,
            cloudModel = config.cloudModel,
        )
        for (target in targets) {
            try {
                val answer = VisionPolicy.clean(askCloud(target, jpeg))
                if (answer.isNotEmpty()) return answer
            } catch (e: Exception) {
                Log.w("Ultron", "Screen vision on ${target.name}", e)
            }
        }

        return when {
            !hasGemma && targets.isEmpty() ->
                "Gemma is not on this phone yet, and no AI key is set up. Add a free AI key in Settings."
            localError != null && targets.isEmpty() ->
                "Gemma couldn’t answer on this phone. Try again, or add a free AI key in Settings."
            else -> "None of my AIs answered. Try again in a moment."
        }
    }

    private data class Config(
        val paid: String = "",
        val off: Set<String> = emptySet(),
        val cloudBase: String = "",
        val cloudModel: String = "",
    )

    private fun loadConfig(context: Context): Config {
        val raw = context.getSharedPreferences("ultron_vision_config", Context.MODE_PRIVATE)
            .getString("config", "").orEmpty()
        if (raw.isBlank()) return Config()
        return try {
            val o = JSONObject(raw)
            val off = HashSet<String>()
            val arr = o.optJSONArray("off")
            if (arr != null) for (i in 0 until arr.length()) arr.optString(i).takeIf { it.isNotBlank() }?.let { off.add(it) }
            Config(
                paid = o.optString("paid", ""),
                off = off,
                cloudBase = o.optString("cloudBase", ""),
                cloudModel = o.optString("cloudModel", ""),
            )
        } catch (_: Exception) {
            Config()
        }
    }

    /** Decrypted keys from the same vault the settings screen writes. Never logged. */
    private fun loadKeys(context: Context): Map<String, String> {
        val raw = SecretVault.read(context)
        if (raw.isBlank()) return emptyMap()
        return try {
            val root = JSONObject(raw)
            val out = LinkedHashMap<String, String>()
            val link = root.optJSONObject("linkSecrets") ?: JSONObject()
            val pc = root.optJSONObject("pcKeys") ?: JSONObject()
            val providers = VisionPolicy.FREE_PROVIDERS + VisionPolicy.PAID_PROVIDERS
            for (p in providers) {
                val local = link.optString(p, "")
                val remote = pc.optString(p, "")
                val key = local.ifBlank { remote }
                if (key.isNotBlank()) out[p] = key
            }
            val cloudKey = link.optString("cloudKey", "")
            if (cloudKey.isNotBlank()) out["cloudKey"] = cloudKey
            pc.optJSONObject("other")?.let { other ->
                val base = other.optString("base", "")
                val key = other.optString("key", "")
                val model = other.optString("model", "")
                if (base.isNotBlank()) out["other.base"] = base
                if (key.isNotBlank()) out["other.key"] = key
                if (model.isNotBlank()) out["other.model"] = model
            }
            out
        } catch (e: Exception) {
            Log.w("Ultron", "Vision vault", e)
            emptyMap()
        }
    }

    private fun askCloud(target: VisionPolicy.CloudTarget, jpeg: ByteArray): String {
        val image = "data:image/jpeg;base64," + Base64.encodeToString(jpeg, Base64.NO_WRAP)
        val content = JSONArray()
            .put(JSONObject().put("type", "text").put("text", VisionPolicy.ASK))
            .put(
                JSONObject()
                    .put("type", "image_url")
                    .put("image_url", JSONObject().put("url", image))
            )
        val messages = JSONArray()
            .put(JSONObject().put("role", "system").put("content", VisionPolicy.SYSTEM))
            .put(JSONObject().put("role", "user").put("content", content))

        val body = JSONObject()
            .put("model", target.model)
            .put("messages", messages)
            .put("stream", false)
        when (target.provider) {
            "nvidia", "openrouter" -> body.put("reasoning_effort", "none").put("temperature", 0.6).put("max_tokens", 600)
            "google" -> body.put("reasoning_effort", "low").put("temperature", 0.6).put("max_tokens", 2000)
            "claude" -> body.put("max_completion_tokens", 2000)
            "openai" -> body.put("reasoning_effort", "none").put("max_completion_tokens", 2000)
            else -> body.put("temperature", 0.6).put("max_tokens", 800)
        }

        var c: HttpURLConnection? = null
        try {
            c = URL("${target.base}/chat/completions").openConnection() as HttpURLConnection
            c.instanceFollowRedirects = false // the key goes nowhere else
            c.connectTimeout = 10_000
            c.readTimeout = 30_000
            c.requestMethod = "POST"
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.setRequestProperty("Authorization", "Bearer ${target.key}")
            c.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val code = c.responseCode
            if (code != 200) {
                val error = try {
                    c.errorStream?.bufferedReader()?.use { it.readText() }?.take(500).orEmpty()
                } catch (_: Exception) {
                    ""
                }
                throw IllegalStateException(if (error.isNotBlank()) "$code $error" else "$code")
            }
            val text = c.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            val response = JSONObject(text)
            val message = response.optJSONArray("choices")?.optJSONObject(0)?.optJSONObject("message")
            val raw = message?.opt("content")
            return when (raw) {
                is String -> raw
                is JSONArray -> buildString {
                    for (i in 0 until raw.length()) {
                        val part = raw.optJSONObject(i) ?: continue
                        append(part.optString("text", ""))
                    }
                }
                else -> ""
            }
        } finally {
            c?.disconnect()
        }
    }
}
