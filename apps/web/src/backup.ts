import { z } from 'zod';
import { zip, unzip, strToU8, strFromU8 } from 'fflate';
import { stateSchema } from './offline';
import { entrySchema, limits } from '@journal/shared';
import { browserSnapshot, browserRestore, type BackupManifest } from './offline-storage';

const uuid = z.string().uuid();

const manifestSchema = z.object({
  format: z.literal('private-reading-journal'),
  version: z.literal(1),
  createdAt: z.string(),
  values: z.record(z.string()),
  files: z.record(
    z.object({
      size: z.number().int().positive().max(limits.audioBytes),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  ),
});

export function validateBackup(input: unknown) {
  const manifest = manifestSchema.parse(input);
  const state = stateSchema.parse(
    JSON.parse(manifest.values.state || '{"version":1,"collections":[],"entries":[],"media":[]}'),
  );
  const ids = new Set<string>();
  for (const c of state.collections) {
    if (ids.has(c.id)) throw new Error('备份包含重复主题');
    ids.add(c.id);
  }
  const entryIds = new Set<string>(),
    mediaIds = new Set<string>();
  for (const m of state.media) {
    if (mediaIds.has(m.id) || !manifest.files[m.id] || manifest.files[m.id].size !== m.size)
      throw new Error('备份附件缺失或尺寸不一致');
    mediaIds.add(m.id);
    if (
      (m.kind === 'image' && m.size > limits.imageBytes) ||
      (m.kind === 'audio' && (!m.duration || m.duration > limits.audioSeconds + 1))
    )
      throw new Error('备份附件超过限制');
  }
  for (const e of state.entries) {
    entrySchema.parse(e);
    if (
      !ids.has(e.collectionId) ||
      entryIds.has(e.id) ||
      new Set(e.mediaIds).size !== e.mediaIds.length
    )
      throw new Error('备份的日记关联无效');
    entryIds.add(e.id);
    const attached = state.media.filter((m) => e.mediaIds.includes(m.id));
    if (
      attached.filter((m) => m.kind === 'image').length > limits.images ||
      attached.filter((m) => m.kind === 'audio').length > limits.audios
    )
      throw new Error('日记附件数量超过限制');
    for (const id of e.mediaIds) {
      if (!state.media.some((m) => m.id === id && m.entryId === e.id))
        throw new Error('日记引用的附件缺失');
    }
  }
  for (const m of state.media)
    if (m.entryId && !state.entries.some((e) => e.id === m.entryId && e.mediaIds.includes(m.id)))
      throw new Error('附件关联无效');
  for (const [key, value] of Object.entries(manifest.values)) {
    if (key === 'state') continue;
    if (!key.startsWith('draft:') || key.length > 200) throw new Error('未知备份数据');
    const d = z
      .object({
        id: uuid,
        collectionId: uuid,
        date: z.string(),
        progress: z.string(),
        quotes: z.array(z.string()),
        reflection: z.string(),
        version: z.number(),
        mutationId: uuid,
        attachments: z.array(
          z.object({
            key: uuid,
            kind: z.enum(['image', 'audio']),
            name: z.string(),
            localBlobId: uuid.optional(),
            blobMime: z.string().optional(),
            duration: z.number().nullable().optional(),
            transcript: z.string().optional(),
            transcriptLang: z.string().optional(),
            translation: z.string().optional(),
            translationLang: z.string().optional(),
            dirty: z.boolean().optional(),
            media: z
              .object({
                id: uuid,
                kind: z.enum(['image', 'audio']),
                mime: z.string(),
                name: z.string(),
                size: z.number(),
                duration: z.number().nullable(),
                transcript: z.string().optional(),
                transcriptLang: z.string().optional(),
                translation: z.string().optional(),
                translationLang: z.string().optional(),
              })
              .optional(),
          }),
        ),
      })
      .parse(JSON.parse(value));
    if (!ids.has(d.collectionId)) throw new Error('草稿的阅读主题不存在');
    if (
      d.attachments.filter((a) => a.kind === 'image').length > limits.images ||
      d.attachments.filter((a) => a.kind === 'audio').length > limits.audios
    )
      throw new Error('草稿附件数量超过限制');
    for (const a of d.attachments) {
      if (!a.localBlobId && !a.media) throw new Error('草稿附件缺失');
      if (a.localBlobId && !manifest.files[a.localBlobId]) throw new Error('草稿的附件缺失');
      if (a.media && !state.media.some((m) => m.id === a.media!.id && m.kind === a.kind))
        throw new Error('草稿引用了不存在的附件');
    }
  }
  for (const key of Object.keys(manifest.files)) uuid.parse(key);
  return {
    manifest,
    summary: {
      collections: state.collections.length,
      entries: state.entries.length,
      media: state.media.length,
      drafts: Object.keys(manifest.values).filter((k) => k.startsWith('draft:')).length,
    },
  };
}

async function digest(data: Uint8Array) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function exportBrowserBackup(): Promise<Blob> {
  const { values, blobs } = await browserSnapshot();
  const manifest: BackupManifest = {
    format: 'private-reading-journal',
    version: 1,
    createdAt: new Date().toISOString(),
    values,
    files: {},
  };
  const files: Record<string, Uint8Array> = {};
  for (const [id, b] of Object.entries(blobs)) {
    const bytes = new Uint8Array(await b.arrayBuffer());
    files['media/' + id] = bytes;
    manifest.files[id] = { size: bytes.length, sha256: await digest(bytes) };
  }
  validateBackup(manifest);
  files['snapshot.json'] = strToU8(JSON.stringify(manifest));
  const bytes = await new Promise<Uint8Array>((resolve, reject) =>
    zip(files, { level: 0 }, (err, data) => (err ? reject(err) : resolve(data))),
  );
  return new Blob([bytes as BlobPart], { type: 'application/zip' });
}

export async function prepareBrowserBackup(file: File) {
  if (file.size > 512 * 1024 * 1024)
    throw new Error('浏览器预览一次支持 512 MB 内的备份；安卓安装版可使用更大的备份');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let total = 0;
  const files = await new Promise<Record<string, Uint8Array>>((resolve, reject) =>
    unzip(
      bytes,
      {
        filter(entry) {
          total += entry.originalSize;
          if (
            total > 1024 * 1024 * 1024 ||
            entry.originalSize >
              (entry.name === 'snapshot.json' ? 64 * 1024 * 1024 : limits.audioBytes)
          )
            throw new Error('备份展开后过大');
          if (entry.name !== 'snapshot.json' && !/^media\/[a-f0-9-]{36}$/.test(entry.name))
            throw new Error('备份包含不允许的文件路径');
          return true;
        },
      },
      (err, data) => (err ? reject(err) : resolve(data)),
    ),
  );
  if (!files['snapshot.json']) throw new Error('这不是阅读日记备份');
  const result = validateBackup(JSON.parse(strFromU8(files['snapshot.json'])));
  const blobs: Record<string, Blob> = {};
  for (const [id, m] of Object.entries(result.manifest.files)) {
    const b = files['media/' + id];
    if (!b || b.length !== m.size || (await digest(b)) !== m.sha256)
      throw new Error('备份附件校验失败，当前日记未修改');
    blobs[id] = new Blob([b as BlobPart]);
  }
  return { ...result, restore: () => browserRestore(result.manifest.values, blobs) };
}
