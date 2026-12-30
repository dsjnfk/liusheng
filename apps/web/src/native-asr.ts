import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { native } from './offline-storage';

export type NativeModelId = 'sensevoice-int8' | 'paraformer-zh-small';

export type NativeModelInfo = {
  id: NativeModelId;
  name: string;
  description: string;
  sizeMB: number;
  downloaded: boolean;
  diskBytes: number;
  downloading: boolean;
};

export type DownloadProgressEvent = {
  modelId: string;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  stage: string;
};

export const NATIVE_MODEL_PREVIEW: NativeModelInfo[] = [
  {
    id: 'sensevoice-int8',
    name: 'SenseVoice 多语种标点版',
    description: '推荐 · 中/英/粤/日/韩混说，自动加标点，识别极准',
    sizeMB: 226,
    downloaded: false,
    diskBytes: 0,
    downloading: false,
  },
  {
    id: 'paraformer-zh-small',
    name: 'Paraformer 极轻量中文版',
    description: '仅 74 MB · 下载快、省内存，适合日常中文语音日记',
    sizeMB: 74,
    downloaded: false,
    diskBytes: 0,
    downloading: false,
  },
];

type LocalAsrPluginAPI = {
  listModels(): Promise<{ models: NativeModelInfo[] }>;
  downloadModel(o: { modelId: string }): Promise<{ modelId: string; diskBytes: number }>;
  cancelDownload(): Promise<void>;
  deleteModel(o: { modelId: string }): Promise<void>;
  transcribeMedia(o: {
    mediaId: string;
    modelId: string;
    language: string;
  }): Promise<{ text: string; modelId: string; elapsedMs: number }>;
  transcribePcm(o: {
    data: string;
    sampleRate: number;
    modelId: string;
    language: string;
  }): Promise<{ text: string; modelId: string; elapsedMs: number }>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (event: DownloadProgressEvent) => void,
  ): Promise<PluginListenerHandle>;
};

export const LocalAsr = registerPlugin<LocalAsrPluginAPI>('LocalAsr');

export class ModelNotInstalledError extends Error {
  constructor(public modelId: string) {
    super('手机尚未下载本地离线语音模型，请先前往设置一键下载（国内直连，下载后断网可用）。');
    this.name = 'ModelNotInstalledError';
  }
}

export function isNativeAsrAvailable() {
  return native;
}

export async function listNativeModels(): Promise<NativeModelInfo[]> {
  if (!native) return NATIVE_MODEL_PREVIEW;
  const res = await LocalAsr.listModels();
  return res.models;
}

export async function downloadNativeModel(
  modelId: NativeModelId,
  onProgress?: (ev: DownloadProgressEvent) => void,
): Promise<{ modelId: string; diskBytes: number }> {
  if (!native) throw new Error('仅安卓手机 App 支持原生离线语音模型下载');
  let handle: PluginListenerHandle | null = null;
  if (onProgress) {
    handle = await LocalAsr.addListener('downloadProgress', (ev) => {
      if (ev.modelId === modelId) onProgress(ev);
    });
  }
  try {
    return await LocalAsr.downloadModel({ modelId });
  } finally {
    await handle?.remove().catch(() => {});
  }
}

export async function cancelNativeDownload() {
  if (native) await LocalAsr.cancelDownload();
}

export async function deleteNativeModel(modelId: NativeModelId) {
  if (native) await LocalAsr.deleteModel({ modelId });
}

function float32ToInt16Base64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  }
  return btoa(binary);
}

function normalizeNativeError(err: unknown, modelId: string): Error {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('MODEL_NOT_INSTALLED')) return new ModelNotInstalledError(modelId);
  return err instanceof Error ? err : new Error(msg);
}

export async function transcribeWithNativeAsr(options: {
  mediaId?: string;
  blob?: Blob;
  decodeTo16k: (blob: Blob) => Promise<Float32Array>;
  modelId: NativeModelId;
  language: string;
  onProgress?: (label: string) => void;
}): Promise<string> {
  const { mediaId, blob, decodeTo16k, modelId, language, onProgress } = options;

  // Prefer zero-copy native decoding directly from Android private media directory.
  if (mediaId && /^[a-f0-9-]{36}$/.test(mediaId)) {
    onProgress?.('正在用手机本地离线模型识别…');
    try {
      const res = await LocalAsr.transcribeMedia({ mediaId, modelId, language });
      return String(res.text || '').trim();
    } catch (err) {
      const normalized = normalizeNativeError(err, modelId);
      if (normalized instanceof ModelNotInstalledError) throw normalized;
      if (!blob) throw normalized;
      // Fallback to WebView AudioContext decoding if OEM MediaCodec cannot decode this container.
    }
  }

  if (!blob) throw new Error('未找到可识别的音频文件');
  onProgress?.('正在本地解码音频并用手机离线模型识别…');
  try {
    const pcm = await decodeTo16k(blob);
    const data = float32ToInt16Base64(pcm);
    const res = await LocalAsr.transcribePcm({
      data,
      sampleRate: 16000,
      modelId,
      language,
    });
    return String(res.text || '').trim();
  } catch (err) {
    throw normalizeNativeError(err, modelId);
  }
}
