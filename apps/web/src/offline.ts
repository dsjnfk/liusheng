import { z } from 'zod';
import {
  collectionSchema,
  entrySchema,
  mediaUpdateSchema,
  memoryEntry,
  limits,
  localDate,
  type Entry,
  type Collection,
  type Media,
} from '@journal/shared';
import {
  getValue,
  putValue,
  putBlob,
  getBlob,
  deleteBlob,
  prepareMedia,
  deleteValue,
  listKeys,
} from './offline-storage';

export const localUser = { id: '00000000-0000-4000-8000-000000000001', username: '我的日记' };

export type LocalState = {
  version: 1;
  collections: Collection[];
  entries: (Omit<Entry, 'media' | 'collection'> & { mediaIds: string[]; mutationId: string })[];
  media: (Media & { entryId: string | null })[];
};

export const mediaSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['image', 'audio']),
  mime: z.string().max(100),
  name: z.string().max(200),
  size: z.number().int().min(1).max(limits.audioBytes),
  duration: z
    .number()
    .min(0)
    .max(limits.audioSeconds + 1)
    .nullable(),
  entryId: z.string().uuid().nullable(),
  transcript: z.string().max(100000).optional(),
  transcriptLang: z.string().max(32).optional(),
  translation: z.string().max(100000).optional(),
  translationLang: z.string().max(32).optional(),
});

export const stateSchema = z.object({
  version: z.literal(1),
  collections: z
    .array(
      collectionSchema.extend({
        id: z.string().uuid(),
        createdAt: z.string().datetime(),
        updatedAt: z.string().datetime(),
      }),
    )
    .max(100000),
  entries: z
    .array(
      z.object({
        id: z.string().uuid(),
        collectionId: z.string().uuid(),
        date: z.string(),
        progress: z.string(),
        quotes: z.array(z.string()),
        reflection: z.string(),
        version: z.number().int().positive(),
        createdAt: z.string().datetime(),
        updatedAt: z.string().datetime(),
        mediaIds: z.array(z.string().uuid()),
        mutationId: z.string().uuid(),
      }),
    )
    .max(100000),
  media: z.array(mediaSchema).max(100000),
});

let queue: Promise<unknown> = Promise.resolve();
export function exclusive<T>(run: () => Promise<T>): Promise<T> {
  const task = queue.catch(() => {}).then(run);
  queue = task;
  return task;
}

export async function loadState(): Promise<LocalState> {
  const raw = await getValue('state');
  return raw
    ? stateSchema.parse(JSON.parse(raw))
    : { version: 1, collections: [], entries: [], media: [] };
}

const err = (status: number, message: string, current?: Entry) =>
  Object.assign(new Error(message), { status, current });

const materialize = (s: LocalState, e: LocalState['entries'][number]): Entry => ({
  ...e,
  media: e.mediaIds.map((id) => s.media.find((m) => m.id === id)!).filter(Boolean),
  collection: s.collections.find((c) => c.id === e.collectionId),
});

async function ready(s: LocalState, rows: LocalState['entries']) {
  for (const id of new Set(rows.flatMap((e) => e.mediaIds))) {
    const m = s.media.find((m) => m.id === id);
    if (m) await prepareMedia(m.id, m.mime).catch(() => {});
  }
  return rows.map((e) => materialize(s, e));
}

async function collectDraftMediaIds(): Promise<Set<string>> {
  const refs = new Set<string>();
  for (const key of await listKeys('draft:')) {
    const raw = await getValue(key);
    if (!raw) continue;
    try {
      const draft = JSON.parse(raw);
      for (const a of draft?.attachments || []) {
        if (a?.media?.id) refs.add(a.media.id);
      }
    } catch {}
  }
  return refs;
}

async function pruneOrphanMedia(s: LocalState, excludeIds = new Set<string>()): Promise<string[]> {
  const draftRefs = await collectDraftMediaIds();
  const orphanIds = s.media
    .filter((m) => !m.entryId && !draftRefs.has(m.id) && !excludeIds.has(m.id))
    .map((m) => m.id);
  if (!orphanIds.length) return [];
  const drop = new Set(orphanIds);
  s.media = s.media.filter((m) => !drop.has(m.id));
  return orphanIds;
}

