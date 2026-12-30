/** 语音转文字（安卓原生 Sherpa-ONNX / 实时 Web Speech / 桌面本地 Whisper / 自定义 API）与多语言翻译引擎 */
import { native } from './offline-storage';
import {
  ModelNotInstalledError,
  type NativeModelId,
  transcribeWithNativeAsr,
} from './native-asr';

export { ModelNotInstalledError } from './native-asr';
export type { NativeModelId } from './native-asr';

export type AsrEngine = 'native-offline' | 'local-whisper' | 'api';
export type TranslateEngine = 'free' | 'api';

export type VoiceAiConfig = {
  speechLang: string;
  autoLiveTranscribe: boolean;
  asrEngine: AsrEngine;
  nativeModelId: NativeModelId;
  whisperModel: 'Xenova/whisper-tiny' | 'Xenova/whisper-base';
  hfMirror: string;
  apiBaseUrl: string;
  apiKey: string;
  asrModel: string;
  translateEngine: TranslateEngine;
  defaultTargetLang: string;
  translateBaseUrl: string;
  translateApiKey: string;
  translateModel: string;
};

const CONFIG_KEY = 'liusheng:v2:voice-ai-config';

export const SPEECH_LANGS = [
  { code: 'zh-CN', label: '中文（普通话）', whisper: 'chinese' },
  { code: 'en-US', label: 'English', whisper: 'english' },
  { code: 'ja-JP', label: '日本語', whisper: 'japanese' },
  { code: 'zh-HK', label: '中文（粤语）', whisper: 'cantonese' },
  { code: 'ko-KR', label: '한국어', whisper: 'korean' },
];

export const TARGET_LANGS = [
  { code: 'zh-CN', label: '简体中文' },
  { code: 'en', label: 'English' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'es', label: 'Español' },
];

export const AI_PRESETS = [
  {
    name: '硅基流动（免费 SenseVoice + Qwen）',
    apiBaseUrl: 'https://api.siliconflow.cn/v1',
    asrModel: 'FunAudioLLM/SenseVoiceSmall',
    translateBaseUrl: 'https://api.siliconflow.cn/v1',
    translateModel: 'Qwen/Qwen2.5-7B-Instruct',
  },
  {
    name: 'OpenAI（Whisper + GPT-4o-mini）',
    apiBaseUrl: 'https://api.openai.com/v1',
    asrModel: 'whisper-1',
    translateBaseUrl: 'https://api.openai.com/v1',
    translateModel: 'gpt-4o-mini',
  },
  {
    name: 'Groq（极速 Whisper）',
    apiBaseUrl: 'https://api.groq.com/openai/v1',
    asrModel: 'whisper-large-v3-turbo',
    translateBaseUrl: 'https://api.groq.com/openai/v1',
    translateModel: 'llama-3.3-70b-versatile',
  },
];

export const DEFAULT_VOICE_AI_CONFIG: VoiceAiConfig = {
  speechLang: 'zh-CN',
  autoLiveTranscribe: true,
  asrEngine: native ? 'native-offline' : 'local-whisper',
  nativeModelId: 'sensevoice-int8',
  whisperModel: 'Xenova/whisper-tiny',
  hfMirror: 'https://huggingface.co',
  apiBaseUrl: 'https://api.siliconflow.cn/v1',
  apiKey: '',
  asrModel: 'FunAudioLLM/SenseVoiceSmall',
  translateEngine: 'free',
  defaultTargetLang: 'en',
  translateBaseUrl: 'https://api.siliconflow.cn/v1',
  translateApiKey: '',
  translateModel: 'Qwen/Qwen2.5-7B-Instruct',
};

export function loadVoiceAiConfig(): VoiceAiConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return { ...DEFAULT_VOICE_AI_CONFIG };
    const merged = { ...DEFAULT_VOICE_AI_CONFIG, ...JSON.parse(raw) } as VoiceAiConfig;
    if (!merged.hfMirror || merged.hfMirror.includes('hf-mirror.com')) {
      merged.hfMirror = 'https://huggingface.co';
    }
    // On Android APK, migrate legacy browser-WASM default to native Sherpa-ONNX offline engine.
    if (native && merged.asrEngine === 'local-whisper') {
      merged.asrEngine = 'native-offline';
    }
    if (!native && merged.asrEngine === 'native-offline') {
      merged.asrEngine = 'local-whisper';
    }
    return merged;
  } catch {
    return { ...DEFAULT_VOICE_AI_CONFIG };
  }
}

