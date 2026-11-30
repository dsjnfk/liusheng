import { useEffect, useRef, useState, useCallback, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useBlocker } from 'react-router-dom';
import { ArrowLeft, Plus, Quote, Feather, ImagePlus, Upload, Cloud, Check, X } from 'lucide-react';
import { localDate, limits, type Entry, type Media } from '@journal/shared';
import { useUser } from './main';
import {
  api,
  json,
  queryClient,
  readDraft,
  writeDraft,
  removeDraft,
  type Draft,
  type Attachment,
  ApiError,
  offline,
  mediaBlob,
} from './lib';
import { AttachmentPreview, Recorder, ErrorText, Modal, type RecordedAudio } from './components';
import type { AudioTextPatch } from './audio-card';
import { useCollections } from './pages';

const fromEntry = (e: Entry): Draft => ({
  id: e.id,
  collectionId: e.collectionId,
  date: e.date,
  progress: e.progress,
  quotes: e.quotes.length ? e.quotes : [''],
  reflection: e.reflection,
  version: e.version,
  mutationId: crypto.randomUUID(),
  attachments: e.media.map((m) => ({
    key: m.id,
    kind: m.kind,
    name: m.name,
    duration: m.duration,
    transcript: m.transcript,
    transcriptLang: m.transcriptLang,
    translation: m.translation,
    translationLang: m.translationLang,
    media: m,
  })),
});

const hasDraftContent = (d: Draft) =>
  Boolean(
    d.reflection.trim() ||
      d.progress.trim() ||
      d.quotes.some((q) => q.trim()) ||
      d.attachments.length > 0,
  );

const AUDIO_EXT_RE = /\.(webm|m4a|mp4|mp3|wav|ogg|opus|flac|aac)$/i;
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif)$/i;

