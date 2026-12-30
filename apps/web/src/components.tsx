import { useEffect, useRef, useState, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  X,
  Mic,
  Pause,
  Play,
  Square,
  BookOpen,
  ArrowRight,
  Captions,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { brand, limits, type Entry } from '@journal/shared';
import { mediaUrl, type Attachment } from './lib';
import { AudioCard, type AudioTextPatch } from './audio-card';
import {
  SPEECH_LANGS,
  createLiveTranscriber,
  loadVoiceAiConfig,
  supportsLiveSpeech,
  type LiveTranscriber,
} from './voice-ai';

export { AudioCard } from './audio-card';

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="modal">
          <div className="modal-head">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close className="icon-button" aria-label="关闭">
              <X size={20} />
            </Dialog.Close>
          </div>
          <Dialog.Description className={description ? 'muted' : 'sr-only'}>
            {description || title}
          </Dialog.Description>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function ErrorText({ error }: { error: unknown }) {
  return error ? (
    <p role="alert" className="error">
      {error instanceof Error ? error.message : String(error)}
    </p>
  ) : null;
}

export function Empty({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <BookOpen size={28} strokeWidth={1.2} />
      </span>
      <h3>{title}</h3>
      <p>{children}</p>
      {action}
    </div>
  );
}

export function Cover({
  title,
  kind = 'book',
  small = false,
}: {
  title: string;
  kind?: string;
  small?: boolean;
}) {
  return (
    <div
      className={
        'cover ' +
        (small ? 'small ' : '') +
        'cover-' +
        (Array.from(title).reduce((n, s) => n + s.charCodeAt(0), 0) % 4)
      }
    >
      <div className="cover-top">{kind === 'book' ? 'READING NOTES' : 'LITTLE DISCOVERIES'}</div>
      <span>{title}</span>
      <div className="cover-bottom">{brand.name} · 私人阅读手记</div>
    </div>
  );
}

export function useBlobUrl(blob?: Blob) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!blob) {
      setUrl('');
      return;
    }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