const EXT_MIME: Record<string, { kind: 'image' | 'audio'; mime: string }> = {
  jpg: { kind: 'image', mime: 'image/jpeg' },
  jpeg: { kind: 'image', mime: 'image/jpeg' },
  png: { kind: 'image', mime: 'image/png' },
  webp: { kind: 'image', mime: 'image/webp' },
  gif: { kind: 'image', mime: 'image/gif' },
  webm: { kind: 'audio', mime: 'audio/webm' },
  m4a: { kind: 'audio', mime: 'audio/mp4' },
  mp4: { kind: 'audio', mime: 'audio/mp4' },
  mp3: { kind: 'audio', mime: 'audio/mpeg' },
  wav: { kind: 'audio', mime: 'audio/wav' },
  ogg: { kind: 'audio', mime: 'audio/ogg' },
  opus: { kind: 'audio', mime: 'audio/ogg' },
  flac: { kind: 'audio', mime: 'audio/flac' },
  aac: { kind: 'audio', mime: 'audio/aac' },
};

function detectKindAndMime(file: File): { kind: 'image' | 'audio'; mime: string } | null {
  if (file.type.startsWith('image/')) return { kind: 'image', mime: file.type };
  if (file.type.startsWith('audio/')) return { kind: 'audio', mime: file.type };
  if (file.type === 'video/webm') return { kind: 'audio', mime: 'audio/webm' };
  if (file.type === 'video/mp4') return { kind: 'audio', mime: 'audio/mp4' };
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  return EXT_MIME[ext] || null;
}

