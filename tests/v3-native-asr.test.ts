import { vi, describe, it, expect, beforeEach } from 'vitest';

const pluginMock = vi.hoisted(() => ({
  native: true,
  transcribeMedia: vi.fn(),
  transcribePcm: vi.fn(),
  listModels: vi.fn(),
  downloadModel: vi.fn(),
  cancelDownload: vi.fn(),
  deleteModel: vi.fn(),
  addListener: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => pluginMock.native },
  registerPlugin: () => pluginMock,
}));

vi.mock('../apps/web/src/offline-storage', () => ({
  get native() {
    return pluginMock.native;
  },
  offline: true,
}));

import {
  ModelNotInstalledError,
  transcribeWithNativeAsr,
} from '../apps/web/src/native-asr';

beforeEach(() => {
  pluginMock.native = true;
  pluginMock.transcribeMedia.mockReset();
  pluginMock.transcribePcm.mockReset();
});

describe('V3 安卓原生离线语音识别桥接', () => {
  const validUuid = '11111111-2222-4333-8444-555555555555';

  it('已保存音频优先走零拷贝 transcribeMedia', async () => {
    pluginMock.transcribeMedia.mockResolvedValue({
      text: '今天读完了小王子。',
      modelId: 'sensevoice-int8',
      elapsedMs: 420,
    });
    const decodeSpy = vi.fn();

    const text = await transcribeWithNativeAsr({
      mediaId: validUuid,
      blob: new Blob(['audio']),
      decodeTo16k: decodeSpy,
      modelId: 'sensevoice-int8',
      language: 'zh-CN',
    });

    expect(text).toBe('今天读完了小王子。');
    expect(pluginMock.transcribeMedia).toHaveBeenCalledWith({
      mediaId: validUuid,
      modelId: 'sensevoice-int8',
      language: 'zh-CN',
    });
    expect(decodeSpy).not.toHaveBeenCalled();
    expect(pluginMock.transcribePcm).not.toHaveBeenCalled();
  });

  it('未下载模型时立即抛出 ModelNotInstalledError，不重复解码', async () => {
    pluginMock.transcribeMedia.mockRejectedValue(new Error('MODEL_NOT_INSTALLED:sensevoice-int8'));
    const decodeSpy = vi.fn();

    await expect(
      transcribeWithNativeAsr({
        mediaId: validUuid,
        blob: new Blob(['audio']),
        decodeTo16k: decodeSpy,
        modelId: 'sensevoice-int8',
        language: 'zh-CN',
      }),
    ).rejects.toBeInstanceOf(ModelNotInstalledError);
    expect(decodeSpy).not.toHaveBeenCalled();
  });

  it('原生解码不支持特殊容器时平滑降级到 WebView PCM -> transcribePcm', async () => {
    pluginMock.transcribeMedia.mockRejectedValue(new Error('未找到有效音频轨道'));
    pluginMock.transcribePcm.mockResolvedValue({
      text: '降级转写成功。',
      modelId: 'paraformer-zh-small',
      elapsedMs: 310,
    });
    const pcm = new Float32Array([0, 0.5, -0.5, 1]);

    const text = await transcribeWithNativeAsr({
      mediaId: validUuid,
      blob: new Blob(['exotic']),
      decodeTo16k: async () => pcm,
      modelId: 'paraformer-zh-small',
      language: 'zh-CN',
    });

    expect(text).toBe('降级转写成功。');
    expect(pluginMock.transcribePcm).toHaveBeenCalledTimes(1);
    const callArg = pluginMock.transcribePcm.mock.calls[0][0];
    expect(callArg.sampleRate).toBe(16000);
    expect(callArg.modelId).toBe('paraformer-zh-small');
    expect(typeof callArg.data).toBe('string');
    expect(callArg.data.length).toBeGreaterThan(0);
  });
});
