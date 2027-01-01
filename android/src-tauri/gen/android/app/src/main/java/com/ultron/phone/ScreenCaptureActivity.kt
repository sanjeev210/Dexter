package com.ultron.phone

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle

/**
 * Asks Android's MediaProjection consent dialog for one screen sharing session.
 * It is launched by ScreenPlugin.start while the app is in front; consent is
 * never remembered or reused. On approval it hands the result to
 * ScreenCaptureService and finishes, so the service owns the foreground notification.
 */
class ScreenCaptureActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) {
            finish()
            return
        }
        val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as? MediaProjectionManager
        if (manager == null) {
            ScreenCaptureService.cancelPending("This phone doesn't support screen capture.")
            finish()
            return
        }
        try {
            @Suppress("DEPRECATION")
            startActivityForResult(manager.createScreenCaptureIntent(), REQUEST_CONSENT)
        } catch (_: Exception) {
            ScreenCaptureService.cancelPending("Screen sharing couldn't open Android's permission prompt.")
            finish()
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQUEST_CONSENT) return
        if (resultCode == RESULT_OK && data != null) {
            val intent = Intent(this, ScreenCaptureService::class.java)
                .setAction(ScreenCaptureService.ACTION_START)
                .putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, resultCode)
                .putExtra(ScreenCaptureService.EXTRA_RESULT_DATA, data)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(intent)
                else startService(intent)
            } catch (e: Exception) {
                ScreenCaptureService.cancelPending("Screen sharing couldn't start: ${e.message ?: "unknown error"}")
            }
        } else {
            ScreenCaptureService.cancelPending("Screen sharing permission was not granted.")
        }
        finish()
    }

    companion object {
        const val REQUEST_CONSENT = 4213
    }
}
