import { useState } from 'react';
import { Check, Sparkles } from 'lucide-react';
import {
  AI_PRESETS,
  SPEECH_LANGS,
  TARGET_LANGS,
  loadVoiceAiConfig,
  saveVoiceAiConfig,
  type VoiceAiConfig,
} from './voice-ai';

export function VoiceAiSettings() {
  const [cfg, setCfg] = useState<VoiceAiConfig>(() => loadVoiceAiConfig());
  const [savedMsg, setSavedMsg] = useState('');

  const patch = (part: Partial<VoiceAiConfig>) => {
    setCfg((prev) => ({ ...prev, ...part }));
    setSavedMsg('');
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    saveVoiceAiConfig(cfg);
    setSavedMsg('语音转写与翻译配置已保存在本机浏览器。');
  };

  return (
    <form className="ai-settings" onSubmit={handleSave}>
      <div className="offline-note">
        <Sparkles size={20} />
        <div>
          <b>三种方式无缝配合</b>
          <p>
            录音时自动启用浏览器实时字幕；录完或上传音频后，支持零密钥本地 Whisper 模型或自定义 OpenAI 兼容接口二次高精度转写与翻译。API Key 仅保存在本机，不会写入日记备份包。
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

      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={cfg.autoLiveTranscribe}
          onChange={(e) => patch({ autoLiveTranscribe: e.target.checked })}
        />
        <span>录音时自动开启浏览器实时字幕</span>
      </label>

      <label>
        点击「语音转文字」时的识别引擎
        <select
          value={cfg.asrEngine}
          onChange={(e) => patch({ asrEngine: e.target.value as VoiceAiConfig['asrEngine'] })}
        >
          <option value="local-whisper">本地浏览器 Whisper 模型（免 API Key，首次需下载模型）</option>
          <option value="api">自定义 OpenAI 兼容 API（准确率最高，速度最快）</option>
        </select>
      </label>

      {cfg.asrEngine === 'local-whisper' ? (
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
