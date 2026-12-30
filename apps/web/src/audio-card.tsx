import { useEffect, useRef, useState } from 'react';
import {
  Headphones,
  Download,
  Languages,
  FileText,
  Pencil,
  Check,
  X,
  Copy,
  ChevronDown,
  ChevronUp,
  ArrowDownToLine,
  Loader2,
} from 'lucide-react';
import { formatDuration, type Media } from '@journal/shared';
import { api, downloadBlob, json, mediaBlob, mediaUrl, queryClient } from './lib';
import {
  TARGET_LANGS,
  ModelNotInstalledError,
  langLabel,
  loadVoiceAiConfig,
  suggestTargetLang,
  transcribeAudioBlob,
  translateText,
} from './voice-ai';

let activeAudio: HTMLAudioElement | null = null;

export type AudioTextPatch = {
  name?: string;
  transcript?: string;
  transcriptLang?: string;
  translation?: string;
  translationLang?: string;
};

type AudioCardProps = {
  src: string;
  name: string;
  duration?: number | null;
  transcript?: string;
  transcriptLang?: string;
  translation?: string;
  translationLang?: string;
  /** 草稿态传 blob（以及可选 localBlobId）；已保存态传 media */
  blob?: Blob;
  localBlobId?: string;
  media?: Media;
  compact?: boolean;
  editableTitle?: boolean;
  onUpdate?: (patch: AudioTextPatch) => void;
  onInsertReflection?: (text: string) => void;
  onRemove?: () => void;
};

function fileExtensionForAudio(mime?: string, fallbackName?: string) {
  const lower = (mime || '').toLowerCase();
  if (lower.includes('mp4') || lower.includes('m4a')) return 'm4a';
  if (lower.includes('mpeg')) return 'mp3';
  if (lower.includes('wav')) return 'wav';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('flac')) return 'flac';
  if (lower.includes('aac')) return 'aac';
  const ext = fallbackName?.split('.').pop()?.toLowerCase();
  if (ext && ['webm', 'm4a', 'mp3', 'wav', 'ogg', 'flac', 'aac'].includes(ext)) return ext;
  return 'webm';
}