export function AttachmentPreview({
  item,
  onRemove,
  onUpdate,
  onInsertReflection,
}: {
  item: Attachment;
  onRemove?: () => void;
  onUpdate?: (patch: AudioTextPatch) => void;
  onInsertReflection?: (text: string) => void;
}) {
  const blobUrl = useBlobUrl(item.blob);
  const src = item.media ? mediaUrl(item.media.id) : blobUrl;
  if (item.kind === 'audio') {
    return (
      <div className="attachment audio">
        <AudioCard
          src={src}
          name={item.name}
          duration={item.duration ?? item.media?.duration}
          transcript={item.transcript ?? item.media?.transcript}
          transcriptLang={item.transcriptLang ?? item.media?.transcriptLang}
          translation={item.translation ?? item.media?.translation}
          translationLang={item.translationLang ?? item.media?.translationLang}
          blob={item.blob}
          localBlobId={item.localBlobId}
          media={item.media}
          editableTitle={Boolean(onUpdate)}
          onUpdate={onUpdate}
          onInsertReflection={onInsertReflection}
          onRemove={onRemove}
        />
      </div>
    );
  }
  return (
    <div className="attachment image">
      {src ? (
        <a href={src} target="_blank" rel="noreferrer">
          <img src={src} alt={item.name} />
        </a>
      ) : (
        <div className="image-missing">图片文件暂不可用</div>
      )}
      {onRemove && (
        <button
          type="button"
          className="icon-button remove"
          aria-label={'删除' + item.name}
          onClick={onRemove}
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
}

export function EntryCard({
  entry,
  compact = false,
  showLink = true,
}: {
  entry: Entry;
  compact?: boolean;
  showLink?: boolean;
}) {
  const audios = entry.media.filter((m) => m.kind === 'audio');
  const visibleAudios = compact ? audios.slice(0, 1) : audios;
  return (
    <article className="entry-card">
      <div className="entry-meta">
        <span>
          {new Date(entry.date + 'T12:00:00').toLocaleDateString('zh-CN', {
            month: 'long',
            day: 'numeric',
            year: 'numeric',
          })}
        </span>
        <span>{entry.progress}</span>
      </div>
      {entry.collection && (
        <Link className="entry-source" to={'/shelf/' + entry.collectionId}>
          {entry.collection.title}
        </Link>
      )}
      {entry.quotes.slice(0, compact ? 1 : 30).map((q, i) => (
        <blockquote key={i}>{q}</blockquote>
      ))}
      {entry.reflection && (
        <p className={compact ? 'reflection clamp' : 'reflection'}>{entry.reflection}</p>
      )}
      {visibleAudios.map((m, idx) => (
        <AudioCard
          key={m.id}
          src={mediaUrl(m.id)}
          name={m.name || `留下的声音 ${idx + 1}`}
          duration={m.duration}
          transcript={m.transcript}
          transcriptLang={m.transcriptLang}
          translation={m.translation}
          translationLang={m.translationLang}
          media={m}
          compact={compact}
        />
      ))}
      {compact && audios.length > 1 && (
        <p className="caption">还有 {audios.length - 1} 段声音，打开这一页查看全部</p>
      )}
      {!compact && (
        <div className="image-grid">
          {entry.media
            .filter((m) => m.kind === 'image')
            .map((m) => (
              <AttachmentPreview
                key={m.id}
                item={{ key: m.id, name: m.name, kind: 'image', media: m }}
              />
            ))}
        </div>
      )}
      {showLink && (
        <Link className="text-link" to={'/entries/' + entry.id}>
          打开这一页 <ArrowRight size={14} />
        </Link>
      )}
    </article>
  );
}

export type RecordedAudio = {
  blob: Blob;
  duration: number;
  transcript?: string;
  transcriptLang?: string;
};

export function Recorder({
  onAdd,
  onBusy,
  disabled = false,
}: {
  onAdd: (audio: RecordedAudio) => void;
  onBusy: (busy: boolean) => void;
  disabled?: boolean;
}) {
  const initialCfg = loadVoiceAiConfig();
  const [open, setOpen] = useState(false),
    [state, setState] = useState<'idle' | 'starting' | 'recording' | 'paused'>('idle'),
    [seconds, setSeconds] = useState(0),
    [error, setError] = useState(''),
    [liveHint, setLiveHint] = useState(''),
    [liveFinal, setLiveFinal] = useState(''),
    [liveInterim, setLiveInterim] = useState(''),
    [speechLang, setSpeechLang] = useState(initialCfg.speechLang),
    [liveEnabled, setLiveEnabled] = useState(initialCfg.autoLiveTranscribe && supportsLiveSpeech()),
    [levels, setLevels] = useState<number[]>(() => Array(12).fill(14));

  const recorder = useRef<MediaRecorder | null>(null),
    stream = useRef<MediaStream | null>(null),
    chunks = useRef<Blob[]>([]),
    timer = useRef<ReturnType<typeof setInterval> | null>(null),
    meterTimer = useRef<ReturnType<typeof setInterval> | null>(null),
    audioCtx = useRef<AudioContext | null>(null),
    transcriber = useRef<LiveTranscriber | null>(null),
    elapsed = useRef(0),
    started = useRef(0),
    alive = useRef(true),
    bytes = useRef(0),
    capturedTranscript = useRef('');

  const stopMeter = () => {
    if (meterTimer.current) clearInterval(meterTimer.current);
    meterTimer.current = null;
    if (audioCtx.current) {
      void audioCtx.current.close().catch(() => {});
      audioCtx.current = null;
    }
    setLevels(Array(12).fill(14));
  };

  const stopTracks = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    stopMeter();
  };

  const startMeter = (s: MediaStream) => {
    if (typeof AudioContext === 'undefined') return;
    try {
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(s);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      audioCtx.current = ctx;
      const bins = new Uint8Array(analyser.frequencyBinCount);
      meterTimer.current = setInterval(() => {
        if (recorder.current?.state !== 'recording') return;
        analyser.getByteFrequencyData(bins);
        const next = Array.from({ length: 12 }, (_, i) => {
          const v = bins[i + 1] || 0;
          return Math.max(12, Math.min(100, Math.round((v / 255) * 100)));
        });
        setLevels(next);
      }, 90);
    } catch {
      /* AudioContext optional for level visualization */
    }
  };

  const finish = () => {
    if (transcriber.current) {
      capturedTranscript.current = transcriber.current.stop();
      transcriber.current = null;
    }
    if (recorder.current && recorder.current.state === 'recording') {
      elapsed.current += performance.now() - started.current;
    }
    if (recorder.current && recorder.current.state !== 'inactive') {
      recorder.current.stop();
    } else {
      stopTracks();
    }
  };

  useEffect(() => {
    const background = () => {
      if (recorder.current && recorder.current.state !== 'inactive') finish();
    };
    window.addEventListener('journal-background', background);
    return () => window.removeEventListener('journal-background', background);
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (transcriber.current) {
        transcriber.current.stop();
        transcriber.current = null;
      }
      if (recorder.current && recorder.current.state !== 'inactive') recorder.current.stop();
      stopTracks();
    };
  }, []);

  useEffect(() => {
    onBusy(state !== 'idle');
    const fn = (e: BeforeUnloadEvent) => {
      if (state !== 'idle') {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', fn);
    return () => window.removeEventListener('beforeunload', fn);
  }, [state, onBusy]);

  const start = async () => {
    setError('');
    setLiveHint('');
    setLiveFinal('');
    setLiveInterim('');
    capturedTranscript.current = '';
    setState('starting');
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
        throw new Error('当前环境无法直接录音，请使用 HTTPS 或上传已有音频');
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!alive.current) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = s;
      const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((m) =>
        MediaRecorder.isTypeSupported(m),
      );
      const r = new MediaRecorder(s, mime ? { mimeType: mime } : undefined);
      recorder.current = r;
      chunks.current = [];
      elapsed.current = 0;
      bytes.current = 0;
      started.current = performance.now();
      setSeconds(0);

      r.ondataavailable = (e) => {
        if (e.data.size) {
          chunks.current.push(e.data);
          bytes.current += e.data.size;
        }
        if (bytes.current >= limits.audioBytes) finish();
      };

      r.onstop = () => {
        stopTracks();
        if (!alive.current) return;
        const blob = new Blob(chunks.current, { type: r.mimeType || mime || 'audio/webm' });
        const duration = Math.max(0.5, Math.round((elapsed.current / 1000) * 10) / 10);
        setState('idle');
        if (!blob.size) {
          setError('录音时间过短，未采集到声音，请重新录制。');
          return;
        }
        const transcript = capturedTranscript.current.trim();
        onAdd({
          blob,
          duration,
          ...(transcript ? { transcript, transcriptLang: speechLang } : {}),
        });
        setOpen(false);
      };

      r.onerror = () => {
        setError('录音被中断，已保留收到的声音片段');
        finish();
      };

      const track = s.getAudioTracks()[0];
      if (track) {
        track.onended = () => {
          if (r.state !== 'inactive') finish();
        };
      }

      r.start(250);
      setState('recording');
      startMeter(s);

      if (liveEnabled && supportsLiveSpeech()) {
        const lt = createLiveTranscriber(speechLang, {
          onUpdate: (finalText, interim) => {
            setLiveFinal(finalText);
            setLiveInterim(interim);
            capturedTranscript.current = (finalText + interim).trim();
          },
          onHint: (msg) => setLiveHint(msg),
        });
        transcriber.current = lt;
        lt.start();
      }

      timer.current = setInterval(() => {
        const sec =
          (elapsed.current + (r.state === 'recording' ? performance.now() - started.current : 0)) /
          1000;
        setSeconds(Math.floor(sec));
        if (sec >= limits.audioSeconds) finish();
      }, 250);
    } catch (e) {
      stopTracks();
      setState('idle');
      setError(
        e instanceof DOMException && e.name === 'NotAllowedError'
          ? '麦克风权限未开启。可以在浏览器设置中允许，或上传已有录音。'
          : e instanceof Error
            ? e.message
            : '暂时无法录音',
      );
    }
  };

  const pause = () => {
    const r = recorder.current;
    if (!r) return;
    if (r.state === 'recording') {
      elapsed.current += performance.now() - started.current;
      r.pause();
      transcriber.current?.pause();
      setLevels(Array(12).fill(14));
      setState('paused');
    } else if (r.state === 'paused') {
      started.current = performance.now();
      r.resume();
      transcriber.current?.resume();
      setState('recording');
    }
  };

  return (
    <>
      <button
        type="button"
        className="button secondary"
        disabled={disabled}
        title={disabled ? `本页已达 ${limits.audios} 段录音上限，可保存后再开新页` : '录制一段阅读声音'}
        onClick={() => {
          const cfg = loadVoiceAiConfig();
          setSpeechLang(cfg.speechLang);
          setLiveEnabled(cfg.autoLiveTranscribe && supportsLiveSpeech());
          setSeconds(0);
          setError('');
          setLiveHint('');
          setLiveFinal('');
          setLiveInterim('');
          setOpen(true);
        }}
      >
        <Mic size={17} />
        录一段声音
      </button>
      <Modal
        open={open}
        onOpenChange={(v) => {
          if (!v && state !== 'idle') {
            if (state === 'starting') return;
            if (!window.confirm('结束录音并保留这段声音？')) return;
            finish();
            return;
          }
          setOpen(v);
        }}
        title="留一段此刻的声音"
        description="读一段喜欢的文字，或只是说说今天的感受。"
      >
        <div className="recorder">
          <div className={'record-orb ' + (state === 'recording' ? 'live' : '')}>
            <Mic size={36} strokeWidth={1} />
          </div>
          <div className="record-time">
            {String(Math.floor(seconds / 60)).padStart(2, '0')}:
            {String(seconds % 60).padStart(2, '0')}
          </div>
          {state === 'recording' && (
            <div className="live-wave" aria-hidden="true">
              {levels.map((h, i) => (
                <i key={i} style={{ height: `${Math.max(14, h)}%` }} />
              ))}
            </div>
          )}
          <p className="muted">
            {state === 'paused'
              ? '暂停一下，也很好。'
              : state === 'recording'
                ? '慢慢读，这一刻属于你。'
                : '不需要完美，真实就很好。'}
          </p>

          {state === 'idle' && (
            <div className="recorder-options">
              {supportsLiveSpeech() ? (
                <label className="checkbox-row compact-check">
                  <input
                    type="checkbox"
                    checked={liveEnabled}
                    onChange={(e) => setLiveEnabled(e.target.checked)}
                  />
                  <Captions size={14} />
                  <span>边录边转文字</span>
                </label>
              ) : (
                <span className="caption">录完后在下方一键离线转文字</span>
              )}
              <select
                aria-label="录音语言"
                value={speechLang}
                onChange={(e) => setSpeechLang(e.target.value)}
              >
                {SPEECH_LANGS.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {(liveFinal || liveInterim) && (
            <div className="live-transcript-box" aria-live="polite">
              <span>{liveFinal}</span>
              <span className="interim">{liveInterim}</span>
            </div>
          )}
          {liveHint && <p className="caption">{liveHint}</p>}

          <div className="actions">
            {state === 'idle' ? (
              <button type="button" className="button" onClick={start}>
                <Mic size={16} />
                开始录音
              </button>
            ) : state === 'starting' ? (
              <p>正在等待麦克风权限…</p>
            ) : (
              <>
                <button type="button" className="button secondary" onClick={pause}>
                  {state === 'paused' ? <Play size={16} /> : <Pause size={16} />}{' '}
                  {state === 'paused' ? '继续' : '暂停'}
                </button>
                <button type="button" className="button" onClick={finish}>
                  <Square size={16} />
                  结束并保留
                </button>
              </>
            )}
          </div>
          <ErrorText error={error} />
          <p className="caption">
            每段最长 {Math.round(limits.audioSeconds / 60)} 分钟 · 单页支持 {limits.audios} 段 · 录完支持本地/API 二次转写与翻译
          </p>
        </div>
      </Modal>
    </>
  );
}