export async function localApi(url: string, options: RequestInit = {}): Promise<any> {
  return exclusive(async () => {
    const u = new URL(url, 'https://local.invalid'),
      method = options.method || 'GET',
      p = u.pathname,
      body = typeof options.body === 'string' ? JSON.parse(options.body) : {};
    const s = await loadState();

    if (p === '/auth/me') return { user: localUser, csrf: 'local' };
    if (p.startsWith('/auth/')) throw err(400, '离线版不需要账号登录');

    if (p === '/collections' && method === 'GET') {
      return [...s.collections]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((c) => {
          const rows = s.entries
            .filter((e) => e.collectionId === c.id)
            .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
          return {
            ...c,
            count: rows.length,
            firstDate: rows.at(-1)?.date || null,
            latestProgress: rows[0]?.progress || '',
          };
        });
    }

    if ((p === '/collections' || p === '/collections/quick') && method === 'POST') {
      if (p.endsWith('/quick')) {
        const c = s.collections.find((c) => c.id === '00000000-0000-4000-8000-000000000002');
        if (c) {
          c.archived = false;
          await putValue('state', JSON.stringify(s));
          return c;
        }
      }
      const now = new Date().toISOString(),
        data = collectionSchema.parse(
          p.endsWith('/quick') ? { title: '随手读到', kind: 'quotes' } : body,
        );
      const c = {
        ...data,
        id: p.endsWith('/quick') ? '00000000-0000-4000-8000-000000000002' : crypto.randomUUID(),
        createdAt: now,
        updatedAt: now,
      };
      s.collections.push(c);
      await putValue('state', JSON.stringify(s));
      return c;
    }

    if (p.startsWith('/collections/') && method === 'PATCH') {
      const c = s.collections.find((c) => c.id === p.split('/')[2]);
      if (!c) throw err(404, '主题不存在');
      Object.assign(c, collectionSchema.parse(body), { updatedAt: new Date().toISOString() });
      await putValue('state', JSON.stringify(s));
      return c;
    }

    if (p.startsWith('/collections/') && method === 'DELETE') {
      const id = p.split('/')[2];
      if (!s.collections.some((c) => c.id === id)) throw err(404, '主题不存在');
      const doomedEntries = s.entries.filter((e) => e.collectionId === id);
      const doomedEntryIds = new Set(doomedEntries.map((e) => e.id));
      const doomedMediaIds = new Set(doomedEntries.flatMap((e) => e.mediaIds));
      s.collections = s.collections.filter((c) => c.id !== id);
      s.entries = s.entries.filter((e) => e.collectionId !== id);
      s.media = s.media.filter((m) => !doomedMediaIds.has(m.id) && (!m.entryId || !doomedEntryIds.has(m.entryId)));
      const orphans = await pruneOrphanMedia(s);
      await putValue('state', JSON.stringify(s));
      for (const mediaId of [...doomedMediaIds, ...orphans])
        await deleteBlob(mediaId).catch(() => {});
      await removeLocalDraft(localUser.id + ':new:' + id);
      for (const entryId of doomedEntryIds) await removeLocalDraft(localUser.id + ':' + entryId);
      return { ok: true, deletedEntries: doomedEntries.length };
    }

    if (p === '/entries' && method === 'GET') {
      const c = u.searchParams.get('collectionId'),
        month = u.searchParams.get('month');
      return ready(
        s,
        s.entries
          .filter((e) => (!c || e.collectionId === c) && (!month || e.date.startsWith(month)))
          .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)),
      );
    }

    if (p === '/revisit') {
      const entries = await ready(s, s.entries);
      return { memory: memoryEntry(entries, u.searchParams.get('today') || localDate()) };
    }

    if (p.startsWith('/entries/')) {
      const id = p.split('/')[2],
        old = s.entries.find((e) => e.id === id);
      if (method === 'GET') {
        if (!old) throw err(404, '日记不存在');
        return (await ready(s, [old]))[0];
      }
      if (method === 'DELETE') {
        if (!old) throw err(404, '日记不存在');
        if (old.version !== Number(u.searchParams.get('version')))
          throw err(409, '日记已更新，请刷新后重试');
        s.entries = s.entries.filter((e) => e.id !== id);
        s.media = s.media.filter((m) => m.entryId !== id);
        const orphans = await pruneOrphanMedia(s);
        await putValue('state', JSON.stringify(s));
        for (const mediaId of [...old.mediaIds, ...orphans])
          await deleteBlob(mediaId).catch(() => {});
        await removeLocalDraft(localUser.id + ':' + id);
        return { ok: true };
      }
      if (method === 'PUT') {
        const data = entrySchema.parse(body);
        if (data.id !== id || !s.collections.some((c) => c.id === data.collectionId))
          throw err(400, '阅读主题或日记编号无效');
        if (old?.mutationId === data.mutationId) return (await ready(s, [old]))[0];
        if ((old?.version || 0) !== data.version)
          throw err(409, '这页日记已更新，当前草稿已保留', old ? materialize(s, old) : undefined);
        const media = s.media.filter((m) => data.mediaIds.includes(m.id));
        if (
          media.length !== data.mediaIds.length ||
          media.some((m) => m.entryId && m.entryId !== id)
        )
          throw err(400, '附件不可用，请重新添加');
        if (
          media.filter((m) => m.kind === 'image').length > limits.images ||
          media.filter((m) => m.kind === 'audio').length > limits.audios
        )
          throw err(400, '附件数量超过限制');
        const now = new Date().toISOString(),
          entry = {
            ...data,
            quotes: data.quotes.filter(Boolean),
            createdAt: old?.createdAt || now,
            updatedAt: now,
            version: (old?.version || 0) + 1,
          };
        const removed = (old?.mediaIds || []).filter((mid) => !data.mediaIds.includes(mid));
        s.entries = s.entries.filter((e) => e.id !== id);
        s.entries.push(entry);
        media.forEach((m) => (m.entryId = id));
        s.media = s.media.filter((m) => !removed.includes(m.id));
        s.collections.find((c) => c.id === data.collectionId)!.updatedAt = now;
        const orphans = await pruneOrphanMedia(s, new Set(data.mediaIds));
        await putValue('state', JSON.stringify(s));
        for (const mid of [...removed, ...orphans]) await deleteBlob(mid).catch(() => {});
        return (await ready(s, [entry]))[0];
      }
    }

    if (p.startsWith('/media/') && method === 'PATCH') {
      const id = p.split('/')[2];
      const m = s.media.find((item) => item.id === id);
      if (!m) throw err(404, '附件不存在');
      const patch = mediaUpdateSchema.parse(body);
      if (patch.name !== undefined) m.name = patch.name;
      if (patch.transcript !== undefined) m.transcript = patch.transcript;
      if (patch.transcriptLang !== undefined) m.transcriptLang = patch.transcriptLang;
      if (patch.translation !== undefined) m.translation = patch.translation;
      if (patch.translationLang !== undefined) m.translationLang = patch.translationLang;
      await putValue('state', JSON.stringify(s));
      await prepareMedia(m.id, m.mime).catch(() => {});
      return m;
    }

    if (p === '/media' && method === 'POST') {
      const form = options.body as FormData;
      const f = form.get('file');
      if (!(f instanceof File) || !f.size) throw err(400, '请选择文件');
      const detected = detectKindAndMime(f);
      if (!detected || f.size > (detected.kind === 'image' ? limits.imageBytes : limits.audioBytes))
        throw err(400, '文件格式不支持或超过大小限制');
      const { kind } = detected;
      let blob: Blob = f,
        mime = detected.mime,
        duration: number | null = null;
      if (kind === 'image') {
        const bitmap = await createImageBitmap(f).catch(() => {
          throw err(400, '无法读取这张图片');
        });
        if (bitmap.width * bitmap.height > 40000000) {
          bitmap.close();
          throw err(400, '图片尺寸过大');
        }
        const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height)),
          canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        blob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(err(400, '图片处理失败'))),
            'image/webp',
            0.88,
          ),
        );
        mime = blob.type || 'image/webp';
      } else {
        const hintRaw = form.get('duration');
        const hint = typeof hintRaw === 'string' && hintRaw ? Number(hintRaw) : undefined;
        duration = await audioDuration(f, hint);
        if (duration <= 0 || duration > limits.audioSeconds + 1)
          throw err(400, `音频超过 ${Math.round(limits.audioSeconds / 60)} 分钟或无法读取`);
      }
      const field = (k: string) => {
        const v = form.get(k);
        return typeof v === 'string' && v.trim() ? v : undefined;
      };
      const m: LocalState['media'][number] = {
        id: crypto.randomUUID(),
        kind,
        mime,
        name: f.name.slice(0, 200),
        size: blob.size,
        duration,
        entryId: null,
        ...(field('transcript') ? { transcript: field('transcript') } : {}),
        ...(field('transcriptLang') ? { transcriptLang: field('transcriptLang') } : {}),
        ...(field('translation') ? { translation: field('translation') } : {}),
        ...(field('translationLang') ? { translationLang: field('translationLang') } : {}),
      };
      await putBlob(m.id, blob);
      s.media.push(m);
      try {
        await putValue('state', JSON.stringify(s));
      } catch (e) {
        await deleteBlob(m.id).catch(() => {});
        throw e;
      }
      await prepareMedia(m.id, m.mime).catch(() => {});
      return m;
    }

    throw err(404, '操作不存在');
  });
}

