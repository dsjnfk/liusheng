package com.privatejournal.app

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.min

/**
 * Decodes Android audio files (WebM/Opus, M4A/AAC, MP3, OGG, WAV, FLAC) into 16 kHz mono float PCM
 * normalized to [-1, 1], and splits long recordings at low-energy silence valleys for offline ASR.
 */
object AudioDecoder {
    private const val TARGET_RATE = 16000
    private const val MAX_SAMPLES = TARGET_RATE * 60 * 35 // Guard against >35 min OOM

    fun decodeTo16kMono(file: File): FloatArray {
        if (!file.isFile || file.length() == 0L) throw IOException("音频文件不存在或为空")
        tryReadWav(file)?.let { return it }
        return decodeViaMediaCodec(file)
    }

    fun pcm16ToFloat(pcmBytes: ByteArray): FloatArray {
        val count = pcmBytes.size / 2
        val out = FloatArray(count)
        val bb = ByteBuffer.wrap(pcmBytes).order(ByteOrder.LITTLE_ENDIAN)
        for (i in 0 until count) {
            out[i] = bb.short / 32768f
        }
        return out
    }

    fun resampleLinear(input: FloatArray, srcRate: Int, dstRate: Int = TARGET_RATE): FloatArray {
        if (input.isEmpty() || srcRate <= 0 || srcRate == dstRate) return input
        val ratio = srcRate.toDouble() / dstRate.toDouble()
        val outLen = min(MAX_SAMPLES, maxOf(1, (input.size / ratio).toInt()))
        val out = FloatArray(outLen)
        val last = input.size - 1
        for (i in 0 until outLen) {
            val pos = i * ratio
            val idx = pos.toInt().coerceAtMost(last)
            val next = min(idx + 1, last)
            val frac = (pos - idx).toFloat()
            out[i] = input[idx] * (1f - frac) + input[next] * frac
        }
        return out
    }

    /** Split long audio (>25 s) at the quietest 100 ms valley between 18 s and 25 s. */
    fun splitIntoChunks(
        samples: FloatArray,
        sampleRate: Int = TARGET_RATE,
        maxSeconds: Int = 25,
    ): List<FloatArray> {
        val maxLen = sampleRate * maxSeconds
        if (samples.size <= maxLen) return listOf(samples)
        val minCut = sampleRate * 18
        val win = sampleRate / 10 // 100 ms window
        val chunks = ArrayList<FloatArray>()
        var offset = 0
        while (offset < samples.size) {
            val remain = samples.size - offset
            if (remain <= maxLen) {
                chunks.add(samples.copyOfRange(offset, samples.size))
                break
            }
            val searchStart = offset + minCut
            val searchEnd = min(offset + maxLen, samples.size - win)
            var bestCut = offset + maxLen
            var bestEnergy = Double.MAX_VALUE
            var pos = searchStart
            while (pos < searchEnd) {
                var energy = 0.0
                for (j in 0 until win) {
                    val v = samples[pos + j]
                    energy += abs(v)
                }
                if (energy < bestEnergy) {
                    bestEnergy = energy
                    bestCut = pos + win / 2
                }
                pos += win / 2
            }
            chunks.add(samples.copyOfRange(offset, bestCut))
            offset = bestCut
        }
        return chunks
    }

    private fun tryReadWav(file: File): FloatArray? {
        if (file.length() < 44) return null
        RandomAccessFile(file, "r").use { raf ->
            val header = ByteArray(12)
            raf.readFully(header)
            if (String(header, 0, 4) != "RIFF" || String(header, 8, 4) != "WAVE") return null

            var channels = 1
            var sampleRate = TARGET_RATE
            var bitsPerSample = 16
            var audioFormat = 1
            var dataBytes: ByteArray? = null

            val chunkHdr = ByteArray(8)
            while (raf.filePointer + 8 <= raf.length()) {
                raf.readFully(chunkHdr)
                val id = String(chunkHdr, 0, 4)
                val size = ByteBuffer.wrap(chunkHdr, 4, 4).order(ByteOrder.LITTLE_ENDIAN).int
                if (size < 0 || raf.filePointer + size > raf.length()) break
                when (id) {
                    "fmt " -> {
                        val fmt = ByteArray(min(size, 40))
                        raf.readFully(fmt)
                        if (size > fmt.size) raf.skipBytes(size - fmt.size)
                        val bb = ByteBuffer.wrap(fmt).order(ByteOrder.LITTLE_ENDIAN)
                        audioFormat = bb.short.toInt() and 0xFFFF
                        channels = bb.short.toInt() and 0xFFFF
                        sampleRate = bb.int
                        bb.int // byteRate
                        bb.short // blockAlign
                        bitsPerSample = bb.short.toInt() and 0xFFFF
                    }
                    "data" -> {
                        if (audioFormat != 1 || bitsPerSample != 16 || channels < 1) return null
                        val maxBytes = min(size.toLong(), MAX_SAMPLES.toLong() * channels * 2).toInt()
                        dataBytes = ByteArray(maxBytes)
                        raf.readFully(dataBytes)
                        break
                    }
                    else -> raf.skipBytes(size + (size and 1))
                }
            }
            val raw = dataBytes ?: return null
            val frames = raw.size / (2 * channels)
            val mono = FloatArray(frames)
            val bb = ByteBuffer.wrap(raw).order(ByteOrder.LITTLE_ENDIAN)
            for (i in 0 until frames) {
                var sum = 0f
                for (c in 0 until channels) sum += bb.short / 32768f
                mono[i] = sum / channels
            }
            return resampleLinear(mono, sampleRate, TARGET_RATE)
        }
    }