export function saveVoiceAiConfig(next: VoiceAiConfig) {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(next));
}

export function langLabel(code?: string) {
  return TARGET_LANGS.find((l) => l.code === code)?.label || code || '';
}

/** 根据文本字符分布猜测主要语种，并推荐默认目标译语 */
export function detectTextLang(text: string): string {
  if (/[\u3040-\u30ff]/.test(text)) return 'ja';
  if (/[\uac00-\ud7af]/.test(text)) return 'ko';
  const zhCount = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  return zhCount >= Math.max(2, text.length * 0.12) ? 'zh-CN' : 'en';
}

export function suggestTargetLang(text: string, fallback = 'en') {
  const src = detectTextLang(text);
  if (src === fallback) return src === 'zh-CN' ? 'en' : 'zh-CN';
  return fallback;
}

type BrowserSpeechCtor = new () => {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: any) => void) | null;
  onerror: ((e: any) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function getSpeechCtor(): BrowserSpeechCtor | null {
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition || w.webkitSpeechRecognition || null) as BrowserSpeechCtor | null;
}

export function supportsLiveSpeech() {
  return typeof window !== 'undefined' && !native && !!getSpeechCtor();
}

export type LiveTranscriber = {
  start: () => void;
  pause: () => void;
  resume: () => void;
  stop: () => string;
};

/** 录音期间同步调用浏览器 Web Speech API 输出实时字幕 */
export function createLiveTranscriber(
  lang: string,
  callbacks: {
    onUpdate: (finalText: string, interimText: string) => void;
    onHint?: (message: string) => void;
  },
): LiveTranscriber {
  const Ctor = getSpeechCtor();
  let rec: InstanceType<BrowserSpeechCtor> | null = null;
  let active = false;
  let paused = false;
  let finalParts: string[] = [];
  let interimText = '';

  const fullText = () => [...finalParts, interimText].join('').trim();

  const boot = () => {
    if (!Ctor || !active || paused) return;
    const instance = new Ctor();
    instance.lang = lang;
    instance.continuous = true;
    instance.interimResults = true;
    instance.onresult = (event: any) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const chunk = String(event.results[i][0]?.transcript || '');
        if (event.results[i].isFinal) finalParts.push(chunk);
        else interim += chunk;
      }
      interimText = interim;
      callbacks.onUpdate(finalParts.join(''), interimText);
    };
    instance.onerror = (event: any) => {
      const code = String(event?.error || '');
      if (code === 'no-speech' || code === 'aborted') return;
      if (code === 'network') {
        callbacks.onHint?.('浏览器实时识别需要联网，录音完成后可改用「本地模型」或「API」转写');
        active = false;
      } else if (code === 'not-allowed') {
        callbacks.onHint?.('语音识别权限未开启，录音仍会正常保存');
        active = false;
      }
    };
    instance.onend = () => {
      if (interimText) {
        finalParts.push(interimText);
        interimText = '';
        callbacks.onUpdate(finalParts.join(''), '');
      }
      if (active && !paused) setTimeout(boot, 180);
    };
    rec = instance;
    try {
      instance.start();
    } catch {
      /* Ignore duplicate start race */
    }
  };

  return {
    start() {
      if (!Ctor) {
        callbacks.onHint?.('录完后点击下方「语音转文字」即可离线转写');
        return;
      }
      active = true;
      paused = false;
      finalParts = [];
      interimText = '';
      boot();
    },
    pause() {
      paused = true;
      try {
        rec?.stop();
      } catch {}
    },
    resume() {
      if (!active) return;
      paused = false;
      boot();
    },
    stop() {
      active = false;
      paused = false;
      try {
        rec?.stop();
      } catch {}
      rec = null;
      return fullText();
    },
  };
}

/** 将任意音频 Blob 解码并重采样为 16kHz 单声道 Float32Array */
export async function decodeAudioTo16kMono(blob: Blob): Promise<Float32Array> {
  const bytes = await blob.arrayBuffer();
  const ctx = new AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(bytes.slice(0));
    const targetRate = 16000;
    const length = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineAudioContext(1, length, targetRate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    return rendered.getChannelData(0);
  } finally {
    await ctx.close().catch(() => {});
  }
}