async function decodeDurationViaAudioContext(file: Blob): Promise<number | null> {
  if (typeof AudioContext === 'undefined') return null;
  const ctx = new AudioContext();
  try {
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    return Number.isFinite(buf.duration) && buf.duration > 0 ? buf.duration : null;
  } catch {
    return null;
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function audioDuration(file: Blob, hint?: number): Promise<number> {
  const validHint = hint && Number.isFinite(hint) && hint > 0 ? hint : null;
  const audio = document.createElement('audio'),
    url = URL.createObjectURL(file);
  try {
    const measured = await new Promise<number | null>((resolve) => {
      let settled = false;
      const done = (n: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(n);
      };
      const check = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) done(audio.duration);
      };
      const timer = setTimeout(() => done(null), 4000);
      audio.onerror = () => done(null);
      audio.ondurationchange = check;
      audio.onseeked = check;
      audio.ontimeupdate = check;
      audio.onloadedmetadata = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) done(audio.duration);
        else audio.currentTime = 1e10;
      };
      audio.src = url;
    });
    if (measured && measured > 0) return measured;
  } finally {
    audio.removeAttribute('src');
    audio.load();
    URL.revokeObjectURL(url);
  }
  const decoded = await decodeDurationViaAudioContext(file);
  if (decoded && decoded > 0) return decoded;
  if (validHint) return validHint;
  throw new Error('无法读取音频时长，请使用 MP3、WAV、M4A 或 WebM');
}

export async function saveLocalDraft(key: string, data: any) {
  const previous = await getValue('draft:' + key),
    d = structuredClone(data);
  const old = previous ? JSON.parse(previous) : null;
  const existing = new Set<string>(
    old?.attachments.map((a: any) => a.localBlobId).filter(Boolean) || [],
  );
  for (const a of d.attachments) {
    if (a.blob) {
      const blobId = a.localBlobId || a.key;
      if (!existing.has(blobId)) await putBlob(blobId, a.blob);
      a.localBlobId = blobId;
      a.blobMime = a.blob.type;
      delete a.blob;
    }
  }
  await putValue('draft:' + key, JSON.stringify(d));
  const retained = new Set(d.attachments.map((a: any) => a.localBlobId));
  for (const id of existing) if (!retained.has(id)) await deleteBlob(id).catch(() => {});
}

export async function loadLocalDraft(key: string) {
  const raw = await getValue('draft:' + key);
  if (!raw) return undefined;
  const d = JSON.parse(raw);
  for (const a of d.attachments) {
    if (a.localBlobId) a.blob = await getBlob(a.localBlobId, a.blobMime).catch(() => undefined);
    if (a.media) await prepareMedia(a.media.id, a.media.mime).catch(() => {});
  }
  return d;
}

export async function removeLocalDraft(key: string) {
  const raw = await getValue('draft:' + key);
  await deleteValue('draft:' + key);
  if (raw) {
    const d = JSON.parse(raw);
    for (const a of d.attachments)
      if (a.localBlobId) await deleteBlob(a.localBlobId).catch(() => {});
  }
}

export async function clearLocalDrafts(userId: string) {
  for (const key of await listKeys('draft:' + userId + ':')) await removeLocalDraft(key.slice(6));
}
