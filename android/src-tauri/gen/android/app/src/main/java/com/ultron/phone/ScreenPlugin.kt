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
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.util.concurrent.Executors

/**
 * Explicit MediaProjection screen sharing bridge: start launches the consent
 * Activity, stop ends the foreground service, status reports real state, and
 * capture encodes one on-demand frame (never stored).
 */
@TauriPlugin(
    permissions = [Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications")]
)
class ScreenPlugin(private val activity: Activity) : Plugin(activity) {
    private val main = Handler(Looper.getMainLooper())
    private val work = Executors.newSingleThreadExecutor()

    override fun load(webView: WebView) {
        instance = this
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        work.shutdownNow()
        super.onDestroy()
    }

    @Command
    fun start(invoke: Invoke) {
        if (ScreenCaptureService.isRunning() || ScreenCaptureService.isPending()) {
            invoke.resolve(ScreenCaptureService.status())
            return
        }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", invoke, "notificationsAnswered")
            return
        }
        beginStart(invoke)
    }

    @PermissionCallback
    private fun notificationsAnswered(invoke: Invoke) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            invoke.reject("Notification permission denied. Screen sharing needs its visible Stop notification.")
            return
        }
        beginStart(invoke)
    }

    private fun beginStart(invoke: Invoke) {
        if (ScreenCaptureService.isRunning() || ScreenCaptureService.isPending()) {
            invoke.resolve(ScreenCaptureService.status())
            return
        }
        ScreenCaptureService.beginPending()
        try {
            activity.startActivity(
                Intent(activity, ScreenCaptureActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS),
            )
        } catch (e: Exception) {
            ScreenCaptureService.cancelPending("Screen sharing couldn't open Android's permission prompt: ${e.message ?: "unknown error"}")
        }
        invoke.resolve(ScreenCaptureService.status())
    }

    @Command
    fun stop(invoke: Invoke) {
        if (ScreenCaptureService.isRunning()) {
            try {
                activity.startService(
                    Intent(activity, ScreenCaptureService::class.java).setAction(ScreenCaptureService.ACTION_STOP),
                )
            } catch (_: Exception) {
                activity.stopService(Intent(activity, ScreenCaptureService::class.java))
            }
        } else if (ScreenCaptureService.isPending()) {
            ScreenCaptureService.cancelPending("")
        }
        invoke.resolve(ScreenCaptureService.status())
    }

    @Command
    fun status(invoke: Invoke) {
        invoke.resolve(ScreenCaptureService.status())
    }

    @Command
    fun capture(invoke: Invoke) {
        work.execute {
            try {
                invoke.resolve(ScreenCaptureService.capture().toJson())
            } catch (e: Exception) {
                invoke.resolve(
                    ScreenCaptureService.CaptureResult(
                        false,
                        "",
                        0,
                        0,
                        false,
                        "Screen capture failed: ${e.message ?: "unknown error"}",
                    ).toJson(),
                )
            }
        }
    }

    fun post(event: String, payload: JSObject) {
        main.post {
            if (instance === this) trigger(event, payload)
        }
    }

    companion object {
        @Volatile private var instance: ScreenPlugin? = null

        fun dispatch(event: String, payload: JSObject) {
            instance?.post(event, payload)
        }
    }
}
