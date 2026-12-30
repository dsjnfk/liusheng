package com.privatejournal.app

import android.util.Base64
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineParaformerModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineSenseVoiceModelConfig
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference

/**
 * Capacitor plugin providing 100% on-device offline speech-to-text via Sherpa-ONNX.
 * Models live in filesDir/asr-models and are downloaded once from China-direct ModelScope CDN.
 */
@CapacitorPlugin(name = "LocalAsr")
class LocalAsrPlugin : Plugin() {

    private lateinit var models: AsrModelManager
    private val dlExecutor = Executors.newSingleThreadExecutor()
    private val asrExecutor = Executors.newSingleThreadExecutor()
    private val activeDownloadId = AtomicReference<String?>(null)

    private var cachedKey: String? = null
    private var cachedRecognizer: OfflineRecognizer? = null

    private val tagRegex = Regex("<\\|[^|]+\\|>")

    override fun load() {
        models = AsrModelManager(context)
    }

    override fun handleOnDestroy() {
        models.cancelDownload()
        asrExecutor.execute { releaseRecognizer() }
        dlExecutor.shutdownNow()
        asrExecutor.shutdown()
        super.handleOnDestroy()
    }

    @PluginMethod
    fun listModels(call: PluginCall) {
        try {
            val downloadingId = activeDownloadId.get()
            val arr = JSArray()
            for (spec in AsrModelManager.CATALOG) {
                val installed = models.resolveInstalled(spec.id) != null
                val item = JSObject()
                item.put("id", spec.id)
                item.put("name", spec.name)
                item.put("description", spec.description)
                item.put("sizeMB", spec.sizeMB)
                item.put("downloaded", installed)
                item.put("diskBytes", if (installed) models.installedBytes(spec.id) else 0L)
                item.put("downloading", downloadingId == spec.id)
                arr.put(item)
            }
            val res = JSObject()
            res.put("models", arr)
            call.resolve(res)
        } catch (e: Exception) {
            call.reject("读取离线语音模型列表失败：${e.message}")
        }
    }

    @PluginMethod
    fun downloadModel(call: PluginCall) {
        val modelId = call.getString("modelId") ?: "sensevoice-int8"
        if (!activeDownloadId.compareAndSet(null, modelId)) {
            call.reject("已有模型正在下载，请等待完成或先取消")
            return
        }
        dlExecutor.execute {
            try {
                val installed = models.downloadModel(modelId) { percent, done, total, stage ->
                    val ev = JSObject()
                    ev.put("modelId", modelId)
                    ev.put("percent", percent)
                    ev.put("downloadedBytes", done)
                    ev.put("totalBytes", total)
                    ev.put("stage", stage)
                    notifyListeners("downloadProgress", ev)
                }
                val res = JSObject()
                res.put("modelId", installed.spec.id)
                res.put("diskBytes", installed.modelFile.length() + installed.tokensFile.length())
                call.resolve(res)
            } catch (e: Exception) {
                call.reject(e.message ?: "模型下载失败")
            } finally {
                activeDownloadId.set(null)
            }
        }
    }

    @PluginMethod
    fun cancelDownload(call: PluginCall) {
        models.cancelDownload()
        call.resolve()
    }

    @PluginMethod
    fun deleteModel(call: PluginCall) {
        val modelId = call.getString("modelId")
        if (modelId.isNullOrBlank()) {
            call.reject("缺少模型编号")
            return
        }
        if (activeDownloadId.get() == modelId) {
            models.cancelDownload()
        }
        asrExecutor.execute {
            try {
                if (cachedKey?.startsWith("$modelId:") == true) {
                    releaseRecognizer()
                }
                models.deleteModel(modelId)
                call.resolve()
            } catch (e: Exception) {
                call.reject("删除模型失败：${e.message}")
            }
        }
    }

    @PluginMethod
    fun transcribeMedia(call: PluginCall) {
        val mediaId = call.getString("mediaId") ?: ""
        val modelId = call.getString("modelId") ?: "sensevoice-int8"
        val language = call.getString("language") ?: "auto"
        if (!mediaId.matches(Regex("[a-f0-9-]{36}"))) {
            call.reject("无效的音频编号")
            return
        }
        asrExecutor.execute {
            try {
                val file = resolveMediaFile(mediaId)
                val samples = AudioDecoder.decodeTo16kMono(file)
                val result = runOfflineAsr(samples, modelId, language)
                call.resolve(result)
            } catch (e: Exception) {
                call.reject(e.message ?: "离线语音识别失败")
            }
        }
    }

    @PluginMethod
    fun transcribePcm(call: PluginCall) {
        val base64 = call.getString("data") ?: ""
        val sampleRate = call.getInt("sampleRate", 16000) ?: 16000
        val modelId = call.getString("modelId") ?: "sensevoice-int8"
        val language = call.getString("language") ?: "auto"
        if (base64.isBlank()) {
            call.reject("音频数据为空")
            return
        }
        asrExecutor.execute {
            try {
                val rawBytes = Base64.decode(base64, Base64.DEFAULT)
                val rawFloat = AudioDecoder.pcm16ToFloat(rawBytes)
                val samples = AudioDecoder.resampleLinear(rawFloat, sampleRate, 16000)
                val result = runOfflineAsr(samples, modelId, language)
                call.resolve(result)
            } catch (e: Exception) {
                call.reject(e.message ?: "离线语音识别失败")
            }
        }
    }