    private fun decodeViaMediaCodec(file: File): FloatArray {
        val extractor = MediaExtractor()
        var codec: MediaCodec? = null
        try {
            extractor.setDataSource(file.absolutePath)
            var trackIndex = -1
            var format: MediaFormat? = null
            for (i in 0 until extractor.trackCount) {
                val f = extractor.getTrackFormat(i)
                val mime = f.getString(MediaFormat.KEY_MIME) ?: continue
                if (mime.startsWith("audio/")) {
                    trackIndex = i
                    format = f
                    break
                }
            }
            if (trackIndex < 0 || format == null) throw IOException("未找到有效音频轨道")
            extractor.selectTrack(trackIndex)

            val mime = format.getString(MediaFormat.KEY_MIME)!!
            var sampleRate = if (format.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            } else {
                TARGET_RATE
            }
            var channels = if (format.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            } else {
                1
            }
            var pcmEncoding = AudioFormat.ENCODING_PCM_16BIT

            codec = MediaCodec.createDecoderByType(mime)
            codec.configure(format, null, null, 0)
            codec.start()

            var buf = FloatArray(sampleRate * 4)
            var count = 0
            val info = MediaCodec.BufferInfo()
            var inputDone = false
            var outputDone = false
            val maxRawSamples = min(MAX_SAMPLES * 3, 120_000_000)

            while (!outputDone) {
                if (!inputDone) {
                    val inIdx = codec.dequeueInputBuffer(10_000)
                    if (inIdx >= 0) {
                        val inBuf = codec.getInputBuffer(inIdx)!!
                        val read = extractor.readSampleData(inBuf, 0)
                        if (read < 0) {
                            codec.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            inputDone = true
                        } else {
                            codec.queueInputBuffer(inIdx, 0, read, extractor.sampleTime, 0)
                            extractor.advance()
                        }
                    }
                }

                val outIdx = codec.dequeueOutputBuffer(info, 10_000)
                when {
                    outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        val outFmt = codec.outputFormat
                        if (outFmt.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                            sampleRate = outFmt.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                        }
                        if (outFmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                            channels = outFmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                        }
                        if (outFmt.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
                            pcmEncoding = outFmt.getInteger(MediaFormat.KEY_PCM_ENCODING)
                        }
                    }
                    outIdx >= 0 -> {
                        val outBuf = codec.getOutputBuffer(outIdx)
                        if (outBuf != null && info.size > 0) {
                            outBuf.position(info.offset)
                            outBuf.limit(info.offset + info.size)
                            val chunk = ByteArray(info.size)
                            outBuf.get(chunk)
                            val bb = ByteBuffer.wrap(chunk).order(ByteOrder.LITTLE_ENDIAN)
                            val safeChannels = maxOf(1, channels)
                            val frames = if (pcmEncoding == AudioFormat.ENCODING_PCM_FLOAT) {
                                info.size / (4 * safeChannels)
                            } else {
                                info.size / (2 * safeChannels)
                            }
                            if (count + frames > buf.size && count < maxRawSamples) {
                                val nextCap = min(maxRawSamples, maxOf(buf.size * 2, count + frames))
                                buf = buf.copyOf(nextCap)
                            }
                            for (fIdx in 0 until frames) {
                                if (count >= buf.size) break
                                var sum = 0f
                                if (pcmEncoding == AudioFormat.ENCODING_PCM_FLOAT) {
                                    for (c in 0 until safeChannels) sum += bb.float
                                } else {
                                    for (c in 0 until safeChannels) sum += bb.short / 32768f
                                }
                                buf[count++] = sum / safeChannels
                            }
                        }
                        codec.releaseOutputBuffer(outIdx, false)
                        if ((info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                            outputDone = true
                        }
                    }
                }
            }

            if (count == 0) throw IOException("音频解码结果为空")
            return resampleLinear(buf.copyOf(count), sampleRate, TARGET_RATE)
        } finally {
            try {
                codec?.stop()
            } catch (_: Exception) {
            }
            try {
                codec?.release()
            } catch (_: Exception) {
            }
            try {
                extractor.release()
            } catch (_: Exception) {
            }
        }
    }
}
