package com.thomas.phonedesk

import android.content.Context
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.projection.MediaProjection
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.util.DisplayMetrics
import android.view.Display
import android.view.Surface
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Screen → H.264 → PC.
 * Uses one VirtualDisplay for the whole session (Android 14+ allows only one per permission);
 * when the phone rotates, the encoder is rebuilt and the display is resized onto it.
 */
class ScreenStreamer(
    private val ctx: Context,
    private val projection: MediaProjection,
    private val onSize: (Int, Int) -> Unit,
) {
    var maxSize = 1600
    var bitrate = 8_000_000
    var fps = 60

    private val thread = HandlerThread("pd-video").apply { start() }
    private val handler = Handler(thread.looper)
    private var codec: MediaCodec? = null
    private var inputSurface: Surface? = null
    private var display: VirtualDisplay? = null
    @Volatile private var running = false
    private var drain: Thread? = null
    private var curW = 0
    private var curH = 0
    private var config: ByteArray? = null

    private val dm = ctx.getSystemService(DisplayManager::class.java)
    private val displayListener = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(displayId: Int) {}
        override fun onDisplayRemoved(displayId: Int) {}
        override fun onDisplayChanged(displayId: Int) {
            if (displayId != Display.DEFAULT_DISPLAY || !running) return
            val (w, h, _) = targetSize()
            if (w != curW || h != curH) handler.post { reconfigure() }
        }
    }

    private fun targetSize(): Triple<Int, Int, Int> {
        val d = dm.getDisplay(Display.DEFAULT_DISPLAY)
        val m = DisplayMetrics()
        @Suppress("DEPRECATION") d.getRealMetrics(m)
        var w = m.widthPixels
        var h = m.heightPixels
        val big = max(w, h)
        if (maxSize in 1 until big) {
            val k = maxSize.toDouble() / big
            w = (w * k).roundToInt()
            h = (h * k).roundToInt()
        }
        // Encoders want sizes divisible by 16.
        w = max(16, w / 16 * 16)
        h = max(16, h / 16 * 16)
        return Triple(w, h, m.densityDpi)
    }

    fun start() {
        running = true
        handler.post {
            val (w, h, dpi) = targetSize()
            startCodec(w, h)
            display = projection.createVirtualDisplay(
                "PhoneDesk", w, h, dpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, inputSurface, null, handler
            )
            dm.registerDisplayListener(displayListener, handler)
        }
    }

    private fun format(w: Int, h: Int, lowLatency: Boolean): MediaFormat {
        val f = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, w, h)
        f.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
        f.setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
        f.setInteger(MediaFormat.KEY_FRAME_RATE, fps)
        f.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 10)
        // Keep sending frames when the screen is still, so the PC never shows a stale picture.
        f.setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, 100_000L)
        if (lowLatency && Build.VERSION.SDK_INT >= 30) f.setInteger(MediaFormat.KEY_LOW_LATENCY, 1)
        return f
    }

    private fun startCodec(w: Int, h: Int) {
        val c = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        try {
            c.configure(format(w, h, true), null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        } catch (e: Exception) {
            c.reset()
            c.configure(format(w, h, false), null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        }
        inputSurface = c.createInputSurface()
        c.start()
        codec = c
        curW = w
        curH = h
        config = null
        onSize(w, h)
        val t = Thread({ drainLoop(c) }, "pd-drain")
        drain = t
        t.start()
    }

    private fun stopCodec() {
        val c = codec ?: return
        codec = null
        val t = drain
        drain = null
        try { c.signalEndOfInputStream() } catch (_: Exception) {}
        try { t?.join(500) } catch (_: Exception) {}
        try { c.stop() } catch (_: Exception) {}
        try { c.release() } catch (_: Exception) {}
        try { inputSurface?.release() } catch (_: Exception) {}
        inputSurface = null
    }

    private fun reconfigure() {
        if (!running) return
        val (w, h, dpi) = targetSize()
        display?.surface = null
        stopCodec()
        startCodec(w, h)
        display?.resize(w, h, dpi)
        display?.surface = inputSurface
    }

    private fun drainLoop(c: MediaCodec) {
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
                    if (isConfig) {
                        config = data
                        send(1, 0, data, droppable = false)
                    } else {
                        // Re-send SPS/PPS with every key frame so a viewer that joins late can start.
                        if (isKey) config?.let { send(1, 0, it, droppable = false) }
                        send(if (isKey) 2 else 0, info.presentationTimeUs, data, droppable = !isKey)
                    }
                }
            } finally {
                try { c.releaseOutputBuffer(idx, false) } catch (_: Exception) {}
            }
            if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break
        }
    }

    private var dropped = false

    private fun send(flags: Int, pts: Long, data: ByteArray, droppable: Boolean) {
        val out = ByteBuffer.allocate(10 + data.size).order(ByteOrder.BIG_ENDIAN)
        out.put(1.toByte())
        out.put(flags.toByte())
        out.putLong(pts)
        out.put(data)
        val ok = Link.sendBinary(out.array(), droppable)
        // After dropping frames the picture is broken until the next key frame, so ask for one now.
        if (!ok && droppable && !dropped) { dropped = true; requestKeyFrame() }
        if (ok && (flags and 2) != 0) dropped = false
    }

    fun requestKeyFrame() {
        val c = codec ?: return
        try {
            c.setParameters(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0) })
        } catch (_: Exception) {}
    }

    fun stop() {
        if (!running) return
        running = false
        handler.post {
            try { dm.unregisterDisplayListener(displayListener) } catch (_: Exception) {}
            stopCodec()
            try { display?.release() } catch (_: Exception) {}
            display = null
            thread.quitSafely()
        }
    }
}