let cachedPipelineKey = '';
let cachedPipelinePromise: Promise<any> | null = null;

async function transcribeWithLocalWhisper(
  blob: Blob,
  cfg: VoiceAiConfig,
  langCode: string,
  onProgress?: (label: string, percent?: number) => void,
): Promise<string> {
  onProgress?.('正在加载本地语音识别引擎…', 5);
  const { env, pipeline } = await import('@huggingface/transformers');
  env.allowLocalModels = false;
  env.remoteHost = `${(cfg.hfMirror || 'https://huggingface.co').replace(/\/+$/, '')}/`;
  if (typeof window !== 'undefined' && env.backends?.onnx?.wasm) {
    const ortBase = new URL('/ort/', window.location.origin).href;
    env.backends.onnx.wasm.wasmPaths = {
      mjs: `${ortBase}ort-wasm-simd-threaded.asyncify.mjs`,
      wasm: `${ortBase}ort-wasm-simd-threaded.asyncify.wasm`,
    };
  }

  const cacheKey = `${cfg.whisperModel}@${env.remoteHost}`;
  if (!cachedPipelinePromise || cachedPipelineKey !== cacheKey) {
    cachedPipelineKey = cacheKey;
    cachedPipelinePromise = pipeline('automatic-speech-recognition', cfg.whisperModel, {
      dtype: 'q8',
      device: 'wasm',
      progress_callback: (info: any) => {
        if (info?.status === 'progress' && typeof info.progress === 'number') {
          const name = info?.file ? String(info.file).split('/').pop() : '模型';
          onProgress?.(`首次下载本地模型 ${name}（${Math.round(info.progress)}%）…`, info.progress);
        } else if (info?.status === 'ready') {
          onProgress?.('本地模型已就绪，正在解析音频…', 90);
        }
      },
    }).catch((err: unknown) => {
      cachedPipelinePromise = null;
      const msg = err instanceof Error ? err.message : String(err);
      if (/fetch|network|cors/i.test(msg)) {
        throw new Error(
          `本地语音模型下载失败（${msg}）。请检查网络可访问 ${env.remoteHost}，或在「设置 → 语音转写与翻译」改用硅基流动/OpenAI 接口。`,
        );
      }
      throw err;
    });
  }

  const transcriber = await cachedPipelinePromise;
  onProgress?.('正在解码并识别语音…', 92);
  const audio = await decodeAudioTo16kMono(blob);
  const whisperLang = SPEECH_LANGS.find((l) => l.code === langCode)?.whisper || 'chinese';
  const result = await transcriber(audio, {
    language: whisperLang,
    task: 'transcribe',
    chunk_length_s: 30,
    stride_length_s: 5,
  });
  return String(result?.text || '').trim();
}

async function transcribeWithApi(blob: Blob, cfg: VoiceAiConfig, langCode: string): Promise<string> {
  if (!cfg.apiKey.trim()) throw new Error('请先在「设置 → 语音转写与翻译」中填写语音识别 API Key');
  const base = cfg.apiBaseUrl.replace(/\/+$/, '');
  const ext =
    blob.type.includes('mp4') || blob.type.includes('m4a')
      ? 'm4a'
      : blob.type.includes('mpeg')
        ? 'mp3'
        : blob.type.includes('wav')
          ? 'wav'
          : blob.type.includes('ogg')
            ? 'ogg'
            : 'webm';
  const form = new FormData();
  form.append('file', blob, `recording.${ext}`);
  form.append('model', cfg.asrModel || 'whisper-1');
  if (langCode) form.append('language', langCode.split('-')[0]);

  const res = await fetch(`${base}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.apiKey.trim()}` },
    body: form,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`语音识别接口返回 ${res.status}：${text.slice(0, 160)}`);
  try {
    const parsed = JSON.parse(text);
    return String(parsed.text || '').trim();
  } catch {
    return text.trim();
  }
}

