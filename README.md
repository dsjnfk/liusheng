# 留声 V3 (`v3_native_offline_asr` / 发布版本 `v2.1.0`) — 手机原生离线语音转文字版

本目录基于 `v2_voice_transcript` 独立隔离演进（保留 V2 原目录不被修改），在 Android 端原生集成 **Sherpa-ONNX C++/JNI 离线语音识别引擎**，支持在手机 App 内**国内直连（魔搭 ModelScope）一键下载本地语音模型**，下载一次后**永久完全离线秒级转文字**，且支持继续一键多语言翻译。

---

## 一、环境配置与依赖解析 (Environment & Dependencies)

### 1. 依赖与配置文件位置
- **工作区配置**：`package.json`、`apps/web/package.json`、`apps/web/vite.config.ts`
- **Android 原生工程配置**：
  - `apps/web/android/build.gradle`（启用 `org.jetbrains.kotlin:kotlin-gradle-plugin:2.1.20`）
  - `apps/web/android/app/build.gradle`（集成 `sherpa-onnx.aar`、`commons-compress:1.27.1`、`core-ktx:1.15.0`，限定 `abiFilters 'arm64-v8a', 'armeabi-v7a'` 瘦身 APK）
  - `apps/web/android/gradle.properties`（JVM 堆提升至 `-Xmx3072m`）
- **原生引擎拉取脚本**：`scripts/fetch-sherpa-aar.mjs`（自动下载 `sherpa-onnx-static-link-onnxruntime-2.0.4.aar` 至 `apps/web/android/app/libs/sherpa-onnx.aar`，不提交大二进制到 Git）
- **GitHub 自动发版流水线**：`.github/workflows/release-apk.yml`（推送 `v*` 标签自动编译签名并发布至 GitHub Releases）

### 2. 手机端内置可选离线语音模型（运行期从国内源下载）
模型独立保存在手机应用私有目录 `filesDir/asr-models/<modelId>/`，**与日记数据隔离，不会撑大 ZIP 日记备份包**：

| 模型 ID | 展示名称 | 下载体积 | 国内主下载源（自动故障转移） | 特点 |
| :--- | :--- | :--- | :--- | :--- |
| `sensevoice-int8` | SenseVoice 多语种标点版 | ~226 MB | ModelScope (`Mr7Cat` → `fengge2024`) → GitHub Releases | **推荐**：中/英/粤/日/韩混说，自带标点与数字规整 |
| `paraformer-zh-small` | Paraformer 极轻量中文版 | ~74 MB | ModelScope (`ZhaoChaoqun`) → GitHub Releases | 极省空间（< 80 MB），下载快、适合纯中文日常日记 |

### 3. 本地初始化命令
```powershell
Set-Location 'C:\Users\min\.gemini\antigravity\scratch\liusheng\v3_native_offline_asr'
npm.cmd ci
```

---

## 二、运行与构建指引 (Execution Guide)

### 1. 本机桌面网页预览（端口 `4188`）
```powershell
Set-Location 'C:\Users\min\.gemini\antigravity\scratch\liusheng\v3_native_offline_asr'
npm.cmd run build:preview
npm.cmd run preview:v2
```

### 2. 同步 Android 工程（构建瘦身后的移动端前端，自动剥离 27MB 浏览器 WASM）
```powershell
node scripts/fetch-sherpa-aar.mjs
npm.cmd run build:android
```

### 3. 推送到 GitHub 自动云端编译并发布正式签名 APK
```powershell
git push origin main
git tag v2.1.0
git push origin v2.1.0
```

### 4. 运行自动化单元测试
```powershell
npx.cmd vitest run tests/domain.test.ts tests/offline-api.test.ts tests/offline-backup.test.ts tests/v2-features.test.ts tests/v3-native-asr.test.ts
```

---

## 三、功能与函数映射表 (Feature-to-Function Mapping)

