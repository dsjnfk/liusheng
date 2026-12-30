package com.privatejournal.app

import android.content.Context
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean

data class ModelDownloadSource(
    val label: String,
    val archiveUrl: String? = null,
    val modelUrl: String? = null,
    val tokensUrl: String? = null,
)

data class OfflineModelSpec(
    val id: String,
    val name: String,
    val description: String,
    val modelType: String, // "sensevoice" or "paraformer"
    val sizeMB: Int,
    val sources: List<ModelDownloadSource>,
)

data class DownloadedModelFiles(
    val spec: OfflineModelSpec,
    val modelFile: File,
    val tokensFile: File,
)

/**
 * Manages private on-device Sherpa-ONNX ASR models under filesDir/asr-models (isolated from
 * journal backups). Downloads directly from China-accessible ModelScope CDN with automatic fallback.
 */
class AsrModelManager(private val context: Context) {

    companion object {
        val CATALOG: List<OfflineModelSpec> = listOf(
            OfflineModelSpec(
                id = "sensevoice-int8",
                name = "SenseVoice 多语种标点版",
                description = "推荐 · 中/英/粤/日/韩混说，自动加标点，识别极准",
                modelType = "sensevoice",
                sizeMB = 226,
                sources = listOf(
                    ModelDownloadSource(
                        label = "魔搭 ModelScope 国内源",
                        modelUrl = "https://www.modelscope.cn/models/Mr7Cat/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09/resolve/master/model.int8.onnx",
                        tokensUrl = "https://www.modelscope.cn/models/Mr7Cat/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09/resolve/master/tokens.txt",
                    ),
                    ModelDownloadSource(
                        label = "魔搭 ModelScope 备用源",
                        modelUrl = "https://www.modelscope.cn/models/fengge2024/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/master/model.int8.onnx",
                        tokensUrl = "https://www.modelscope.cn/models/fengge2024/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/master/tokens.txt",
                    ),
                    ModelDownloadSource(
                        label = "GitHub 官方源",
                        archiveUrl = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09.tar.bz2",
                    ),
                ),
            ),
            OfflineModelSpec(
                id = "paraformer-zh-small",
                name = "Paraformer 极轻量中文版",
                description = "仅 74 MB · 下载快、省内存，适合日常中文语音日记",
                modelType = "paraformer",
                sizeMB = 74,
                sources = listOf(
                    ModelDownloadSource(
                        label = "魔搭 ModelScope 国内源",
                        archiveUrl = "https://www.modelscope.cn/models/ZhaoChaoqun/sherpa-onnx-asr-models/resolve/master/sherpa-onnx-paraformer-zh-small-2024-03-09.tar.bz2",
                    ),
                    ModelDownloadSource(
                        label = "GitHub 官方源",
                        archiveUrl = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-paraformer-zh-small-2024-03-09.tar.bz2",
                    ),
                ),
            ),
        )
    }

    private val cancelled = AtomicBoolean(false)

    private fun rootDir(): File = File(context.filesDir, "asr-models").apply { mkdirs() }

    fun specFor(modelId: String): OfflineModelSpec =
        CATALOG.firstOrNull { it.id == modelId } ?: throw IOException("未知的离线语音模型：$modelId")

    fun modelDir(modelId: String): File = File(rootDir(), modelId)

    fun resolveInstalled(modelId: String): DownloadedModelFiles? {
        val spec = CATALOG.firstOrNull { it.id == modelId } ?: return null
        val dir = modelDir(modelId)
        val ready = File(dir, ".ready")
        val modelFile = File(dir, "model.int8.onnx")
        val tokensFile = File(dir, "tokens.txt")
        if (!ready.isFile || !modelFile.isFile || !tokensFile.isFile) return null
        if (modelFile.length() < 5L * 1024 * 1024 || tokensFile.length() < 512L) return null
        return DownloadedModelFiles(spec, modelFile, tokensFile)
    }

    fun installedBytes(modelId: String): Long {
        val installed = resolveInstalled(modelId) ?: return 0L
        return installed.modelFile.length() + installed.tokensFile.length()
    }

    fun cancelDownload() {
        cancelled.set(true)
    }

    fun deleteModel(modelId: String) {
        specFor(modelId)
        deleteTree(modelDir(modelId))
        deleteTree(File(rootDir(), "$modelId.tmp"))
    }

