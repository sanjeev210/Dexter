package com.ultron.phone

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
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

@InvokeArg
class WakeStartArgs {
    var phrase: String = WakeWordRules.DEFAULT_PHRASE
    var lang: String = "en-US"
}

@InvokeArg
class WakePhraseArgs {
    var phrase: String = WakeWordRules.DEFAULT_PHRASE
}

@TauriPlugin(
    permissions = [
        Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone"),
        Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications"),
    ],
)
class WakeWordPlugin(private val activity: Activity) : Plugin(activity) {
    private val main = Handler(Looper.getMainLooper())

    override fun load(webView: WebView) {
        instance = this
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    @Command
    fun start(invoke: Invoke) {
        val args = invoke.parseArgs(WakeStartArgs::class.java)
        val phrase = WakeWordRules.normalize(args.phrase)
        WakeWordRules.error(phrase)?.let { return invoke.reject(it) }
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", invoke, "micAnswered")
            return
        }
        beginStart(invoke)
    }

    @PermissionCallback
    private fun micAnswered(invoke: Invoke) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            invoke.reject("Microphone permission denied.")
            return
        }
        beginStart(invoke)
    }

    private fun beginStart(invoke: Invoke) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", invoke, "notificationsAnswered")
            return
        }
        startService(invoke)
    }

    @PermissionCallback
    private fun notificationsAnswered(invoke: Invoke) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            invoke.reject("Notification permission denied. Hands-free needs its visible notification.")
            return
        }
        startService(invoke)
    }

    private fun startService(invoke: Invoke) {
        val args = invoke.parseArgs(WakeStartArgs::class.java)
        val phrase = WakeWordRules.normalize(args.phrase).ifEmpty { WakeWordRules.DEFAULT_PHRASE }
        WakeWordRules.error(phrase)?.let { return invoke.reject(it) }
        val lang = args.lang.trim().ifEmpty { "en-US" }
        WakeWordService.markStarting(activity, phrase, lang)
        val intent = Intent(activity, WakeWordService::class.java)
            .setAction(WakeWordService.ACTION_START)
            .putExtra(WakeWordService.EXTRA_PHRASE, phrase)
            .putExtra(WakeWordService.EXTRA_LANG, lang)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) activity.startForegroundService(intent)
            else activity.startService(intent)
        } catch (e: Exception) {
            val message = "Hands-free couldn't start: ${e.message ?: "unknown error"}"
            WakeWordService.markStartFailed(message)
            invoke.reject(message)
            return
        }
        invoke.resolve(WakeWordService.status(activity))
    }

    @Command
    fun stop(invoke: Invoke) {
        if (!WakeWordService.isRunning()) {
            WakeWordService.markStartFailed("")
            invoke.resolve(WakeWordService.status(activity))
            return
        }
        if (!sendAction(Intent(activity, WakeWordService::class.java).setAction(WakeWordService.ACTION_STOP))) {
            invoke.reject("Hands-free couldn't stop.")
            return
        }
        invoke.resolve(WakeWordService.status(activity))
    }

    @Command
    fun pause(invoke: Invoke) {
        if (WakeWordService.isRunning()) sendAction(Intent(activity, WakeWordService::class.java).setAction(WakeWordService.ACTION_PAUSE))
        invoke.resolve(WakeWordService.status(activity))
    }

    @Command
    fun resume(invoke: Invoke) {
        if (WakeWordService.isRunning()) sendAction(Intent(activity, WakeWordService::class.java).setAction(WakeWordService.ACTION_RESUME))
        invoke.resolve(WakeWordService.status(activity))
    }

    @Command
    fun status(invoke: Invoke) {
        invoke.resolve(WakeWordService.status(activity))
    }

    @Command
    fun setPhrase(invoke: Invoke) {
        val args = invoke.parseArgs(WakePhraseArgs::class.java)
        val phrase = WakeWordRules.normalize(args.phrase)
        WakeWordRules.error(phrase)?.let { return invoke.reject(it) }
        WakeWordService.updatePhrase(activity, phrase)
        if (WakeWordService.isRunning()) {
            sendAction(
                Intent(activity, WakeWordService::class.java)
                    .setAction(WakeWordService.ACTION_SET_PHRASE)
                    .putExtra(WakeWordService.EXTRA_PHRASE, phrase),
            )
        }
        invoke.resolve(WakeWordService.status(activity))
    }

    private fun sendAction(intent: Intent): Boolean = try {
        activity.startService(intent)
        true
    } catch (_: Exception) {
        false
    }

    fun post(event: String, payload: JSObject) {
        main.post {
            if (instance === this) trigger(event, payload)
        }
    }

    companion object {
        @Volatile private var instance: WakeWordPlugin? = null

        fun dispatch(event: String, payload: JSObject) {
            instance?.post(event, payload)
        }
    }
}
