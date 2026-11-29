package com.thomas.phonedesk

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import kotlin.math.max

/**
 * Sound playing on the phone → PC, as raw 16-bit 48 kHz stereo PCM in 20 ms chunks.
 * Apps that opt out of capture (some streaming apps) stay silent; that's Android's rule.
 */
class AudioStreamer(private val projection: MediaProjection) {
    @Volatile private var running = false
    private var thread: Thread? = null
    private var record: AudioRecord? = null

    /** Needs the RECORD_AUDIO permission; returns false if it couldn't start. */
    @SuppressLint("MissingPermission")
    fun start(): Boolean {
        return try {
            val cfg = AudioPlaybackCaptureConfiguration.Builder(projection)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                .addMatchingUsage(AudioAttributes.USAGE_GAME)
                .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                .build()
            val fmt = AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(48000)
                .setChannelMask(AudioFormat.CHANNEL_IN_STEREO)
                .build()
            val min = AudioRecord.getMinBufferSize(48000, AudioFormat.CHANNEL_IN_STEREO, AudioFormat.ENCODING_PCM_16BIT)
            val rec = AudioRecord.Builder()
                .setAudioFormat(fmt)
                .setBufferSizeInBytes(max(min * 2, 3840 * 8))
                .setAudioPlaybackCaptureConfig(cfg)
                .build()
            if (rec.state != AudioRecord.STATE_INITIALIZED) { rec.release(); return false }
            record = rec
            running = true
            rec.startRecording()
            val t = Thread({
                val chunk = 3840 // 20 ms
                val buf = ByteArray(chunk)
                while (running) {
                    val n = rec.read(buf, 0, chunk)
                    if (n <= 0) continue
                    val out = ByteArray(n + 1)
                    out[0] = 2
                    System.arraycopy(buf, 0, out, 1, n)
                    Link.sendBinary(out, droppable = true)
                }
            }, "pd-audio")
            thread = t
            t.start()
            true
        } catch (e: Exception) {
            false
        }
    }

    fun stop() {
        running = false
        try { thread?.join(300) } catch (_: Exception) {}
        try { record?.stop() } catch (_: Exception) {}
        try { record?.release() } catch (_: Exception) {}
        record = null
    }
}
