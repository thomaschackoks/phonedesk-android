package com.thomas.phonedesk

import android.annotation.SuppressLint
import android.content.Context
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.util.Size
import android.view.Surface
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.max

/**
 * Phone camera → H.264 → PC. Same packet format as the screen, but binary kind 4.
 * The PC rotates the picture by [onInfo]'s rotation (the camera sensor's orientation).
 */
class CameraStreamer(
    private val ctx: Context,
    private val front: Boolean,
    private val maxSize: Int,
    private val bitrate: Int,
    private val fps: Int,
    private val onInfo: (w: Int, h: Int, rotate: Int, mirror: Boolean) -> Unit,
    private val onFail: (String) -> Unit,
) {
    private val thread = HandlerThread("pd-camera").apply { start() }
    private val handler = Handler(thread.looper)
    private var device: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    private var codec: MediaCodec? = null
    private var surface: Surface? = null
    @Volatile private var running = false
    private var config: ByteArray? = null
    private var dropped = false

    @SuppressLint("MissingPermission")
    fun start() {
        running = true
        handler.post {
            try {
                val cm = ctx.getSystemService(CameraManager::class.java)
                val wanted = if (front) CameraCharacteristics.LENS_FACING_FRONT else CameraCharacteristics.LENS_FACING_BACK
                val id = cm.cameraIdList.firstOrNull { cm.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == wanted }
                    ?: cm.cameraIdList.first()
                val chars = cm.getCameraCharacteristics(id)
                val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
                val sizes: Array<Size> = map?.getOutputSizes(MediaCodec::class.java) ?: arrayOf(Size(1280, 720))
                val size = pickSize(sizes)
                val rotate = chars.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90
                startCodec(size.width, size.height)
                onInfo(size.width, size.height, rotate, front)
                cm.openCamera(id, object : CameraDevice.StateCallback() {
                    override fun onOpened(camera: CameraDevice) {
                        if (!running) { camera.close(); return }
                        device = camera
                        startSession(camera)
                    }
                    override fun onDisconnected(camera: CameraDevice) { camera.close(); fail("The camera was taken by another app.") }
                    override fun onError(camera: CameraDevice, error: Int) { camera.close(); fail("The camera couldn't start (error $error).") }
                }, handler)
            } catch (e: Exception) {
                fail(e.message ?: "The camera couldn't start.")
            }
        }
    }

    /** The biggest size that fits [maxSize] and that the encoder accepts (multiples of 16), near 16:9. */
    private fun pickSize(sizes: Array<Size>): Size {
        val ok = sizes.filter { max(it.width, it.height) <= maxSize && it.width % 16 == 0 && it.height % 16 == 0 }
        val pool = if (ok.isNotEmpty()) ok else sizes.toList()
        return pool.maxByOrNull { it.width * it.height - (abs(it.width.toDouble() / it.height - 16.0 / 9.0) * 100000).toInt() } ?: Size(1280, 720)
    }

    private fun startCodec(w: Int, h: Int) {
        val f = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, w, h)
        f.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
        f.setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
        f.setInteger(MediaFormat.KEY_FRAME_RATE, fps)
        f.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 5)
        if (Build.VERSION.SDK_INT >= 30) f.setInteger(MediaFormat.KEY_LOW_LATENCY, 1)
        val c = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        try {
            c.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        } catch (e: Exception) {
            c.reset()
            f.removeKey(MediaFormat.KEY_LOW_LATENCY)
            c.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        }
        surface = c.createInputSurface()
        c.start()
        codec = c
        Thread({ drain(c) }, "pd-camera-drain").start()
    }

    @Suppress("DEPRECATION")
    private fun startSession(camera: CameraDevice) {
        val s = surface ?: return
        camera.createCaptureSession(listOf(s), object : CameraCaptureSession.StateCallback() {
            override fun onConfigured(cs: CameraCaptureSession) {
                if (!running) { cs.close(); return }
                session = cs
                try {
                    val req = camera.createCaptureRequest(CameraDevice.TEMPLATE_RECORD)
                    req.addTarget(s)
                    cs.setRepeatingRequest(req.build(), null, handler)
                } catch (e: Exception) { fail(e.message ?: "The camera couldn't start.") }
            }
            override fun onConfigureFailed(cs: CameraCaptureSession) { fail("The camera couldn't start.") }
        }, handler)
    }

    private fun drain(c: MediaCodec) {
        val info = MediaCodec.BufferInfo()
        while (running && codec === c) {
            val idx = try { c.dequeueOutputBuffer(info, 20_000) } catch (e: Exception) { break }
            if (idx < 0) continue
            try {
                if (info.size > 0) {
                    val buf: ByteBuffer = c.getOutputBuffer(idx) ?: continue
                    buf.position(info.offset)
                    buf.limit(info.offset + info.size)
                    val data = ByteArray(info.size)
                    buf.get(data)
                    val isConfig = (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0
                    val isKey = (info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME) != 0
                    if (isConfig) { config = data; send(1, 0, data, false) }
                    else {
                        if (isKey) config?.let { send(1, 0, it, false) }
                        send(if (isKey) 2 else 0, info.presentationTimeUs, data, !isKey)
                    }
                }
            } finally {
                try { c.releaseOutputBuffer(idx, false) } catch (_: Exception) {}
            }
        }
    }

    private fun send(flags: Int, pts: Long, data: ByteArray, droppable: Boolean) {
        val out = ByteBuffer.allocate(10 + data.size).order(ByteOrder.BIG_ENDIAN)
        out.put(4.toByte()); out.put(flags.toByte()); out.putLong(pts); out.put(data)
        val ok = Link.sendBinary(out.array(), droppable)
        if (!ok && droppable && !dropped) { dropped = true; requestKeyFrame() }
        if (ok && (flags and 2) != 0) dropped = false
    }

    fun requestKeyFrame() {
        try { codec?.setParameters(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0) }) } catch (_: Exception) {}
    }

    private fun fail(msg: String) {
        if (!running) return
        stop()
        onFail(msg)
    }

    fun stop() {
        if (!running) return
        running = false
        handler.post {
            try { session?.close() } catch (_: Exception) {}
            try { device?.close() } catch (_: Exception) {}
            session = null; device = null
            val c = codec
            codec = null
            try { c?.stop() } catch (_: Exception) {}
            try { c?.release() } catch (_: Exception) {}
            try { surface?.release() } catch (_: Exception) {}
            surface = null
            thread.quitSafely()
        }
    }
}
