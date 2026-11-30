# 留声 V2 (`v2_voice_transcript`) — 语音转写、译文与多段录音升级版

本目录是从原项目独立隔离出来的 **V2 版本**（不修改原 `outputs/liusheng` 目录，也不占用原 `4174` / `5173` 端口），独立运行在 **`http://127.0.0.1:4188`**，便于与原版或其他 Agent 改写版本并排对比验收。

---

## 一、环境配置与依赖解析 (Environment & Dependencies)

### 1. 依赖清单位置
- **工作区根配置**：`package.json`（定义 monorepo workspaces、构建、预览和测试脚本）
- **前端依赖配置**：`apps/web/package.json`（React 19、Vite 7、Capacitor 8、本地语音识别与压缩库）
- **共享规则配置**：`packages/shared/package.json`（Zod 校验与前后端共享类型）
- **后端依赖配置**：`apps/api/package.json`（Fastify 5 + Prisma 6，云端同步保留兼容）
- **离线模式开关**：`apps/web/.env.mobile`（设置 `VITE_STORAGE_MODE=local`，控制网页以纯本地离线模式运行，无需后端和数据库）

### 2. 核心新增与关键依赖
| 依赖包 | 所在配置 | 作用 |
| :--- | :--- | :--- |
| `@huggingface/transformers` | `apps/web/package.json` | 浏览器本地运行 Whisper 离线语音识别模型（按需动态加载，不增大首屏体积） |
| `idb` | `apps/web/package.json` | 浏览器离线 IndexedDB 持久化（存储日记元数据、附件 Blob 与草稿） |
| `fflate` | `apps/web/package.json` | ZIP 完整备份打包与 SHA-256 校验恢复 |
| `zod` | `packages/shared/package.json` | 主题、日记、附件及媒体文字补丁的严格 Schema 校验 |
| `@tanstack/react-query` | `apps/web/package.json` | 前端数据查询缓存与变更失效同步 |

### 3. 环境初始化命令
需要 **Node.js 24+** 与 **npm 11+**（Windows PowerShell 禁止脚本执行时请使用 `npm.cmd` / `npx.cmd`）：

```powershell
Set-Location 'C:\Users\min\.gemini\antigravity\scratch\liusheng\v2_voice_transcript'
npm.cmd ci
```

### 4. 运行期配置（AI 语音与翻译）
- 打开网页后，点击左下角 **「我的日记（备份 · 语音与翻译）」→「语音转写与翻译」** 标签页即可配置：
  - **实时字幕**：录音时自动调用浏览器 Web Speech API，支持中文/英文/日语/粤语/韩语。
  - **音频二次转写**：支持 **本地 Whisper 模型**（内置本地 ONNX Runtime WASM 引擎 `apps/web/public/ort/`，默认从支持浏览器 CORS 的 `https://huggingface.co` 下载约 41 MB `q8` 量化模型并永久缓存在浏览器）或 **自定义 OpenAI 兼容 API**（内置硅基流动免费 SenseVoice / OpenAI / Groq 一键预设）。
  - **一键翻译**：默认内置**免密钥免费翻译**（开箱即用），也支持切换为**自定义大模型 API**（如 Qwen / DeepSeek / GPT）。
  - **隐私隔离**：所有 API Key 仅存储在 `localStorage`（键名 `liusheng:v2:voice-ai-config`），**绝不写入未加密的日记 ZIP 备份包**。

---

## 二、运行与启动指引 (Execution Guide)

### 1. 主入口与独立预览命令
- **前端入口文件**：`apps/web/src/main.tsx`
- **构建离线静态包并启动独立预览（端口 `4188`）**：

```powershell
Set-Location 'C:\Users\min\.gemini\antigravity\scratch\liusheng\v2_voice_transcript'
npm.cmd run build:preview
npm.cmd run preview:v2
```

启动后在浏览器访问：**http://127.0.0.1:4188**