/** 对录音或上传的音频文件执行语音转文字（手机原生 Sherpa-ONNX / 桌面 Whisper / 自定义 API） */
export async function transcribeAudioBlob(
  blob: Blob,
  options: {
    mediaId?: string;
    lang?: string;
    engine?: AsrEngine;
    onProgress?: (label: string, percent?: number) => void;
  } = {},
): Promise<{ text: string; lang: string }> {
  const cfg = loadVoiceAiConfig();
  const lang = options.lang || cfg.speechLang;
  const engine = options.engine || cfg.asrEngine;

  let text = '';
  if (engine === 'api') {
    text = await transcribeWithApi(blob, cfg, lang);
  } else if (engine === 'native-offline' && native) {
    text = await transcribeWithNativeAsr({
      mediaId: options.mediaId,
      blob,
      decodeTo16k: decodeAudioTo16kMono,
      modelId: cfg.nativeModelId,
      language: lang,
      onProgress: (label) => options.onProgress?.(label),
    });
  } else {
    text = await transcribeWithLocalWhisper(blob, cfg, lang, options.onProgress);
  }

  if (!text) throw new Error('未识别到清晰人声，可以靠近麦克风重试或手动补充文字');
  return { text, lang };
}

function splitChunks(text: string, maxLen = 420): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > maxLen) {
    let cut = Math.max(
      rest.lastIndexOf('\n', maxLen),
      rest.lastIndexOf('。', maxLen),
      rest.lastIndexOf('.', maxLen),
      rest.lastIndexOf('，', maxLen),
      rest.lastIndexOf(' ', maxLen),
    );
    if (cut < maxLen * 0.4) cut = maxLen;
    chunks.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

async function translateFree(text: string, sourceLang: string, targetLang: string): Promise<string> {
  const outputs: string[] = [];
  for (const chunk of splitChunks(text)) {
    const url =
      'https://api.mymemory.translated.net/get?' +
      new URLSearchParams({ q: chunk, langpair: `${sourceLang}|${targetLang}` });
    let res: Response;
    try {
      res = await fetch(url);
    } catch {
      throw new Error('免费翻译服务暂时无法连接，请检查网络或在设置中改用自定义 API');
    }
    if (!res.ok) throw new Error(`翻译请求失败（HTTP ${res.status}）`);
    const data = await res.json();
    if (data?.responseStatus && Number(data.responseStatus) !== 200) {
      throw new Error(data?.responseDetails || '翻译服务额度受限，可在设置中配置自定义翻译 API');
    }
    outputs.push(String(data?.responseData?.translatedText || '').trim());
  }
  return outputs.filter(Boolean).join('\n');
}

async function translateWithApi(text: string, targetLang: string, cfg: VoiceAiConfig): Promise<string> {
  const key = (cfg.translateApiKey || cfg.apiKey).trim();
  if (!key) throw new Error('请先在「设置 → 语音转写与翻译」中填写翻译 API Key');
  const base = (cfg.translateBaseUrl || cfg.apiBaseUrl).replace(/\/+$/, '');
  const targetName = langLabel(targetLang);
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model: cfg.translateModel || 'gpt-4o-mini',
      temperature: 0.2,
      messages: [
        {
          role: 'system',
          content: `你是一位阅读日记翻译助手。请将用户的语音日记准确、自然地翻译为${targetName}，保留语气与情感，只输出译文正文，不要添加解释或多余前后缀。`,
        },
        { role: 'user', content: text },
      ],
    }),
  });
  const bodyText = await res.text();
  if (!res.ok) throw new Error(`翻译接口返回 ${res.status}：${bodyText.slice(0, 160)}`);
  const data = JSON.parse(bodyText);
  return String(data?.choices?.[0]?.message?.content || '').trim();
}

/** 一键翻译录音文字：支持免密钥免费翻译或自定义 OpenAI 兼容 LLM 翻译 */
export async function translateText(
  text: string,
  targetLang: string,
  sourceLang?: string,
): Promise<{ translation: string; targetLang: string }> {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('请先完成语音转文字或输入要翻译的内容');
  const cfg = loadVoiceAiConfig();
  const src = sourceLang
    ? sourceLang.startsWith('zh')
      ? 'zh-CN'
      : sourceLang.split('-')[0]
    : detectTextLang(trimmed);
  if (src === targetLang) {
    return { translation: trimmed, targetLang };
  }
  const translation =
    cfg.translateEngine === 'api' && (cfg.translateApiKey.trim() || cfg.apiKey.trim())
      ? await translateWithApi(trimmed, targetLang, cfg)
      : await translateFree(trimmed, src, targetLang);
  if (!translation) throw new Error('未获得有效译文，请稍后重试');
  return { translation, targetLang };
}
