import { useEffect, useState } from 'react';
import { Check, Download, Sparkles, Trash2, X, HardDrive } from 'lucide-react';
import {
  AI_PRESETS,
  SPEECH_LANGS,
  TARGET_LANGS,
  loadVoiceAiConfig,
  saveVoiceAiConfig,
  type NativeModelId,
  type VoiceAiConfig,
} from './voice-ai';
import {
  cancelNativeDownload,
  deleteNativeModel,
  downloadNativeModel,
  isNativeAsrAvailable,
  listNativeModels,
  type DownloadProgressEvent,
  type NativeModelInfo,
} from './native-asr';

function formatMB(bytes: number) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function VoiceAiSettings() {
  const isNative = isNativeAsrAvailable();
  const [cfg, setCfg] = useState<VoiceAiConfig>(() => loadVoiceAiConfig());
  const [savedMsg, setSavedMsg] = useState('');
  const [models, setModels] = useState<NativeModelInfo[]>([]);
  const [modelErr, setModelErr] = useState('');
  const [dlProgress, setDlProgress] = useState<DownloadProgressEvent | null>(null);
  const [busyModelId, setBusyModelId] = useState<string | null>(null);

  const refreshModels = () => {
    void listNativeModels()
      .then(setModels)
      .catch((e) => setModelErr((e as Error).message));
  };

  useEffect(() => {
    refreshModels();
  }, []);

  const patch = (part: Partial<VoiceAiConfig>, autoPersist = false) => {
    setCfg((prev) => {
      const next = { ...prev, ...part };
      if (autoPersist) saveVoiceAiConfig(next);
      return next;
    });
    setSavedMsg('');
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    saveVoiceAiConfig(cfg);
    setSavedMsg('语音转写与翻译配置已保存在本机。');
  };

  const handleDownloadModel = async (modelId: NativeModelId) => {
    setModelErr('');
    setBusyModelId(modelId);
    setDlProgress({
      modelId,
      percent: 1,
      downloadedBytes: 0,
      totalBytes: 0,
      stage: '正在连接国内模型源…',
    });
    try {
      await downloadNativeModel(modelId, (ev) => setDlProgress(ev));
      patch({ asrEngine: 'native-offline', nativeModelId: modelId }, true);
      setSavedMsg('离线语音模型已就绪并设为当前默认引擎，现在断网也能一键转文字。');
    } catch (e) {
      setModelErr((e as Error).message);
    } finally {
      setBusyModelId(null);
      setDlProgress(null);
      refreshModels();
    }
  };

  const handleDeleteModel = async (model: NativeModelInfo) => {
    if (!window.confirm(`删除本地模型「${model.name}」以释放手机空间？之后仍可重新下载。`)) return;
    setModelErr('');
    setBusyModelId(model.id);
    try {
      await deleteNativeModel(model.id);
      setSavedMsg(`已删除模型「${model.name}」。`);
    } catch (e) {
      setModelErr((e as Error).message);
    } finally {
      setBusyModelId(null);
      refreshModels();
    }
  };

  return (
    <form className="ai-settings" onSubmit={handleSave}>
      <div className="offline-note">
        <Sparkles size={20} />
        <div>
          <b>{isNative ? '手机本地离线识别 + 云端 API 双引擎' : '三种方式无缝配合'}</b>
          <p>
            {isNative
              ? '手机端内置原生 Sherpa-ONNX 推理引擎：从国内源下载一次模型后永久断网秒转，无需翻墙或 API Key；也可切换自定义 API。模型独立存放，不会撑大日记备份包。'
              : '网页版支持浏览器实时字幕、桌面 Whisper 模型或自定义 API；打包到安卓手机后自动切换为原生 Sherpa-ONNX 离线引擎（国内直连下载模型）。'}
          </p>
        </div>
      </div>

      <label>
        默认录音语言
        <select value={cfg.speechLang} onChange={(e) => patch({ speechLang: e.target.value })}>
          {SPEECH_LANGS.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>
      </label>

      {!isNative && (
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={cfg.autoLiveTranscribe}
            onChange={(e) => patch({ autoLiveTranscribe: e.target.checked })}
          />
          <span>录音时自动开启浏览器实时字幕</span>
        </label>
      )}

      <label>
        点击「语音转文字」时的识别引擎
        <select
          value={cfg.asrEngine}
          onChange={(e) => patch({ asrEngine: e.target.value as VoiceAiConfig['asrEngine'] })}
        >
          {isNative ? (
            <option value="native-offline">手机本地离线模型（Sherpa-ONNX · 免翻墙免 Key）</option>
          ) : (
            <option value="local-whisper">本地浏览器 Whisper 模型（免 API Key）</option>
          )}
          <option value="api">自定义 OpenAI 兼容 API（硅基流动 / OpenAI / Groq）</option>
        </select>
      </label>

      {cfg.asrEngine === 'native-offline' ? (
        <div className="ai-subbox">
          <div className="model-mgr-head">
            <HardDrive size={15} />
            <b>手机离线语音模型（国内直连 · 下载一次永久离线）</b>
          </div>
          {modelErr && (
            <p role="alert" className="transcript-error">
              {modelErr}
            </p>
          )}
          <div className="model-list">
            {models.map((m) => {
              const isSelected = cfg.nativeModelId === m.id;
              const isDownloading = dlProgress?.modelId === m.id;
              return (
                <div
                  key={m.id}
                  className={'model-card ' + (isSelected ? 'selected' : '')}
                >
                  <div className="model-card-top">
                    <div>
                      <div className="model-title">
                        <strong>{m.name}</strong>
                        <span className={'model-badge ' + (m.downloaded ? 'ready' : '')}>
                          {m.downloaded
                            ? `已就绪 · ${formatMB(m.diskBytes)}`
                            : `约 ${m.sizeMB} MB`}
                        </span>
                      </div>
                      <p className="caption">{m.description}</p>
                    </div>
                  </div>

                  {isDownloading && dlProgress && (
                    <div className="model-progress">
                      <div className="progress-track">
                        <div
                          className="progress-fill"
                          style={{ width: `${Math.max(3, dlProgress.percent)}%` }}
                        />
                      </div>
                      <div className="progress-meta">
                        <span>{dlProgress.stage}</span>
                        <span>
                          {dlProgress.percent}%
                          {dlProgress.totalBytes > 0
                            ? ` · ${formatMB(dlProgress.downloadedBytes)} / ${formatMB(dlProgress.totalBytes)}`
                            : ''}
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="model-actions">
                    {isDownloading ? (
                      <button
                        type="button"
                        className="chip-btn"
                        onClick={() => void cancelNativeDownload()}
                      >
                        <X size={13} />
                        取消下载
                      </button>
                    ) : m.downloaded ? (
                      <>
                        <button
                          type="button"
                          className={'chip-btn ' + (isSelected ? 'accent' : '')}
                          disabled={busyModelId !== null}
                          onClick={() => patch({ nativeModelId: m.id }, true)}
                        >
                          <Check size={13} />
                          {isSelected ? '当前使用中' : '切换使用'}
                        </button>
                        <button
                          type="button"
                          className="chip-btn ghost"
                          disabled={busyModelId !== null}
                          onClick={() => void handleDeleteModel(m)}
                        >
                          <Trash2 size={13} />
                          删除释放空间
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="chip-btn accent"
                        disabled={busyModelId !== null}
                        onClick={() => void handleDownloadModel(m.id)}
                      >
                        <Download size={13} />
                        一键下载离线模型
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : cfg.asrEngine === 'local-whisper' ? (
        <div className="ai-subbox">
          <label>
            本地 Whisper 模型尺寸
            <select
              value={cfg.whisperModel}
              onChange={(e) =>
                patch({ whisperModel: e.target.value as VoiceAiConfig['whisperModel'] })
              }
            >
              <option value="Xenova/whisper-tiny">whisper-tiny（约 40 MB，下载快）</option>
              <option value="Xenova/whisper-base">whisper-base（约 75 MB，中文更准）</option>
            </select>
          </label>
          <label>
            模型下载源（需支持浏览器跨域 CORS）
            <input
              value={cfg.hfMirror}
              onChange={(e) => patch({ hfMirror: e.target.value })}
              placeholder="https://huggingface.co"
            />
          </label>
          <p className="caption">
            提示：安装到安卓手机 APK 后，此处会自动切换为原生 Sherpa-ONNX 离线模型（支持国内直连下载 74 MB 极轻量中文版或 226 MB SenseVoice 标点版）。
          </p>
        </div>
      ) : (
        <div className="ai-subbox">
          <div className="ai-preset-row">
            <span>快捷预设：</span>
            {AI_PRESETS.map((p) => (
              <button
                key={p.name}
                type="button"
                className="chip-btn"
                onClick={() =>
                  patch({
                    apiBaseUrl: p.apiBaseUrl,
                    asrModel: p.asrModel,
                    translateBaseUrl: p.translateBaseUrl,
                    translateModel: p.translateModel,
                  })
                }
              >
                {p.name.split('（')[0]}
              </button>
            ))}
          </div>
          <label>
            语音识别接口地址（Base URL）
            <input
              value={cfg.apiBaseUrl}
              onChange={(e) => patch({ apiBaseUrl: e.target.value })}
              placeholder="https://api.siliconflow.cn/v1"
            />
          </label>
          <label>
            语音识别模型名
            <input
              value={cfg.asrModel}
              onChange={(e) => patch({ asrModel: e.target.value })}
              placeholder="FunAudioLLM/SenseVoiceSmall 或 whisper-1"
            />
          </label>
          <label>
            API Key
            <input
              type="password"
              value={cfg.apiKey}
              onChange={(e) => patch({ apiKey: e.target.value })}
              placeholder="sk-..."
              autoComplete="off"
            />
          </label>
        </div>
      )}

      <label>
        默认翻译目标语言
        <select
          value={cfg.defaultTargetLang}
          onChange={(e) => patch({ defaultTargetLang: e.target.value })}
        >
          {TARGET_LANGS.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>
      </label>

      <label>
        翻译引擎
        <select
          value={cfg.translateEngine}
          onChange={(e) =>
            patch({ translateEngine: e.target.value as VoiceAiConfig['translateEngine'] })
          }
        >
          <option value="free">内置免密钥免费翻译（开箱即用）</option>
          <option value="api">自定义大模型 API 翻译（更贴合阅读日记语境）</option>
        </select>
      </label>

      {cfg.translateEngine === 'api' && (
        <div className="ai-subbox">
          <label>
            翻译接口地址（Base URL）
            <input
              value={cfg.translateBaseUrl}
              onChange={(e) => patch({ translateBaseUrl: e.target.value })}
              placeholder="https://api.siliconflow.cn/v1"
            />
          </label>
          <label>
            翻译模型名
            <input
              value={cfg.translateModel}
              onChange={(e) => patch({ translateModel: e.target.value })}
              placeholder="Qwen/Qwen2.5-7B-Instruct 或 deepseek-chat"
            />
          </label>
          <label>
            翻译 API Key <span>留空则复用上方语音 API Key</span>
            <input
              type="password"
              value={cfg.translateApiKey}
              onChange={(e) => patch({ translateApiKey: e.target.value })}
              placeholder="选填，默认复用上方 Key"
              autoComplete="off"
            />
          </label>
        </div>
      )}

      {savedMsg && (
        <p role="status" className="success">
          {savedMsg}
        </p>
      )}
      <button className="button wide" type="submit">
        <Check size={16} />
        保存语音与翻译配置
      </button>
    </form>
  );
}