### 2. 核心脚本与参数说明
| 命令 | 作用 | 说明 |
| :--- | :--- | :--- |
| `npm.cmd run build:preview` | 构建离线 Web 产物 | 执行 `tsc --noEmit && vite build --mode mobile --outDir dist-mobile` |
| `npm.cmd run preview:v2` | 启动独立预览站点 | 监听 `127.0.0.1:4188`（避开原版 `4174` / `5173` 端口） |
| `npx.cmd vitest run tests/domain.test.ts tests/offline-api.test.ts tests/offline-backup.test.ts tests/v2-features.test.ts` | 运行单元测试 | 校验规则、离线接口、孤儿清理、多段录音、Markdown 导出及备份兼容性 |
| `npx.cmd playwright test --config playwright.mobile.config.ts` | 运行端到端浏览器测试 | 真 Chrome 模拟麦克风测试 6 段连录、转写翻译、下载、导出、删主题与备份恢复 |

---

## 三、功能与函数映射表 (Feature-to-Function Mapping)

| 所属脚本文件 | 函数 / 类 / 组件名 | 实现的功能描述 | 输入 / 输出简述 |
| :--- | :--- | :--- | :--- |
| `packages/shared/src/index.ts` | `limits`, `entrySchema`, `mediaUpdateSchema`, `formatDuration()` | 放宽录音上限至单页 50 段/30 分钟，定义音频文字补丁校验与时长格式化 | 入参: 原始数据 / 秒数；返回: 校验结果 / `MM:SS` |
| `apps/web/src/voice-ai.ts` | `createLiveTranscriber()` | 封装 Web Speech API，支持录音期间实时字幕、自动续连与暂停同步 | 入参: `(lang, callbacks)`；返回: `{ start, pause, resume, stop }` |
| `apps/web/src/voice-ai.ts` | `transcribeAudioBlob()` | 对录音或上传音频执行转写（本地 Whisper 重采样 16kHz PCM 或自定义 API） | 入参: `(blob, options)`；返回: `Promise<{ text, lang }>` |
| `apps/web/src/voice-ai.ts` | `translateText()`, `detectTextLang()` | 自动识别语种并执行分段免费翻译或自定义 LLM API 翻译 | 入参: `(text, targetLang, sourceLang?)`；返回: `Promise<{ translation, targetLang }>` |
| `apps/web/src/audio-card.tsx` | `AudioCard` | 录音播放卡片：可控倍速、自定义标题、单段下载、转写/一键翻译/内联编辑/写入感受 | 入参: `AudioCardProps`；输出: 完整录音与双语文字交互区 |
| `apps/web/src/ai-settings.tsx` | `VoiceAiSettings` | 语音识别与翻译引擎配置表单，内置硅基流动/OpenAI/Groq 预设 | 入参: 无；输出: 读写 `localStorage` 配置 |
| `apps/web/src/export-md.ts` | `collectionToMarkdown()`, `exportCollectionMarkdown()` | 将整本阅读主题的摘抄、感受、录音转写和译文按日期整理并下载为 `.md` | 入参: `(collection, entries)`；返回: Markdown 字符串 / 触发下载 |
| `apps/web/src/offline.ts` | `localApi()`, `pruneOrphanMedia()`, `audioDuration()` | 本地存储引擎：新增 `PATCH /media/:id`、`DELETE /collections/:id`，修复时长探测与孤儿清理 | 入参: `(url, options)`；返回: `Promise<any>` |
| `apps/web/src/components.tsx` | `Recorder`, `EntryCard`, `AttachmentPreview` | 录音弹窗（含实时声波与实时字幕）、移除日记卡片 5 段截断限制 | 入参: 组件 Props；输出: 录音结果 `{ blob, duration, transcript }` |
| `apps/web/src/editor.tsx` | `Editor` | 日记编辑页：修复空白草稿污染、管理最多 50 段录音、保存时提交转写与译文 | 入参: 路由参数；输出: 完整日记保存与草稿恢复 |
| `apps/web/src/pages.tsx` | `Home`, `Shelf`, `CollectionPage`, `EntryPage`, `Revisit` | 新增导出 Markdown、删除阅读主题，修复 `Revisit` 路由参数同步 | 入参: 路由参数；输出: 各核心业务页面 |
| `apps/web/src/main.tsx` | `Shell`, `App` | 应用主框架，升级设置弹窗为「日记与备份 / 语音转写与翻译」双标签页 | 入参: 用户态；输出: 完整单页应用 |

