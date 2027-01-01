package com.ultron.phone

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.Image
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import app.tauri.plugin.JSObject
import java.io.ByteArrayOutputStream

/**
 * Explicit MediaProjection screen sharing. User consent is requested by
 * ScreenCaptureActivity for every session; this foreground service shows a
 * persistent indicator with Stop, mirrors the screen into an ImageReader, and
 * only encodes one transient frame when the frontend asks for it. Nothing is
 * stored and nothing is captured in the background.
 */
class ScreenCaptureService : Service() {
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var active = false
    private var mediaProjection: MediaProjection? = null
    private var projectionCallback: MediaProjection.Callback? = null
    private var virtualDisplay: VirtualDisplay? = null
    @Volatile private var imageReader: ImageReader? = null
    @Volatile private var frameWidth = 0
    @Volatile private var frameHeight = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        service = this
        createChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopSharing("")
                return START_NOT_STICKY
            }
            ACTION_START -> {
                if (intent == null) stopSharing("Screen sharing stopped.")
                else startSession(intent)
                return START_NOT_STICKY
            }
            else -> {
                if (!active) stopSharing("Screen sharing stopped.")
                return START_NOT_STICKY
            }
        }
    }

    private fun startSession(intent: Intent) {
        // ACTION_START is only dispatched with a consent result; anything else stops cleanly.
        startForegroundCompat()
        if (active) releaseProjection()
        active = false
        val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
        val data: Intent? = if (Build.VERSION.SDK_INT >= 33) {
            intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(EXTRA_RESULT_DATA) as? Intent
        }
        if (resultCode != Activity.RESULT_OK || data == null) {
            failAndStop("Screen sharing permission was not granted.")
            return
        }
        val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as? MediaProjectionManager
        if (manager == null) {
            failAndStop("This phone doesn't support screen capture.")
            return
        }
        val projection = try {
            manager.getMediaProjection(resultCode, data)
        } catch (e: Exception) {
            failAndStop("Android didn't return a screen sharing session: ${e.message ?: "unknown error"}")
            return
        }
        if (projection == null) {
            failAndStop("Android didn't return a screen sharing session.")
            return
        }
        mediaProjection = projection
        val callback = object : MediaProjection.Callback() {
            override fun onStop() {
                main.post {
                    if (active && mediaProjection === projection) stopSharing("Screen sharing was stopped by Android.")
                }
            }
        }
        projectionCallback = callback
        try {
            projection.registerCallback(callback, main)
        } catch (e: Exception) {
            failAndStop("Screen sharing couldn't start: ${e.message ?: "unknown error"}")
            return
        }
        val metrics = resources.displayMetrics
        val w = metrics.widthPixels.coerceAtLeast(1)
        val h = metrics.heightPixels.coerceAtLeast(1)
        try {
            val reader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
            imageReader = reader
            virtualDisplay = projection.createVirtualDisplay(
                "DexterScreen",
                w,
                h,
                metrics.densityDpi.coerceAtLeast(1),
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                reader.surface,
                null,
                main,
            )
        } catch (e: Exception) {
            failAndStop("Screen capture couldn't start: ${e.message ?: "unknown error"}")
            return
        }
        active = true
        frameWidth = w
        frameHeight = h
        setState(true, false, "")
        publish()
        updateNotification()
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val channel = NotificationChannel(CHANNEL_ID, "Screen sharing", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Shown while you have explicitly turned on screen sharing."
            }
            manager.createNotificationChannel(channel)
        }
    }

    private fun notification(): Notification {
        val open = PendingIntent.getActivity(
            this,
            2,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val stop = PendingIntent.getService(
            this,
            3,
            Intent(this, ScreenCaptureService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val text = if (active) "Frames are captured only when you ask." else "Waiting for Android's permission…"
        @Suppress("DEPRECATION")
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            Notification.Builder(this)
        }
        return builder
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setContentTitle("Screen sharing is on")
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
            startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } else {
            startForeground(NOTIFICATION_ID, n)
        }
    }

    private fun updateNotification() {
        if (!active) return
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(NOTIFICATION_ID, notification())
    }

    private fun releaseProjection() {
        val vd = virtualDisplay
        virtualDisplay = null
        runCatching { vd?.release() }
        val reader = imageReader
        imageReader = null
        runCatching { reader?.close() }
        val callback = projectionCallback
        projectionCallback = null
        val projection = mediaProjection
        mediaProjection = null
        if (projection != null) {
            if (callback != null) runCatching { projection.unregisterCallback(callback) }
            runCatching { projection.stop() }
        }
    }

    /** Encode one current frame to a transient JPEG data URL. Called only from ScreenPlugin.capture. */
    fun captureFrame(): CaptureResult {
        if (!active) return CaptureResult(false, "", 0, 0, false, "Screen sharing is off. Turn it on in Settings first.")
        val reader = imageReader ?: return CaptureResult(false, "", 0, 0, false, "Screen capture isn't ready yet.")
        val deadline = SystemClock.uptimeMillis() + 1_500L
        var image: Image? = null
        while (image == null && active && SystemClock.uptimeMillis() < deadline) {
            image = try {
                reader.acquireLatestImage()
            } catch (_: Exception) {
                null
            }
            if (image == null) SystemClock.sleep(50L)
        }
        val img = image ?: return CaptureResult(false, "", frameWidth, frameHeight, false, "No screen frame arrived yet. Wait a moment and try again.")
        try {
            val w = img.width
            val h = img.height
            if (w <= 0 || h <= 0) return CaptureResult(false, "", 0, 0, false, "The screen frame was empty.")
            val plane = img.planes[0]
            val buffer = plane.buffer
            val pixelStride = plane.pixelStride.coerceAtLeast(1)
            val rowStride = plane.rowStride
            val rowPadding = (rowStride - pixelStride * w).coerceAtLeast(0)
            val paddedWidth = w + rowPadding / pixelStride
            val raw = Bitmap.createBitmap(paddedWidth, h, Bitmap.Config.ARGB_8888)
            buffer.rewind()
            raw.copyPixelsFromBuffer(buffer)
            val cropped = Bitmap.createBitmap(raw, 0, 0, w, h)
            val (scaledW, scaledH) = ScreenRules.scaledSize(w, h)
            val scaled = if (scaledW != w || scaledH != h) Bitmap.createScaledBitmap(cropped, scaledW, scaledH, true) else cropped
            try {
                val pixels = IntArray(scaledW * scaledH)
                scaled.getPixels(pixels, 0, scaledW, 0, 0, scaledW, scaledH)
                if (ScreenRules.isBlank(pixels, scaledW, scaledH)) {
                    return CaptureResult(false, "", scaledW, scaledH, true, ScreenRules.blankMessage(scaledW, scaledH))
                }
                val out = ByteArrayOutputStream()
                if (!scaled.compress(Bitmap.CompressFormat.JPEG, 70, out)) {
                    return CaptureResult(false, "", scaledW, scaledH, false, "Couldn't encode the screen frame.")
                }
                val encoded = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
                return CaptureResult(true, "data:image/jpeg;base64,$encoded", scaledW, scaledH, false, "Captured the screen.")
            } finally {
                if (scaled !== cropped) scaled.recycle()
                if (cropped !== raw) cropped.recycle()
                raw.recycle()
            }
        } catch (e: Exception) {
            return CaptureResult(false, "", frameWidth, frameHeight, false, "Screen capture failed: ${e.message ?: "unknown error"}")
        } finally {
            runCatching { img.close() }
        }
    }

    private fun failAndStop(message: String) {
        active = false
        releaseProjection()
        setState(false, false, message)
        publish()
        stopForeground(true)
        stopSelf()
    }

    private fun stopSharing(message: String) {
        active = false
        releaseProjection()
        setState(false, false, message)
        publish()
        stopForeground(true)
        stopSelf()
    }

    private fun publish() {
        ScreenPlugin.dispatch("status", status())
    }

    override fun onDestroy() {
        active = false
        releaseProjection()
        if (service === this) service = null
        if (stateRunning || statePending) {
            setState(false, false, stateError)
            publish()
        }
        super.onDestroy()
    }

    data class CaptureResult(
        val ok: Boolean,
        val dataUrl: String,
        val width: Int,
        val height: Int,
        val blank: Boolean,
        val message: String,
    ) {
        fun toJson(): JSObject = JSObject().apply {
            put("ok", ok)
            put("dataUrl", dataUrl)
            put("width", width)
            put("height", height)
            put("blank", blank)
            put("message", message)
        }
    }

    companion object {
        const val ACTION_START = "com.ultron.phone.screen.START"
        const val ACTION_STOP = "com.ultron.phone.screen.STOP"
        const val EXTRA_RESULT_CODE = "resultCode"
        const val EXTRA_RESULT_DATA = "resultData"
        const val CHANNEL_ID = "dexter_screen"
        const val NOTIFICATION_ID = 4212

        private val lock = Any()

        @Volatile private var service: ScreenCaptureService? = null
        @Volatile private var stateRunning = false
        @Volatile private var statePending = false
        @Volatile private var stateError = ""

        private fun setState(running: Boolean, pending: Boolean, error: String) {
            synchronized(lock) {
                stateRunning = running
                statePending = pending
                stateError = error
            }
        }

        fun isRunning(): Boolean = stateRunning

        fun isPending(): Boolean = statePending

        fun status(): JSObject {
            val r: Boolean
            val p: Boolean
            val e: String
            synchronized(lock) {
                r = stateRunning
                p = statePending
                e = stateError
            }
            return JSObject().apply {
                put("sharing", r)
                put("pending", p)
                put("error", e)
            }
        }

        fun beginPending() {
            setState(false, true, "")
            ScreenPlugin.dispatch("status", status())
        }

        fun cancelPending(message: String) {
            val stillRunning = stateRunning
            setState(stillRunning, false, if (stillRunning) stateError else message)
            ScreenPlugin.dispatch("status", status())
        }

        fun capture(): CaptureResult {
            val current = service
            if (current == null || !stateRunning) {
                return CaptureResult(false, "", 0, 0, false, "Screen sharing is off. Turn it on in Settings first.")
            }
            return current.captureFrame()
        }
    }
}
