import { openDB } from 'idb';
import { QueryClient } from '@tanstack/react-query';
import type { Entry, Media } from '@journal/shared';
import { offline, localMediaUrl, getBlob } from './offline-storage';

export { offline } from './offline-storage';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 0,
      refetchOnWindowFocus: true,
      networkMode: offline ? 'always' : 'online',
    },
  },
});

let csrf = '';
export const setCsrf = (value: string) => {
  csrf = value;
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public current?: Entry | null,
  ) {
    super(message);
  }
}

export async function api<T = any>(url: string, options: RequestInit = {}): Promise<T> {
  if (offline) {
    try {
      return await (await import('./offline')).localApi(url, options);
    } catch (e) {
      const error = e as Error & { status?: number; current?: Entry };
      throw new ApiError(error.status || 400, error.message, error.current);
    }
  }
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData))
    headers.set('Content-Type', 'application/json');
  if (options.method && options.method !== 'GET') headers.set('X-CSRF-Token', csrf);
  let response: Response;
  try {
    response = await fetch('/api' + url, { ...options, headers, credentials: 'same-origin' });
  } catch {
    throw new Error('网络暂时不可用，请稍后重试；当前编辑内容未清除。');
  }
  const raw = await response.text();
  let data: any = {};
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      if (!response.ok) throw new ApiError(response.status, `请求失败（HTTP ${response.status}）`);
    }
  }
  if (!response.ok) {
    if (response.status === 401 && !url.startsWith('/auth/'))
      window.dispatchEvent(new Event('session-expired'));
    throw new ApiError(response.status, data.message || `请求失败（HTTP ${response.status}）`, data.current);
  }
  return data;
}

export const json = (value: unknown) => JSON.stringify(value);
export const mediaUrl = (id: string) => (offline ? localMediaUrl(id) : '/api/media/' + id);

export async function mediaBlob(id: string, mime: string) {
  if (offline) return getBlob(id, mime);
  const r = await fetch('/api/media/' + id);
  if (!r.ok) throw new Error('无法读取附件');
  return r.blob();
}

export type Attachment = {
  key: string;
  kind: 'image' | 'audio';
  name: string;
  blob?: Blob;
  localBlobId?: string;
  duration?: number | null;
  transcript?: string;
  transcriptLang?: string;
  translation?: string;
  translationLang?: string;
  dirty?: boolean;
  media?: Media;
};

export type Draft = {
  id: string;
  collectionId: string;
  date: string;
  progress: string;
  quotes: string[];
  reflection: string;
  attachments: Attachment[];
  version: number;
  mutationId: string;
};

const db = () =>
  openDB('reading-journal-drafts', 1, {
    upgrade(db) {
      db.createObjectStore('drafts');
    },
  });

export async function readDraft(key: string): Promise<Draft | undefined> {
  if (offline) {
    const m = await import('./offline');
    return m.exclusive(() => m.loadLocalDraft(key));
  }
  return (await db()).get('drafts', key);
}

export async function writeDraft(key: string, data: Draft) {
  if (offline) {
    const m = await import('./offline');
    return m.exclusive(() => m.saveLocalDraft(key, data));
  }
  await (await db()).put('drafts', data, key);
}

export async function removeDraft(key: string) {
  if (offline) {
    const m = await import('./offline');
    return m.exclusive(() => m.removeLocalDraft(key));
  }
  await (await db()).delete('drafts', key);
}

export async function clearDrafts(userId: string) {
  if (offline) {
    const m = await import('./offline');
    return m.exclusive(() => m.clearLocalDrafts(userId));
  }
  const database = await db();
  const tx = database.transaction('drafts', 'readwrite');
  for (const key of await tx.store.getAllKeys())
    if (String(key).startsWith(userId + ':')) await tx.store.delete(key);
  await tx.done;
}

export function download(name: string, content: string) {
  downloadBlob(name, new Blob([content], { type: 'text/plain;charset=utf-8' }));
}

export function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