    fun downloadModel(
        modelId: String,
        onProgress: (percent: Int, downloadedBytes: Long, totalBytes: Long, stage: String) -> Unit,
    ): DownloadedModelFiles {
        val spec = specFor(modelId)
        cancelled.set(false)
        val stageDir = File(rootDir(), "$modelId.tmp")
        var lastError: Exception? = null

        for ((index, source) in spec.sources.withIndex()) {
            if (cancelled.get()) throw IOException("已取消下载")
            deleteTree(stageDir)
            stageDir.mkdirs()
            val prefix = if (index == 0) "" else "切换${source.label}，"
            try {
                if (source.archiveUrl != null) {
                    val archiveFile = File(stageDir, "bundle.tar.bz2")
                    downloadFile(source.archiveUrl, archiveFile) { done, total ->
                        val pct = if (total > 0) ((done * 85L) / total).toInt().coerceIn(1, 85) else 10
                        onProgress(pct, done, total, "${prefix}正在从${source.label}下载…")
                    }
                    checkCancelled()
                    onProgress(88, archiveFile.length(), archiveFile.length(), "下载完成，正在解压模型文件…")
                    extractModelFromTarBz2(archiveFile, stageDir)
                    archiveFile.delete()
                } else {
                    val tokensFile = File(stageDir, "tokens.txt")
                    val modelFile = File(stageDir, "model.int8.onnx")
                    onProgress(1, 0L, spec.sizeMB * 1024L * 1024L, "${prefix}正在从${source.label}连接…")
                    downloadFile(source.tokensUrl!!, tokensFile) { _, _ -> }
                    checkCancelled()
                    downloadFile(source.modelUrl!!, modelFile) { done, total ->
                        val pct = if (total > 0) ((done * 97L) / total).toInt().coerceIn(2, 97) else 10
                        onProgress(pct, done, total, "${prefix}正在从${source.label}下载…")
                    }
                }

                val modelFile = File(stageDir, "model.int8.onnx")
                val tokensFile = File(stageDir, "tokens.txt")
                if (!modelFile.isFile || modelFile.length() < 5L * 1024 * 1024 || !tokensFile.isFile) {
                    throw IOException("下载的模型文件不完整，请重试")
                }
                File(stageDir, ".ready").writeText(spec.id)

                val targetDir = modelDir(modelId)
                deleteTree(targetDir)
                if (!stageDir.renameTo(targetDir)) {
                    throw IOException("无法写入模型目录，请检查手机剩余空间")
                }
                val finalInstalled = resolveInstalled(modelId)
                    ?: throw IOException("模型校验失败")
                val finalSize = finalInstalled.modelFile.length() + finalInstalled.tokensFile.length()
                onProgress(100, finalSize, finalSize, "离线模型已就绪")
                return finalInstalled
            } catch (e: Exception) {
                deleteTree(stageDir)
                if (cancelled.get()) throw IOException("已取消下载")
                lastError = e
            }
        }
        throw IOException("模型下载失败：${lastError?.message ?: "网络不可用，请检查手机网络后重试"}")
    }

    private fun checkCancelled() {
        if (cancelled.get()) throw IOException("已取消下载")
    }

    private fun openWithRedirects(urlStr: String): HttpURLConnection {
        var current = urlStr
        repeat(8) {
            checkCancelled()
            val conn = (URL(current).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 30_000
                requestMethod = "GET"
                setRequestProperty("User-Agent", "LiushengJournal/2.1 Android")
                setRequestProperty("Accept", "*/*")
            }
            val code = conn.responseCode
            if (code in listOf(301, 302, 303, 307, 308)) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) throw IOException("下载地址重定向无效（HTTP $code）")
                current = URL(URL(current), loc).toString()
            } else if (code in 200..299) {
                return conn
            } else {
                conn.disconnect()
                throw IOException("下载服务器返回 HTTP $code")
            }
        }
        throw IOException("下载重定向次数过多")
    }

    private fun downloadFile(
        urlStr: String,
        dest: File,
        onProgress: (downloaded: Long, total: Long) -> Unit,
    ) {
        val conn = openWithRedirects(urlStr)
        try {
            val total = conn.contentLengthLong
            var downloaded = 0L
            var lastNotify = 0L
            BufferedInputStream(conn.inputStream, 65536).use { input ->
                FileOutputStream(dest).use { output ->
                    val buf = ByteArray(65536)
                    while (true) {
                        checkCancelled()
                        val n = input.read(buf)
                        if (n < 0) break
                        output.write(buf, 0, n)
                        downloaded += n
                        val now = System.currentTimeMillis()
                        if (now - lastNotify >= 220L || (total > 0 && downloaded >= total)) {
                            lastNotify = now
                            onProgress(downloaded, total)
                        }
                    }
                }
            }
            if (total > 0 && downloaded < total) {
                throw IOException("下载被中断（仅完成 ${downloaded / 1024 / 1024} MB / ${total / 1024 / 1024} MB）")
            }
        } finally {
            conn.disconnect()
        }
    }

    private fun extractModelFromTarBz2(archiveFile: File, targetDir: File) {
        var gotModel = false
        var gotTokens = false
        FileInputStream(archiveFile).use { fis ->
            BufferedInputStream(fis, 65536).use { bis ->
                BZip2CompressorInputStream(bis).use { bzis ->
                    TarArchiveInputStream(bzis).use { tis ->
                        while (true) {
                            checkCancelled()
                            val entry = tis.nextEntry ?: break
                            if (entry.isDirectory) continue
                            val baseName = File(entry.name).name
                            val destName = when {
                                baseName == "model.int8.onnx" -> "model.int8.onnx"
                                baseName == "model.onnx" && !gotModel -> "model.int8.onnx"
                                baseName == "tokens.txt" -> "tokens.txt"
                                else -> null
                            } ?: continue

                            FileOutputStream(File(targetDir, destName)).use { out ->
                                val buf = ByteArray(65536)
                                while (true) {
                                    checkCancelled()
                                    val n = tis.read(buf)
                                    if (n < 0) break
                                    out.write(buf, 0, n)
                                }
                            }
                            if (destName == "model.int8.onnx") gotModel = true
                            if (destName == "tokens.txt") gotTokens = true
                            if (gotModel && gotTokens) break
                        }
                    }
                }
            }
        }
        if (!gotModel || !gotTokens) throw IOException("压缩包中缺少模型权重或词表文件")
    }

    private fun deleteTree(file: File) {
        if (!file.exists()) return
        if (file.isDirectory) {
            file.listFiles()?.forEach { deleteTree(it) }
        }
        file.delete()
    }
}