| 所属脚本文件 | 函数 / 类 / 组件名 | 实现的功能描述 | 输入 / 输出简述 |
| :--- | :--- | :--- | :--- |
| `apps/web/android/.../AudioDecoder.kt` | `decodeTo16kMono()`, `splitIntoChunks()`, `pcm16ToFloat()` | 将 WebM/Opus、M4A、MP3、WAV 等解码并线性重采样为 16 kHz 单声道 PCM，并在静音谷处自动分片（≤25s/片）防长录音 OOM | 入参: `File` / `ByteArray`；返回: `FloatArray` / `List<FloatArray>` |
| `apps/web/android/.../AsrModelManager.kt` | `downloadModel()`, `resolveInstalled()`, `deleteModel()`, `cancelDownload()` | 管理私有目录离线模型：显式处理多跳重定向、国内 ModelScope 主源 + 备用源故障转移、`.tar.bz2` 安全解压与实时进度回调 | 入参: `modelId`, `onProgress`；返回: `DownloadedModelFiles` |
| `apps/web/android/.../LocalAsrPlugin.kt` | `listModels()`, `downloadModel()`, `transcribeMedia()`, `transcribePcm()` | Capacitor 原生插件：串行调度 Sherpa-ONNX `OfflineRecognizer` 缓存与推理、向前端推送下载进度事件 | 入参: `PluginCall`；返回: JSON 模型列表 / `{ text, modelId, elapsedMs }` |
| `apps/web/android/.../MainActivity.java` | `onCreate()` | 注册 `JournalStoragePlugin` 与 `LocalAsrPlugin` | Android Activity 生命周期 |
| `apps/web/src/native-asr.ts` | `listNativeModels()`, `downloadNativeModel()`, `transcribeWithNativeAsr()` | 前端到原生插件桥接：优先零拷贝按 `mediaId` 识别，异常容器平滑降级到 WebView PCM 解码 | 入参: `{ mediaId, blob, modelId, language }`；返回: `Promise<string>` |
| `apps/web/src/voice-ai.ts` | `loadVoiceAiConfig()`, `transcribeAudioBlob()`, `translateText()` | 统一识别路由：安卓自动切换并迁移到 `native-offline`，桌面保留本地 Whisper 与自定义 API | 入参: `(blob, options)`；返回: `Promise<{ text, lang }>` |
| `apps/web/src/ai-settings.tsx` | `VoiceAiSettings` | 手机离线语音模型管理界面（实时百分比进度条、取消下载、切换默认模型、删除释放空间） | React 组件 |
| `apps/web/src/audio-card.tsx` | `AudioCard` | 录音下方一键转文字；未下载模型时直接弹出「去下载手机离线模型（国内直连）」直达按钮 | React 组件 |
| `scripts/fetch-sherpa-aar.mjs` | 脚本入口 | 按需拉取并缓存 `sherpa-onnx-static-link-onnxruntime-2.0.4.aar` | 输出: `apps/web/android/app/libs/sherpa-onnx.aar` |
| `scripts/build-android-web.mjs` | 脚本入口 | 以 `VITE_ANDROID_NATIVE=1` 构建安卓前端（通过 stub 剔除未使用的 27MB 浏览器 WASM） | 输出: `apps/web/dist-mobile/` |

---

## 四、跨脚本调用路线图 (Cross-Script Call Roadmap)

```mermaid
flowchart TD
    subgraph 前端交互层: audio-card.tsx & ai-settings.tsx
        Card["AudioCard: 点击「语音转文字」"] -->|"transcribeAudioBlob(blob, { mediaId })"| Router["voice-ai.ts"]
        Card -.->|"ModelNotInstalledError\n触发 open-voice-settings"| Shell["main.tsx -> VoiceAiSettings"]
        Shell -->|"downloadNativeModel(modelId)"| Bridge["native-asr.ts"]
    end

    subgraph Capacitor 桥接层: native-asr.ts
        Router -->|"native === true\ntranscribeWithNativeAsr()"| Bridge
        Bridge -->|"1. 零拷贝优先\nLocalAsr.transcribeMedia(mediaId)"| Plugin["LocalAsrPlugin.kt"]
        Bridge -->|"2. 兜底降级\ndecodeAudioTo16kMono -> transcribePcm()"| Plugin
    end

    subgraph Android 原生离线推理层 (Kotlin + JNI)
        Plugin -->|"downloadModel()"| Mgr["AsrModelManager.kt"]
        Mgr -->|"国内直连 HTTPS\nModelScope -> 备用源"| Disk[("filesDir/asr-models/")]
        Mgr -->|"downloadProgress 事件"| Bridge
        Plugin -->|"读取 media/<uuid>"| Dec["AudioDecoder.kt\nMediaExtractor + MediaCodec -> 16kHz 分片"]
        Dec -->|"List<FloatArray>"| Sherpa["Sherpa-ONNX OfflineRecognizer\n(SenseVoice / Paraformer C++ JNI)"]
        Disk -->|"加载 model.int8.onnx + tokens.txt"| Sherpa
        Sherpa -->|"返回带标点中文文本"| Card
    end
```

---

## 五、跨脚本调用详解 (Call-Site Code Walkthrough)

### 示例 1：`voice-ai.ts` 路由至 `native-asr.ts` 并优先零拷贝调用原生插件
```ts
// 文件：apps/web/src/voice-ai.ts
import { native } from './offline-storage';
import { transcribeWithNativeAsr } from './native-asr';

if (engine === 'native-offline' && native) {
  text = await transcribeWithNativeAsr({
    mediaId: options.mediaId,      // 已保存音频或草稿 localBlobId，直接由原生读取私有文件
    blob,                          // 若遇特殊容器，自动兜底用 WebView 解码 PCM
    decodeTo16k: decodeAudioTo16kMono,
    modelId: cfg.nativeModelId,    // 'sensevoice-int8' | 'paraformer-zh-small'
    language: lang,
    onProgress: (label) => options.onProgress?.(label),
  });
}
```

### 示例 2：`LocalAsrPlugin.kt` 编排 `AudioDecoder.kt`、`AsrModelManager.kt` 与 `Sherpa-ONNX`
```kotlin
// 文件：apps/web/android/app/src/main/java/com/privatejournal/app/LocalAsrPlugin.kt
val file = resolveMediaFile(mediaId)               // 定位 JournalStorage 私有目录录音
val samples = AudioDecoder.decodeTo16kMono(file)   // 解码重采样为 16 kHz 单声道 FloatArray
val installed = models.resolveInstalled(modelId)   // 校验 filesDir/asr-models/<id>
val recognizer = getOrCreateRecognizer(installed, language)
for (chunk in AudioDecoder.splitIntoChunks(samples, 16000, 25)) {
    recognizer.createStream().use { stream ->
        stream.acceptWaveform(chunk, 16000)
        recognizer.decode(stream)
        pieces.add(recognizer.getResult(stream).text)
    }
}
```