---

## 四、跨脚本调用路线图 (Cross-Script Call Roadmap)

```mermaid
flowchart TD
    subgraph 入口与全局设置: main.tsx
        App["App() / Shell()"] --> SettingsModal["设置弹窗 (双标签)"]
        SettingsModal -->|"import OfflineSettings"| OfflineSet["offline-settings.tsx"]
        SettingsModal -->|"import VoiceAiSettings"| AiSet["ai-settings.tsx"]
        App --> Routes["路由分发 (Home / Shelf / Collection / Editor / Revisit)"]
    end

    subgraph 日记编辑与录音: editor.tsx & components.tsx
        Routes --> EditorComp["Editor()"]
        EditorComp -->|"import Recorder"| Rec["Recorder (components.tsx)"]
        Rec -->|"import createLiveTranscriber"| LiveASR["voice-ai.ts: createLiveTranscriber()"]
        Rec -->|"回调 onAdd({ blob, duration, transcript })"| EditorComp
        EditorComp -->|"import AttachmentPreview"| Preview["AttachmentPreview -> AudioCard"]
    end

    subgraph 语音转写与翻译卡片: audio-card.tsx & voice-ai.ts
        Preview --> AudioUI["AudioCard (audio-card.tsx)"]
        AudioUI -->|"点击语音转文字\ntranscribeAudioBlob(blob)"| BatchASR["voice-ai.ts: Whisper / API"]
        AudioUI -->|"点击一键翻译\ntranslateText(text, lang)"| Trans["voice-ai.ts: Free / LLM API"]
        AudioUI -->|"点击下载\ndownloadBlob(name, blob)"| LibDL["lib.ts: downloadBlob()"]
        AudioUI -->|"详情页就地保存\nPATCH /media/:id"| ApiLayer["lib.ts: api()"]
    end

    subgraph 主题管理与导出: pages.tsx & export-md.ts
        Routes --> ColPage["CollectionPage (pages.tsx)"]
        ColPage -->|"点击导出 Markdown\nexportCollectionMarkdown(c, entries)"| MdExp["export-md.ts"]
        ColPage -->|"点击删除主题\nDELETE /collections/:id"| ApiLayer
        ColPage -->|"渲染全部录音 (无 5 段截断)"| EntryCardUI["EntryCard -> AudioCard"]
    end

    subgraph 本地持久化与校验: offline.ts & shared
        EditorComp -->|"POST /media & PUT /entries/:id"| ApiLayer
        ApiLayer -->|"离线路由 localApi()"| OfflineEngine["offline.ts: localApi()"]
        OfflineEngine -->|"共享 Schema 校验\nlimits.audios = 50"| Shared["packages/shared/src/index.ts"]
        OfflineEngine -->|"IndexedDB / SQLite + 孤儿清理"| Store["offline-storage.ts"]
    end
```

---

## 五、跨脚本调用详解 (Call-Site Code Walkthrough)