export function Editor() {
  const { id, collectionId } = useParams(),
    user = useUser(),
    navigate = useNavigate(),
    cs = useCollections();
  const key = user.id + ':' + (id || 'new:' + collectionId);
  const [draft, setDraft] = useState<Draft | null>(null),
    [error, setError] = useState(''),
    [status, setStatus] = useState(''),
    [busy, setBusy] = useState(false),
    [recording, setRecording] = useState(false),
    [conflict, setConflict] = useState(false),
    [current, setCurrent] = useState<Entry | null>(null);

  const latest = useRef<Draft | null>(null),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null),
    saved = useRef(false),
    dirty = useRef(false),
    localDraftOk = useRef(true),
    mounted = useRef(true),
    saving = useRef(false),
    writeQueue = useRef<Promise<unknown>>(Promise.resolve());

  const persist = useCallback(
    (d: Draft) => {
      writeQueue.current = writeQueue.current
        .catch(() => {})
        .then(() => {
          if (!id && !hasDraftContent(d)) return removeDraft(key);
          return writeDraft(key, d);
        })
        .then(() => {
          localDraftOk.current = true;
        })
        .catch((err) => {
          localDraftOk.current = false;
          throw err;
        });
      return writeQueue.current;
    },
    [id, key],
  );

  useEffect(() => {
    const discard = (event: Event) => {
      saved.current = true;
      if (timer.current) clearTimeout(timer.current);
      (event as CustomEvent<Promise<unknown>[]>).detail.push(writeQueue.current);
    };
    window.addEventListener('discard-drafts', discard);
    return () => window.removeEventListener('discard-drafts', discard);
  }, []);

  const update = (fn: (d: Draft) => Draft) => {
    const d = latest.current;
    if (!d) return d;
    const next = { ...fn(d), mutationId: crypto.randomUUID() };
    dirty.current = true;
    latest.current = next;
    setDraft(next);
  };

  useEffect(() => {
    const flush = () => {
      if (latest.current && dirty.current && !saved.current && !saving.current) {
        if (timer.current) clearTimeout(timer.current);
        void persist(latest.current).catch(() => setError('草稿未能保存，请检查设备剩余空间。'));
      }
    };
    const visibility = () => {
      if (document.hidden) flush();
    };
    window.addEventListener('journal-background', flush);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('journal-background', flush);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [persist]);

  useEffect(() => {
    let active = true;
    mounted.current = true;
    dirty.current = false;
    saved.current = false;
    (async () => {
      try {
        const cached = await readDraft(key).catch(() => {
          setError(
            offline
              ? '草稿暂不可用，请检查设备剩余空间并及时保存。'
              : '本机草稿暂不可用，请保持页面打开，并及时保存到云端。',
          );
          return undefined;
        });
        let data = cached && (id || hasDraftContent(cached)) ? cached : undefined;
        if (!data) {
          if (cached && !id) await removeDraft(key).catch(() => {});
          data = id
            ? fromEntry(await api<Entry>('/entries/' + id))
            : {
                id: crypto.randomUUID(),
                collectionId: collectionId!,
                date: localDate(),
                progress: '',
                quotes: [''],
                reflection: '',
                attachments: [],
                version: 0,
                mutationId: crypto.randomUUID(),
              };
        }
        if (active) {
          latest.current = data;
          setDraft(data);
          if (cached && (id || hasDraftContent(cached))) setStatus('已恢复本机草稿');
        }
      } catch (e) {
        if (active) setError((e as Error).message);
      }
    })();
    return () => {
      active = false;
      mounted.current = false;
      if (timer.current) clearTimeout(timer.current);
      if (latest.current && dirty.current && !saved.current)
        void persist(latest.current).catch(() => {});
    };
  }, [id, collectionId, key, persist]);

  useEffect(() => {
    if (!draft || !dirty.current || saved.current || saving.current) return;
    if (!id && !hasDraftContent(draft)) {
      timer.current = setTimeout(() => {
        void removeDraft(key).catch(() => {});
        if (mounted.current) setStatus('内容仅你可见');
      }, 600);
      return () => {
        if (timer.current) clearTimeout(timer.current);
      };
    }
    setStatus('正在保留草稿…');
    timer.current = setTimeout(() => {
      void persist(draft)
        .then(() => {
          if (mounted.current) setStatus('本机草稿已保留');
        })
        .catch(() => {
          if (mounted.current) {
            setStatus('本机草稿未能保存');
            setError(
              offline
                ? '草稿未能保存，请检查设备剩余空间，暂时不要关闭应用。'
                : '设备存储不足或浏览器禁止保存草稿。请保持页面打开并尝试保存到云端。',
            );
          }
        });
    }, 1000);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [draft, id, key, persist]);

  useEffect(() => {
    const fn = (e: BeforeUnloadEvent) => {
      if (!saved.current && dirty.current && latest.current && (id || hasDraftContent(latest.current))) {
        e.preventDefault();
        e.returnValue = '';
        void persist(latest.current).catch(() => {});
      }
    };
    window.addEventListener('beforeunload', fn);
    return () => window.removeEventListener('beforeunload', fn);
  }, [id, persist]);

  const blocker = useBlocker(() => !saved.current && (recording || saving.current));
  useEffect(() => {
    if (blocker.state === 'blocked') {
      setError(
        recording ? '请先结束录音并保留声音，再离开这一页。' : '正在保存，请等这一页保存完成。',
      );
      blocker.reset();
    }
  }, [blocker, recording]);

  const addFiles = (files: File[] | Blob[], kind: 'image' | 'audio', clearErr = true): string => {
    if (!latest.current || !files.length) return '';
    if (clearErr) setError('');
    const list = latest.current.attachments,
      cap = kind === 'image' ? limits.images : limits.audios,
      size = kind === 'image' ? limits.imageBytes : limits.audioBytes;
    if (list.filter((a) => a.kind === kind).length + files.length > cap) {
      const msg = `每页最多 ${cap} ${kind === 'image' ? '张图片' : '段声音'}`;
      setError(msg);
      return msg;
    }
    if (files.some((f) => f.size > size)) {
      const msg = kind === 'image' ? '图片每张最多 10 MB' : '音频每段最多 50 MB';
      setError(msg);
      return msg;
    }
    const existingAudioCount = list.filter((a) => a.kind === 'audio').length;
    update((d) => ({
      ...d,
      attachments: [
        ...d.attachments,
        ...files.map((blob, i) => ({
          key: crypto.randomUUID(),
          kind,
          blob,
          name:
            blob instanceof File
              ? blob.name
              : `${localDate()} · 阅读声音 ${existingAudioCount + i + 1}`,
        })),
      ],
    }));
    if (offline && latest.current)
      void persist(latest.current).catch(() => setError('附件草稿未能保存，请检查设备剩余空间。'));
    return '';
  };

  const addRecordedAudio = (recorded: RecordedAudio) => {
    if (!latest.current) return;
    setError('');
    const audioCount = latest.current.attachments.filter((a) => a.kind === 'audio').length;
    if (audioCount >= limits.audios) {
      setError(`每页最多 ${limits.audios} 段声音`);
      return;
    }
    if (recorded.blob.size > limits.audioBytes) {
      setError('音频每段最多 50 MB');
      return;
    }
    update((d) => ({
      ...d,
      attachments: [
        ...d.attachments,
        {
          key: crypto.randomUUID(),
          kind: 'audio',
          blob: recorded.blob,
          duration: recorded.duration,
          transcript: recorded.transcript,
          transcriptLang: recorded.transcriptLang,
          name: `${localDate()} · 阅读声音 ${audioCount + 1}`,
        },
      ],
    }));
    if (offline && latest.current)
      void persist(latest.current).catch(() => setError('附件草稿未能保存，请检查设备剩余空间。'));
  };

  const patchAttachment = (attKey: string, patch: AudioTextPatch) => {
    update((d) => ({
      ...d,
      attachments: d.attachments.map((a) =>
        a.key === attKey ? { ...a, ...patch, dirty: a.media ? true : a.dirty } : a,
      ),
    }));
  };

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!latest.current || saving.current || recording) return;
    const snapshot = {
      ...latest.current,
      attachments: latest.current.attachments.map((a) => ({ ...a })),
    };
    if (
      !snapshot.reflection.trim() &&
      !snapshot.quotes.some((q) => q.trim()) &&
      !snapshot.attachments.length
    ) {
      setError('留下一点文字、声音或图片再保存吧。');
      return;
    }
    saving.current = true;
    setBusy(true);
    setError('');
    if (timer.current) clearTimeout(timer.current);
    try {
      await persist(snapshot).catch(() => {});
      for (let i = 0; i < snapshot.attachments.length; i++) {
        const a = snapshot.attachments[i];
        if (!a.media) {
          setStatus(
            `正在${offline ? '保存' : '上传'}附件 ${i + 1} / ${snapshot.attachments.length}…`,
          );
          const form = new FormData();
          form.append('file', a.blob!, a.name);
          if (a.duration) form.append('duration', String(a.duration));
          if (a.transcript) form.append('transcript', a.transcript);
          if (a.transcriptLang) form.append('transcriptLang', a.transcriptLang);
          if (a.translation) form.append('translation', a.translation);
          if (a.translationLang) form.append('translationLang', a.translationLang);
          a.media = await api<Media>('/media', { method: 'POST', body: form });
          a.dirty = false;
          latest.current = snapshot;
          setDraft({ ...snapshot });
          await persist(snapshot).catch(() => {});
        } else if (a.dirty && a.kind === 'audio') {
          setStatus(`正在更新录音文字 ${i + 1} / ${snapshot.attachments.length}…`);
          a.media = await api<Media>('/media/' + a.media.id, {
            method: 'PATCH',
            body: json({
              name: a.name.trim() || a.media.name,
              transcript: a.transcript ?? '',
              transcriptLang: a.transcriptLang ?? '',
              translation: a.translation ?? '',
              translationLang: a.translationLang ?? '',
            }),
          });
          a.dirty = false;
        }
      }
      setStatus(offline ? '正在保存到本机…' : '正在保存到云端…');
      const { attachments, ...rest } = snapshot;
      const entry = await api<Entry>('/entries/' + snapshot.id, {
        method: 'PUT',
        body: json({ ...rest, mediaIds: attachments.map((a) => a.media!.id) }),
      });
      saved.current = true;
      dirty.current = false;
      await writeQueue.current.catch(() => {});
      await removeDraft(key).catch(() => {});
      setStatus(offline ? '已保存在本机' : '已保存到云端');
      await queryClient.invalidateQueries();
      queryClient.setQueryData(['entry', entry.id], entry);
      navigate('/entries/' + entry.id, { replace: true });
    } catch (e) {
      latest.current = snapshot;
      setDraft(snapshot);
      if (e instanceof ApiError && e.status === 409) {
        setCurrent(e.current || null);
        setConflict(true);
      }
      if (e instanceof ApiError && e.status === 400 && e.message.includes('附件不可用')) {
        snapshot.attachments = snapshot.attachments.map((a) =>
          a.blob ? { ...a, media: undefined } : a,
        );
        latest.current = snapshot;
        setDraft({ ...snapshot });
        await persist(snapshot).catch(() => {});
      }
      setError((e as Error).message);
      setStatus(
        localDraftOk.current
          ? offline
            ? '日记尚未保存 · 草稿已保留'
            : '尚未保存到云端 · 草稿已保留'
          : '尚未保存 · 内容仍在本页，请勿关闭',
      );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  if (!draft)
    return (
      <>
        <ErrorText error={error} />
        {!error && <p>正在打开草稿…</p>}
      </>
    );

  const c = cs.data?.find((item) => item.id === draft.collectionId);
  const audioAttachments = draft.attachments.filter((a) => a.kind === 'audio');
  const imageAttachments = draft.attachments.filter((a) => a.kind === 'image');

  return (
    <>
      <Link className="back-link" to={'/shelf/' + draft.collectionId}>
        <ArrowLeft size={16} /> {c?.title || '回到阅读主题'}
      </Link>
      <div className="editor-heading">
        <span className="eyebrow">LEAVE A LITTLE OF TODAY</span>
        <h1>{id ? '再看看这一页' : '今天，留下一点自己'}</h1>
        <p>可以只写一句话，也可以连续留多段声音，并实时转为文字与译文。</p>
      </div>
      <form
        className="editor-paper"
        onSubmit={save}
        onPaste={(e) => {
          if (busy) return;
          const images = Array.from(e.clipboardData.files).filter(
            (f) => f.type.startsWith('image/') || IMAGE_EXT_RE.test(f.name),
          );
          if (images.length) {
            e.preventDefault();
            addFiles(images, 'image');
          }
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (busy) return;
          const files = Array.from(e.dataTransfer.files);
          const images = files.filter(
            (f) => f.type.startsWith('image/') || IMAGE_EXT_RE.test(f.name),
          );
          const sounds = files.filter(
            (f) => f.type.startsWith('audio/') || AUDIO_EXT_RE.test(f.name),
          );
          const errs: string[] = [];
          if (images.length) {
            const m = addFiles(images, 'image', true);
            if (m) errs.push(m);
          }
          if (sounds.length) {
            const m = addFiles(sounds, 'audio', errs.length === 0);
            if (m) errs.push(m);
          }
          if (errs.length > 1) setError(errs.join('；'));
        }}
      >
        <fieldset disabled={busy}>
          <div className="editor-meta">
            <label>
              这一天
              <input
                aria-label="阅读日期"
                type="date"
                required
                value={draft.date}
                onChange={(e) => update((d) => ({ ...d, date: e.target.value }))}
              />
            </label>
            <label>
              读到哪里了 <span>选填</span>
              <input
                aria-label="阅读进度"
                maxLength={200}
                placeholder="章节、页码，或任何位置"
                value={draft.progress}
                onChange={(e) => update((d) => ({ ...d, progress: e.target.value }))}
              />
            </label>
          </div>

          <section className="editor-section">
            <h2>
              <HeadphoneIcon />
              留一段声音
              <span>
                选填 · 已录 {audioAttachments.length} / {limits.audios} 段
              </span>
            </h2>
            <p className="muted">
              读出喜欢的段落，或说说此刻的心情。每段录音下方可直接查看文字、二次识别和一键翻译。
            </p>
            <div className="actions">
              <Recorder
                onBusy={setRecording}
                disabled={audioAttachments.length >= limits.audios}
                onAdd={addRecordedAudio}
              />
              <label className="button quiet file-button">
                <Upload size={16} />
                上传音频
                <input
                  type="file"
                  accept="audio/*,.webm,.m4a,.mp3,.wav,.ogg,.flac,.aac"
                  multiple
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    if (files.length) addFiles(files, 'audio');
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
            <div className="audio-attachments">
              {audioAttachments.map((a) => (
                <AttachmentPreview
                  key={a.key}
                  item={a}
                  onUpdate={(patch) => patchAttachment(a.key, patch)}
                  onInsertReflection={(text) =>
                    update((d) => ({
                      ...d,
                      reflection: d.reflection ? `${d.reflection}\n\n${text}` : text,
                    }))
                  }
                  onRemove={() =>
                    update((d) => ({
                      ...d,
                      attachments: d.attachments.filter((x) => x.key !== a.key),
                    }))
                  }
                />
              ))}
            </div>
          </section>

          <section className="editor-section">
            <h2>
              <Quote size={18} />
              想留下的句子 <span>选填</span>
            </h2>
            {draft.quotes.map((q, i) => (
              <div className="quote-input" key={i}>
                <span>“</span>
                <textarea
                  aria-label={'摘抄 ' + (i + 1)}
                  value={q}
                  maxLength={10000}
                  placeholder="读到这里的时候，我停了一下……"
                  rows={3}
                  onChange={(e) =>
                    update((d) => ({
                      ...d,
                      quotes: d.quotes.map((x, j) => (j === i ? e.target.value : x)),
                    }))
                  }
                />
                {draft.quotes.length > 1 && (
                  <button
                    className="icon-button"
                    type="button"
                    aria-label="删除摘抄"
                    onClick={() =>
                      update((d) => ({ ...d, quotes: d.quotes.filter((_, j) => j !== i) }))
                    }
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            ))}
            <button
              className="text-link"
              type="button"
              disabled={draft.quotes.length >= 30}
              onClick={() => update((d) => ({ ...d, quotes: [...d.quotes, ''] }))}
            >
              <Plus size={15} />
              再留一句
            </button>
          </section>

          <section className="editor-section">
            <h2>
              <Feather size={18} />
              此刻的感受 <span>选填</span>
            </h2>
            <textarea
              className="reflection-input"
              aria-label="此刻的感受"
              value={draft.reflection}
              maxLength={50000}
              onChange={(e) => update((d) => ({ ...d, reflection: e.target.value }))}
              rows={6}
              placeholder="这段文字，让你想起了什么？&#10;不必组织好语言，想到哪里，就写到哪里。"
            />
          </section>

          <section className="editor-section">
            <h2>
              <ImagePlus size={18} />
              这一页的画面
              <span>
                选填 · {imageAttachments.length} / {limits.images} 张
              </span>
            </h2>
            <label className="upload-zone">
              <ImagePlus size={26} strokeWidth={1} />
              <span>放一张图片，让记忆更具体</span>
              <small>点击上传、拖到这里，或直接粘贴 · 最多 {limits.images} 张</small>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                multiple
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  if (files.length) addFiles(files, 'image');
                  e.target.value = '';
                }}
              />
            </label>
            <div className="image-grid">
              {imageAttachments.map((a) => (
                <AttachmentPreview
                  key={a.key}
                  item={a}
                  onRemove={() =>
                    update((d) => ({
                      ...d,
                      attachments: d.attachments.filter((x) => x.key !== a.key),
                    }))
                  }
                />
              ))}
            </div>
          </section>
        </fieldset>
        <ErrorText error={error} />
        <div className="save-bar">
          <span role="status">
            <Cloud size={15} />
            {status || '内容仅你可见'}
          </span>
          <button className="button" disabled={busy || recording}>
            <Check size={17} />
            {busy ? '正在保存…' : '保存这一页'}
          </button>
        </div>
      </form>

      <Modal
        open={conflict}
        onOpenChange={setConflict}
        title="这一页有了新的变化"
        description={
          offline
            ? '已保存的日记有新的修改。当前草稿仍在，请选择怎样保留。'
            : '另一个设备已保存修改。当前草稿仍在，请选择怎样保留。'
        }
      >
        {current && (
          <div className="conflict-preview">
            <b>{offline ? '已保存的最新内容' : '云端最新内容'}</b>
            <p>{current.quotes.join('\n')}</p>
            <p>{current.reflection}</p>
            <span className="caption">{current.media.length} 个附件</span>
          </div>
        )}
        <div className="stack-actions">
          <button
            className="button secondary"
            onClick={async () => {
              try {
                const cloud = current || (await api<Entry>('/entries/' + draft.id));
                const next = fromEntry(cloud);
                latest.current = next;
                dirty.current = false;
                setDraft(next);
                await persist(next);
                setConflict(false);
                setError('');
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            {offline ? '载入已保存版本，替换草稿' : '载入云端版本，替换本机草稿'}
          </button>
          <button
            className="button"
            onClick={async () => {
              try {
                const attachments: Attachment[] = [];
                for (const a of draft.attachments) {
                  let blob = a.blob;
                  if (!blob && a.media) {
                    blob = await mediaBlob(a.media.id, a.media.mime);
                  }
                  attachments.push({ ...a, blob, media: undefined, key: crypto.randomUUID() });
                }
                const next = {
                  ...draft,
                  id: crypto.randomUUID(),
                  version: 0,
                  mutationId: crypto.randomUUID(),
                  attachments,
                };
                latest.current = next;
                dirty.current = true;
                setDraft(next);
                await persist(next);
                setConflict(false);
                setError('已保留为新的草稿，点击保存即可另存一页。');
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            把我的草稿另存为一页
          </button>
        </div>
      </Modal>
    </>
  );
}

function HeadphoneIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
    >
      <path d="M4 14v-3a8 8 0 0 1 16 0v3M4 13H2v7h4v-7H4zm16 0h2v7h-4v-7h2z" />
    </svg>
  );
}
