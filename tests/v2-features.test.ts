import { vi, describe, it, expect, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { formatDuration, limits } from '@journal/shared';

const storage = vi.hoisted(() => ({
  values: new Map<string, string>(),
  blobs: new Map<string, Blob>(),
  failBlobIds: new Set<string>(),
}));

vi.mock('../apps/web/src/offline-storage', () => ({
  offline: true,
  native: false,
  getValue: async (k: string) => storage.values.get(k) || null,
  putValue: async (k: string, v: string) => {
    storage.values.set(k, v);
  },
  deleteValue: async (k: string) => {
    storage.values.delete(k);
  },
  listKeys: async (prefix: string) =>
    [...storage.values.keys()].filter((k) => k.startsWith(prefix)),
  putBlob: async (k: string, b: Blob) => {
    storage.blobs.set(k, b);
  },
  getBlob: async (k: string) => {
    if (storage.failBlobIds.has(k) || !storage.blobs.has(k)) throw new Error('附件文件不存在');
    return storage.blobs.get(k)!;
  },
  deleteBlob: async (k: string) => {
    storage.blobs.delete(k);
  },
  prepareMedia: async (k: string) => {
    if (storage.failBlobIds.has(k)) throw new Error('附件文件不存在');
  },
  localMediaUrl: (id: string) => 'blob:mock/' + id,
  browserSnapshot: async () => ({ values: {}, blobs: {} }),
  browserRestore: async () => {},
}));

import { localApi, loadState, saveLocalDraft, localUser } from '../apps/web/src/offline';
import { validateBackup } from '../apps/web/src/backup';
import { collectionToMarkdown } from '../apps/web/src/export-md';
import { detectTextLang, suggestTargetLang } from '../apps/web/src/voice-ai';

const putReq = (body: unknown) => ({ method: 'PUT', body: JSON.stringify(body) });

beforeEach(() => {
  storage.values.clear();
  storage.blobs.clear();
  storage.failBlobIds.clear();
});

describe('V2 离线音频扩展与 Bug 修复验证', () => {
  it('单页支持超过 5 段录音（测试 8 段）并完整回显', async () => {
    const c = await localApi('/collections', {
      method: 'POST',
      body: JSON.stringify({ title: '悉达多', kind: 'book', author: '黑塞' }),
    });
    const state = await loadState();
    const mediaIds: string[] = [];
    for (let i = 0; i < 8; i++) {
      const mid = randomUUID();
      mediaIds.push(mid);
      state.media.push({
        id: mid,
        kind: 'audio',
        mime: 'audio/webm',
        name: `第 ${i + 1} 段朗读`,
        size: 120,
        duration: 15 + i,
        entryId: null,
        transcript: `第 ${i + 1} 段录音文字`,
        translation: `Segment ${i + 1} transcript`,
        translationLang: 'en',
      });
      storage.blobs.set(mid, new Blob(['audio-' + i]));
    }
    storage.values.set('state', JSON.stringify(state));

    const entryId = randomUUID();
    const saved = await localApi(
      '/entries/' + entryId,
      putReq({
        id: entryId,
        collectionId: c.id,
        date: '2026-11-21',
        progress: '第三章',
        quotes: ['河水无处不在。'],
        reflection: '多段录音测试',
        mediaIds,
        version: 0,
        mutationId: randomUUID(),
      }),
    );

    expect(limits.audios).toBe(50);
    expect(saved.media).toHaveLength(8);
    expect(saved.media[7].name).toBe('第 8 段朗读');
    expect(saved.media[7].transcript).toBe('第 8 段录音文字');
    expect(saved.media[7].translation).toBe('Segment 8 transcript');
  });

  it('PATCH /media/:id 支持更新录音标题、转写与译文并持久化', async () => {
    const c = await localApi('/collections/quick', { method: 'POST' });
    const state = await loadState();
    const mid = randomUUID();
    state.media.push({
      id: mid,
      kind: 'audio',
      mime: 'audio/webm',
      name: '原始声音',
      size: 64,
      duration: 12,
      entryId: null,
    });
    storage.values.set('state', JSON.stringify(state));
    storage.blobs.set(mid, new Blob(['x']));

    const entryId = randomUUID();
    await localApi(
      '/entries/' + entryId,
      putReq({
        id: entryId,
        collectionId: c.id,
        date: '2026-11-21',
        progress: '',
        quotes: [],
        reflection: '',
        mediaIds: [mid],
        version: 0,
        mutationId: randomUUID(),
      }),
    );

    const updated = await localApi('/media/' + mid, {
      method: 'PATCH',
      body: JSON.stringify({
        name: '夜晚随想',
        transcript: '今晚风很轻。',
        transcriptLang: 'zh-CN',
        translation: 'The breeze is gentle tonight.',
        translationLang: 'en',
      }),
    });

    expect(updated.name).toBe('夜晚随想');
    expect(updated.transcript).toBe('今晚风很轻。');
    expect(updated.translation).toBe('The breeze is gentle tonight.');

    const entry = await localApi('/entries/' + entryId);
    expect(entry.media[0].transcript).toBe('今晚风很轻。');
    expect(entry.media[0].translation).toBe('The breeze is gentle tonight.');
  });

  it('DELETE /collections/:id 级联删除主题、日记、附件 Blob 和相关草稿', async () => {
    const c = await localApi('/collections', {
      method: 'POST',
      body: JSON.stringify({ title: '临时书目', kind: 'book' }),
    });
    const state = await loadState();
    const mid = randomUUID();
    state.media.push({
      id: mid,
      kind: 'audio',
      mime: 'audio/webm',
      name: '录音',
      size: 10,
      duration: 5,
      entryId: null,
    });
    storage.values.set('state', JSON.stringify(state));
    storage.blobs.set(mid, new Blob(['a']));

    const entryId = randomUUID();
    await localApi(
      '/entries/' + entryId,
      putReq({
        id: entryId,
        collectionId: c.id,
        date: '2026-11-21',
        progress: '',
        quotes: ['摘抄'],
        reflection: '',
        mediaIds: [mid],
        version: 0,
        mutationId: randomUUID(),
      }),
    );

    await saveLocalDraft(localUser.id + ':new:' + c.id, {
      id: randomUUID(),
      collectionId: c.id,
      date: '2026-11-21',
      progress: '',
      quotes: ['草稿'],
      reflection: '',
      version: 0,
      mutationId: randomUUID(),
      attachments: [],
    });

    const res = await localApi('/collections/' + c.id, { method: 'DELETE' });
    expect(res.ok).toBe(true);
    expect(res.deletedEntries).toBe(1);

    const after = await loadState();
    expect(after.collections).toHaveLength(0);
    expect(after.entries).toHaveLength(0);
    expect(after.media).toHaveLength(0);
    expect(storage.blobs.size).toBe(0);
    expect(storage.values.has('draft:' + localUser.id + ':new:' + c.id)).toBe(false);
  });

  it('自动清理未引用的孤儿附件，且单个缺失 Blob 不会拖垮日记列表加载', async () => {
    const c = await localApi('/collections/quick', { method: 'POST' });
    const state = await loadState();
    const orphanId = randomUUID();
    const keptId = randomUUID();
    state.media.push(
      {
        id: orphanId,
        kind: 'audio',
        mime: 'audio/webm',
        name: '废弃附件',
        size: 10,
        duration: 2,
        entryId: null,
      },
      {
        id: keptId,
        kind: 'audio',
        mime: 'audio/webm',
        name: '正常附件',
        size: 10,
        duration: 2,
        entryId: null,
      },
    );
    storage.values.set('state', JSON.stringify(state));
    storage.blobs.set(orphanId, new Blob(['o']));
    storage.blobs.set(keptId, new Blob(['k']));

    const entryId = randomUUID();
    await localApi(
      '/entries/' + entryId,
      putReq({
        id: entryId,
        collectionId: c.id,
        date: '2026-11-21',
        progress: '',
        quotes: [],
        reflection: '保留一条',
        mediaIds: [keptId],
        version: 0,
        mutationId: randomUUID(),
      }),
    );

    const after = await loadState();
    expect(after.media.map((m) => m.id)).toEqual([keptId]);
    expect(storage.blobs.has(orphanId)).toBe(false);

    // Simulate missing blob on disk: /entries should still resolve without throwing
    storage.failBlobIds.add(keptId);
    const list = await localApi('/entries');
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(entryId);
  });

  it('Markdown 导出包含书目信息、摘抄、感受、录音转写与译文', () => {
    const md = collectionToMarkdown(
      {
        id: randomUUID(),
        title: '小王子',
        author: '圣埃克苏佩里',
        source: 'https://example.com',
        kind: 'book',
        archived: false,
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-21T00:00:00.000Z',
      },
      [
        {
          id: randomUUID(),
          collectionId: randomUUID(),
          date: '2026-11-21',
          progress: '第 21 章',
          quotes: ['真正重要的东西，用眼睛是看不见的。'],
          reflection: '每次重读都有新的体会。',
          version: 1,
          createdAt: '2026-11-21T01:00:00.000Z',
          updatedAt: '2026-11-21T01:00:00.000Z',
          media: [
            {
              id: randomUUID(),
              kind: 'audio',
              mime: 'audio/webm',
              size: 100,
              duration: 75,
              name: '驯服那一章的朗读',
              transcript: '你对你的玫瑰负有责任。',
              translation: 'You become responsible for your rose.',
              translationLang: 'en',
            },
          ],
        },
      ],
    );
    expect(md).toContain('# 小王子');
    expect(md).toContain('> 真正重要的东西，用眼睛是看不见的。');
    expect(md).toContain('#### 驯服那一章的朗读 (01:15)');
    expect(md).toContain('你对你的玫瑰负有责任。');
    expect(md).toContain('You become responsible for your rose.');
  });

  it('备份校验兼容含 8 段录音及转写译文字段的 V2 数据', () => {
    const cId = randomUUID(),
      eId = randomUUID(),
      now = new Date().toISOString();
    const media = Array.from({ length: 8 }, (_, i) => ({
      id: randomUUID(),
      kind: 'audio' as const,
      mime: 'audio/webm',
      name: `声音 ${i + 1}`,
      size: 50,
      duration: 10,
      entryId: eId,
      transcript: `文字 ${i + 1}`,
      translation: `Text ${i + 1}`,
      translationLang: 'en',
    }));
    const state = {
      version: 1,
      collections: [
        { id: cId, title: '书', author: '', source: '', kind: 'book', archived: false, createdAt: now, updatedAt: now },
      ],
      entries: [
        {
          id: eId,
          collectionId: cId,
          date: '2026-11-21',
          progress: '',
          quotes: [],
          reflection: '',
          version: 1,
          mutationId: randomUUID(),
          mediaIds: media.map((m) => m.id),
          createdAt: now,
          updatedAt: now,
        },
      ],
      media,
    };
    const files = Object.fromEntries(media.map((m) => [m.id, { size: 50, sha256: 'a'.repeat(64) }]));
    const res = validateBackup({
      format: 'private-reading-journal',
      version: 1,
      createdAt: now,
      values: { state: JSON.stringify(state) },
      files,
    });
    expect(res.summary.media).toBe(8);
  });

  it('语言检测与时长格式化辅助函数准确工作', () => {
    expect(detectTextLang('今天读完了一章很喜欢的散文')).toBe('zh-CN');
    expect(detectTextLang('Reading quietly on a rainy evening.')).toBe('en');
    expect(suggestTargetLang('今天读完了一章', 'zh-CN')).toBe('en');
    expect(suggestTargetLang('Hello world', 'en')).toBe('zh-CN');
    expect(formatDuration(125)).toBe('02:05');
    expect(formatDuration(null)).toBe('');
  });
});