### 示例 1：`audio-card.tsx` 调用 `voice-ai.ts` 与 `lib.ts` 完成录音转写、翻译和就地持久化
```ts
// 文件：apps/web/src/audio-card.tsx
import { api, downloadBlob, json, mediaBlob, queryClient } from './lib';
import { loadVoiceAiConfig, suggestTargetLang, transcribeAudioBlob, translateText } from './voice-ai';

// 1. 点击「语音转文字」：解析音频 Blob -> 调用 voice-ai.ts 执行本地 Whisper 或自定义 API 转写
const handleTranscribe = async () => {
  const b = await resolveBlob();
  const res = await transcribeAudioBlob(b, { onProgress: (label) => setProgressText(label) });
  await persistPatch({ transcript: res.text, transcriptLang: res.lang });
};

// 2. 点击「一键翻译」：将转写文字翻译为目标语种，并调用 PATCH /media/:id 落盘
const handleTranslate = async () => {
  const res = await translateText(sourceText, targetLang, transcriptLang || undefined);
  await persistPatch({ translation: res.translation, translationLang: res.targetLang });
};
```

### 示例 2：`pages.tsx` 调用 `export-md.ts` 与 `lib.ts` 实现整书导出和主题级联删除
```ts
// 文件：apps/web/src/pages.tsx
import { api, queryClient } from './lib';
import { exportCollectionMarkdown } from './export-md';

// 1. 导出整本书（含所有摘抄、感受、录音转写与译文）为 Markdown 文件
<button onClick={() => exportCollectionMarkdown(c, es.data || [])}>导出 Markdown</button>

// 2. 级联删除主题及其全部日记、音频/图片附件与草稿
await api('/collections/' + c.id, { method: 'DELETE' });
await queryClient.invalidateQueries();
```

---

## 六、V2 本次修复的 Bug 与新增能力汇总

1. **彻底解决 5 段录音上限限制**：单页上限提升至 **50 段**、单段最长 **30 分钟**；同步移除日记卡片 `.slice(0, 5)` 隐藏截断；每段录音支持自定义标题与时长显示；修正禁用按钮误显转圈光标（`cursor: wait` -> `not-allowed`）。
2. **录音下方「语音转文字 + 一键翻译」**：录音弹窗支持实时声波与浏览器实时字幕；每段录音下方支持本地 Whisper 离线模型 / 自定义 API 二次转写、一键多语言翻译、手动编辑纠错、一键复制与一键写入「此刻的感受」。
3. **修复离线保存时长超时与格式误拒**：`audioDuration()` 增加 `ondurationchange`/`onseeked`、`AudioContext.decodeAudioData` 及录音计时三重兜底；附件校验增加按扩展名兜底识别。
4. **修复空草稿污染与状态闪烁**：仅在用户实际编辑且存在内容时才写入草稿并触发离开确认，避免跨天日期卡死在昨天。
5. **修复播放器倍速错位、录音器短录静默丢失与回望路由不同步**：倍速下拉改为受控同步；短录音空 Blob 给出明确错误提示；`Revisit` 改用 `useSearchParams()` 实时同步筛选。
6. **增强离线数据健壮性**：新增 `pruneOrphanMedia()` 自动清理未引用孤儿附件；`ready()` 增加单附件容错避免拖垮整页。
7. **新增实用工具**：单段音频一键下载、阅读主题级联删除、整本书一键导出 Markdown 读书笔记。

---

## 七、GitHub 自动打包与 Releases 下载 APK

本仓库已配置 GitHub Actions 自动编译与发版流水线：
- [`.github/workflows/ci.yml`](.github/workflows/ci.yml)：每次推送 `main` 自动执行类型检查、离线构建与单元测试；
- [`.github/workflows/release-apk.yml`](.github/workflows/release-apk.yml)：推送 `v*` 标签（如 `v2.0.0`）或在 Actions 页面手动点击运行，自动在云端完成 `build:android`、Gradle Release 编译、`zipalign` 对齐、`apksigner` 签名校验并发布到 **GitHub Releases**；
- [`scripts/copy-ort.mjs`](scripts/copy-ort.mjs)：构建前自动从 `node_modules/onnxruntime-web/dist/` 复制本地 WASM 运行时，保持 Git 仓库轻量无大体积二进制；
- 详细首次上传、配置签名 Secrets 与发版步骤见 **[GITHUB_RELEASE.md](GITHUB_RELEASE.md)**。