    private fun resolveMediaFile(mediaId: String): File {
        val dbFile = context.getDatabasePath("reading-journal.db")
        val gen = if (dbFile.isFile) {
            var db: android.database.sqlite.SQLiteDatabase? = null
            try {
                db = android.database.sqlite.SQLiteDatabase.openDatabase(
                    dbFile.absolutePath,
                    null,
                    android.database.sqlite.SQLiteDatabase.OPEN_READONLY,
                )
                db.rawQuery("SELECT v FROM config WHERE k='generation'", null).use { c ->
                    if (c.moveToFirst()) c.getString(0) else "default"
                }
            } catch (_: Exception) {
                "default"
            } finally {
                db?.close()
            }
        } else {
            "default"
        }
        val safeGen = if (gen == "default" || gen.matches(Regex("[a-f0-9-]{36}"))) gen else "default"
        val file = File(File(context.filesDir, "journal-generations/$safeGen/media"), mediaId)
        if (!file.isFile) throw IOException("未在本机找到对应录音文件")
        return file
    }

    private fun runOfflineAsr(samples: FloatArray, modelId: String, language: String): JSObject {
        val installed = models.resolveInstalled(modelId)
            ?: throw IOException("MODEL_NOT_INSTALLED:$modelId")
        val startedAt = System.currentTimeMillis()
        val recognizer = getOrCreateRecognizer(installed, language)
        val chunks = AudioDecoder.splitIntoChunks(samples, 16000, 25)
        val pieces = ArrayList<String>(chunks.size)
        for (chunk in chunks) {
            if (chunk.size < 1600) continue
            val stream = recognizer.createStream()
            stream.use {
                it.acceptWaveform(chunk, 16000)
                recognizer.decode(it)
                val raw = recognizer.getResult(it).text
                val cleaned = tagRegex.replace(raw, "").trim()
                if (cleaned.isNotEmpty()) pieces.add(cleaned)
            }
        }
        val joined = pieces.joinToString(if (installed.spec.modelType == "sensevoice") "" else " ").trim()
        val elapsedMs = System.currentTimeMillis() - startedAt
        val out = JSObject()
        out.put("text", joined)
        out.put("modelId", installed.spec.id)
        out.put("elapsedMs", elapsedMs)
        return out
    }

    private fun getOrCreateRecognizer(
        installed: DownloadedModelFiles,
        language: String,
    ): OfflineRecognizer {
        val normLang = mapSenseVoiceLang(language)
        val key = "${installed.spec.id}:$normLang"
        val existing = cachedRecognizer
        if (existing != null && cachedKey == key) return existing

        releaseRecognizer()
        val threads = (Runtime.getRuntime().availableProcessors() / 2).coerceIn(2, 4)
        val modelConfig = when (installed.spec.modelType) {
            "sensevoice" -> OfflineModelConfig(
                senseVoice = OfflineSenseVoiceModelConfig(
                    model = installed.modelFile.absolutePath,
                    language = normLang,
                    useInverseTextNormalization = true,
                ),
                tokens = installed.tokensFile.absolutePath,
                numThreads = threads,
                provider = "cpu",
                debug = false,
            )
            "paraformer" -> OfflineModelConfig(
                paraformer = OfflineParaformerModelConfig(
                    model = installed.modelFile.absolutePath,
                ),
                tokens = installed.tokensFile.absolutePath,
                modelType = "paraformer",
                numThreads = threads,
                provider = "cpu",
                debug = false,
            )
            else -> throw IOException("不支持的离线模型类型：${installed.spec.modelType}")
        }

        val config = OfflineRecognizerConfig(
            featConfig = FeatureConfig(sampleRate = 16000, featureDim = 80),
            modelConfig = modelConfig,
            decodingMethod = "greedy_search",
        )
        val created = OfflineRecognizer(null, config)
        cachedRecognizer = created
        cachedKey = key
        return created
    }

    private fun mapSenseVoiceLang(code: String): String = when {
        code.equals("auto", ignoreCase = true) || code.isBlank() -> "auto"
        code.startsWith("zh-HK", ignoreCase = true) || code.equals("yue", ignoreCase = true) -> "yue"
        code.startsWith("zh", ignoreCase = true) -> "auto" // Allow natural Chinese + English reading quotes
        code.startsWith("en", ignoreCase = true) -> "en"
        code.startsWith("ja", ignoreCase = true) -> "ja"
        code.startsWith("ko", ignoreCase = true) -> "ko"
        else -> "auto"
    }

    private fun releaseRecognizer() {
        cachedRecognizer?.release()
        cachedRecognizer = null
        cachedKey = null
    }
}
