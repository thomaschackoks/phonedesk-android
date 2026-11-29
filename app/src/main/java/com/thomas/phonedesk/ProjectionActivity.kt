package com.thomas.phonedesk

import android.app.Activity
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Bundle

/**
 * Invisible screen that shows Android's "Start recording / casting?" prompt.
 * Android requires this every session; the answer is handed to LinkService.
 */
class ProjectionActivity : Activity() {
    companion object {
        const val EXTRA_VIDEO = "video"
        const val EXTRA_AUDIO = "audio"
        private const val REQ = 41
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val mpm = getSystemService(MediaProjectionManager::class.java)
        @Suppress("DEPRECATION")
        startActivityForResult(mpm.createScreenCaptureIntent(), REQ)
    }

    @Deprecated("Activity result API")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        val i = Intent(this, LinkService::class.java).setAction(LinkService.ACTION_PROJECTION)
            .putExtra("resultCode", resultCode)
            .putExtra(EXTRA_VIDEO, intent.getBooleanExtra(EXTRA_VIDEO, true))
            .putExtra(EXTRA_AUDIO, intent.getBooleanExtra(EXTRA_AUDIO, true))
        if (data != null) i.putExtra("data", data)
        startForegroundService(i)
        finish()
        overridePendingTransition(0, 0)
    }
}