export function AudioCard({
  src,
  name,
  duration,
  transcript = '',
  transcriptLang = '',
  translation = '',
  translationLang = '',
  blob,
  localBlobId,
  media,
  compact = false,
  editableTitle = false,
  onUpdate,
  onInsertReflection,
  onRemove,
}: AudioCardProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [rate, setRate] = useState('1');
  const [targetLang, setTargetLang] = useState(() =>
    translationLang || suggestTargetLang(transcript, loadVoiceAiConfig().defaultTargetLang),
  );
  const [editing, setEditing] = useState(false);
  const [draftTranscript, setDraftTranscript] = useState(transcript);
  const [draftTranslation, setDraftTranslation] = useState(translation);
  const [collapsed, setCollapsed] = useState(false);
  const [busyTask, setBusyTask] = useState<'transcribe' | 'translate' | 'download' | 'save' | null>(null);
  const [progressText, setProgressText] = useState('');
  const [error, setError] = useState('');
  const [needModelDownload, setNeedModelDownload] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setDraftTranscript(transcript);
    if (transcript && !translationLang) {
      setTargetLang(suggestTargetLang(transcript, loadVoiceAiConfig().defaultTargetLang));
    }
  }, [transcript, translationLang]);

  useEffect(() => {
    setDraftTranslation(translation);
  }, [translation]);

  useEffect(
    () => () => {
      if (activeAudio === audioRef.current) activeAudio = null;
    },
    [],
  );

  const applyRate = () => {
    if (audioRef.current) audioRef.current.playbackRate = Number(rate);
  };

  useEffect(applyRate, [rate, src]);

  const persistPatch = async (patch: AudioTextPatch) => {
    if (onUpdate) {
      onUpdate(patch);
      return;
    }
    if (!media) return;
    setBusyTask('save');
    try {
      await api<Media>('/media/' + media.id, { method: 'PATCH', body: json(patch) });
      await queryClient.invalidateQueries();
    } finally {
      setBusyTask(null);
    }
  };

  const resolveBlob = async (): Promise<Blob> => {
    if (blob) return blob;
    if (media) return mediaBlob(media.id, media.mime);
    throw new Error('找不到原始音频文件');
  };

  const handleDownload = async () => {
    setError('');
    setBusyTask('download');
    try {
      const b = await resolveBlob();
      const safeTitle = (name || '阅读声音').replace(/[\\/:*?"<>|]/g, '_');
      const ext = fileExtensionForAudio(b.type || media?.mime, name);
      const filename = safeTitle.toLowerCase().endsWith('.' + ext) ? safeTitle : `${safeTitle}.${ext}`;
      downloadBlob(filename, b);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyTask(null);
    }
  };

  const handleTranscribe = async () => {
    setError('');
    setNeedModelDownload(false);
    setProgressText('准备语音识别…');
    setBusyTask('transcribe');
    try {
      const b = await resolveBlob();
      const res = await transcribeAudioBlob(b, {
        mediaId: media?.id || localBlobId,
        onProgress: (label) => setProgressText(label),
      });
      setDraftTranscript(res.text);
      const nextTarget = suggestTargetLang(res.text, loadVoiceAiConfig().defaultTargetLang);
      setTargetLang(nextTarget);
      await persistPatch({ transcript: res.text, transcriptLang: res.lang });
      setCollapsed(false);
    } catch (e) {
      if (e instanceof ModelNotInstalledError) setNeedModelDownload(true);
      setError((e as Error).message);
    } finally {
      setBusyTask(null);
      setProgressText('');
    }
  };

  const handleTranslate = async () => {
    const sourceText = (editing ? draftTranscript : transcript).trim();
    if (!sourceText) {
      setError('请先点击「语音转文字」或手动输入录音内容，再进行翻译');
      return;
    }
    setError('');
    setBusyTask('translate');
    try {
      const res = await translateText(sourceText, targetLang, transcriptLang || undefined);
      setDraftTranslation(res.translation);
      await persistPatch({
        ...(editing ? { transcript: sourceText } : {}),
        translation: res.translation,
        translationLang: res.targetLang,
      });
      setCollapsed(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyTask(null);
    }
  };

  const handleSaveManual = async () => {
    setError('');
    try {
      await persistPatch({
        transcript: draftTranscript.trim(),
        translation: draftTranslation.trim(),
        ...(draftTranslation.trim() ? { translationLang: targetLang } : {}),
      });
      setEditing(false);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const durationText = formatDuration(duration ?? media?.duration);
  const canPersistText = Boolean(onUpdate || media);
  const hasText = Boolean(transcript || translation);
  const effectiveSrc = src || (media ? mediaUrl(media.id) : '');

  return (
    <div className="audio-card">
      <div className="audio-player">
        <div className="audio-label">
          <Headphones size={16} />
          {editableTitle && onUpdate ? (
            <input
              className="audio-title-input"
              aria-label="录音标题"
              maxLength={200}
              value={name}
              onChange={(e) => onUpdate({ name: e.target.value })}
            />
          ) : (
            <span title={name}>{name || '留下的声音'}</span>
          )}
          {durationText && <em className="audio-duration">{durationText}</em>}
          <select
            aria-label="播放速度"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
          >
            <option value="0.75">0.75×</option>
            <option value="1">1×</option>
            <option value="1.25">1.25×</option>
            <option value="1.5">1.5×</option>
            <option value="2">2×</option>
          </select>
          <button
            type="button"
            className="icon-button audio-mini-btn"
            aria-label="下载这段音频"
            title="下载音频"
            disabled={busyTask === 'download'}
            onClick={() => void handleDownload()}
          >
            <Download size={14} />
          </button>
          {onRemove && (
            <button
              type="button"
              className="icon-button audio-mini-btn"
              aria-label={'删除' + name}
              title="删除这段声音"
              onClick={onRemove}
            >
              <X size={15} />
            </button>
          )}
        </div>

        {effectiveSrc ? (
          <audio
            ref={audioRef}
            controls
            preload="metadata"
            src={effectiveSrc}
            onLoadedMetadata={applyRate}
            onPlay={(e) => {
              applyRate();
              if (activeAudio && activeAudio !== e.currentTarget) activeAudio.pause();
              activeAudio = e.currentTarget;
            }}
          />
        ) : (
          <p className="caption audio-missing">音频文件暂不可用，可从备份恢复。</p>
        )}

        {!compact && canPersistText && (
          <div className="transcript-panel">
            <div className="transcript-toolbar">
              <button
                type="button"
                className="chip-btn"
                disabled={busyTask !== null}
                onClick={() => void handleTranscribe()}
              >
                {busyTask === 'transcribe' ? <Loader2 size={13} className="spin" /> : <FileText size={13} />}
                {transcript ? '重新转写' : '语音转文字'}
              </button>

              <div className="translate-group">
                <select
                  aria-label="翻译目标语言"
                  value={targetLang}
                  onChange={(e) => setTargetLang(e.target.value)}
                  disabled={busyTask !== null}
                >
                  {TARGET_LANGS.map((l) => (
                    <option key={l.code} value={l.code}>
                      译为 {l.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="chip-btn accent"
                  disabled={busyTask !== null}
                  onClick={() => void handleTranslate()}
                >
                  {busyTask === 'translate' ? <Loader2 size={13} className="spin" /> : <Languages size={13} />}
                  一键翻译
                </button>
              </div>

              <button
                type="button"
                className="chip-btn"
                disabled={busyTask !== null}
                onClick={() => {
                  setEditing((v) => !v);
                  setCollapsed(false);
                }}
              >
                <Pencil size={13} />
                {editing ? '取消编辑' : hasText ? '编辑文字' : '手动补充'}
              </button>

              {onInsertReflection && transcript && (
                <button
                  type="button"
                  className="chip-btn"
                  onClick={() => onInsertReflection(transcript)}
                >
                  <ArrowDownToLine size={13} />
                  写入感受
                </button>
              )}

              {hasText && !editing && (
                <button
                  type="button"
                  className="chip-btn ghost"
                  onClick={() => setCollapsed((v) => !v)}
                >
                  {collapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
                  {collapsed ? '展开文字' : '收起'}
                </button>
              )}
            </div>

            {progressText && <p className="transcript-progress">{progressText}</p>}
            {error && (
              <div role="alert" className="transcript-error">
                <span>{error}</span>
                {needModelDownload && (
                  <div className="transcript-error-action">
                    <button
                      type="button"
                      className="chip-btn accent"
                      onClick={() => window.dispatchEvent(new Event('open-voice-settings'))}
                    >
                      <Download size={13} />
                      去下载手机离线模型（国内直连）
                    </button>
                  </div>
                )}
              </div>
            )}

            {editing ? (
              <div className="transcript-editor">
                <label>
                  语音文字（原文）
                  <textarea
                    rows={3}
                    value={draftTranscript}
                    placeholder="这里显示录音转写内容，也可以直接手动输入或修正错字…"
                    onChange={(e) => setDraftTranscript(e.target.value)}
                  />
                </label>
                <label>
                  译文（{langLabel(targetLang)}）
                  <textarea
                    rows={2}
                    value={draftTranslation}
                    placeholder="点击上方「一键翻译」自动生成，或手动编辑译文…"
                    onChange={(e) => setDraftTranslation(e.target.value)}
                  />
                </label>
                <div className="actions">
                  <button
                    type="button"
                    className="button small-btn"
                    disabled={busyTask === 'save'}
                    onClick={() => void handleSaveManual()}
                  >
                    <Check size={14} />
                    保存文字
                  </button>
                </div>
              </div>
            ) : (
              hasText &&
              !collapsed && (
                <div className="transcript-body">
                  {transcript && (
                    <div className="transcript-block">
                      <div className="transcript-head">
                        <span>录音文字</span>
                        <button
                          type="button"
                          className="chip-btn ghost"
                          onClick={() =>
                            void navigator.clipboard
                              .writeText(translation ? `${transcript}\n\n${translation}` : transcript)
                              .then(() => {
                                setCopied(true);
                                setTimeout(() => setCopied(false), 1500);
                              })
                              .catch(() => {})
                          }
                        >
                          <Copy size={12} />
                          {copied ? '已复制' : '复制'}
                        </button>
                      </div>
                      <p>{transcript}</p>
                    </div>
                  )}
                  {translation && (
                    <div className="translation-block">
                      <span className="translation-badge">
                        译文 · {langLabel(translationLang || targetLang)}
                      </span>
                      <p>{translation}</p>
                    </div>
                  )}
                </div>
              )
            )}
          </div>
        )}

        {compact && hasText && (
          <div className="transcript-compact">
            {transcript && <p className="clamp">{transcript}</p>}
            {translation && <p className="clamp translation-compact">{translation}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
