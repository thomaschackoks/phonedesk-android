package com.thomas.phonedesk

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle

/**
 * Invisible screen that starts the camera for the PC.
 * Android only lets an app turn on the camera while it has a screen open, so this opens for a moment.
 */
class CameraActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) go()
        else requestPermissions(arrayOf(Manifest.permission.CAMERA), 5)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) go()
        else {
            Link.send(Link.msg("camera", "state" to "declined"))
            finish()
        }
    }

    private fun go() {
        val i = Intent(this, LinkService::class.java).setAction(LinkService.ACTION_CAMERA)
            .putExtras(intent)
        startForegroundService(i)
        finish()
        @Suppress("DEPRECATION")
        overridePendingTransition(0, 0)
    }
}
