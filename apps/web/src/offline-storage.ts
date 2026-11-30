import { Capacitor, registerPlugin } from '@capacitor/core';
import { openDB } from 'idb';
export const offline = import.meta.env.VITE_STORAGE_MODE === 'local';
export const native = Capacitor.isNativePlatform();
export const JournalStorage = registerPlugin<{
  read(o: { key: string }): Promise<{ value: string | null; baseUri: string }>;
  write(o: { key: string; value: string }): Promise<void>;
  remove(o: { key: string }): Promise<void>;
  keys(o: { prefix: string }): Promise<{ keys: string[] }>;
  writeMedia(o: { id: string; data: string }): Promise<void>;
  readMedia(o: { id: string }): Promise<{ data: string }>;
  removeMedia(o: { id: string }): Promise<void>;
  exportBackup(): Promise<void>;
  prepareImport(): Promise<{ token: string; manifest: BackupManifest }>;
  commitImport(o: { token: string }): Promise<void>;
  discardImport(o: { token: string }): Promise<void>;
}>('JournalStorage');
export type BackupManifest = {
  format: 'private-reading-journal';
  version: 1;
  createdAt: string;
  values: Record<string, string>;
  files: Record<string, { size: number; sha256: string }>;
};
const db = () =>
  openDB('journal-offline-v1', 1, {
    upgrade(d) {
      d.createObjectStore('kv');
      d.createObjectStore('blobs');
    },
  });
let baseUri = '';
const urls = new Map<string, string>();
export async function getValue(key: string): Promise<string | null> {
  if (native) {
    const r = await JournalStorage.read({ key });
    baseUri = r.baseUri;
    return r.value;
  }
  return (await (await db()).get('kv', key)) || null;
}
export async function putValue(key: string, value: string) {
  if (native) return JournalStorage.write({ key, value });
  await (await db()).put('kv', value, key);
}
export async function deleteValue(key: string) {
  if (native) return JournalStorage.remove({ key });
  await (await db()).delete('kv', key);
}
export async function listKeys(prefix = '') {
  return native
    ? (await JournalStorage.keys({ prefix })).keys
    : (await (await db()).getAllKeys('kv')).map(String).filter((k) => k.startsWith(prefix));
}
export async function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
export function fromBase64(data: string, mime: string) {
  const s = atob(data),
    b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return new Blob([b], { type: mime });
}
export async function putBlob(id: string, blob: Blob) {
  if (native) await JournalStorage.writeMedia({ id, data: await toBase64(blob) });
  else await (await db()).put('blobs', blob, id);
  if (urls.has(id)) {
    URL.revokeObjectURL(urls.get(id)!);
    urls.delete(id);
  }
}
export async function getBlob(id: string, mime = 'application/octet-stream'): Promise<Blob> {
  if (native) return fromBase64((await JournalStorage.readMedia({ id })).data, mime);
  const b = await (await db()).get('blobs', id);
  if (!b) throw new Error('附件文件不存在，请从备份恢复');
  return b.type ? b : new Blob([b], { type: mime });
}
export async function deleteBlob(id: string) {
  if (native) await JournalStorage.removeMedia({ id });
  else await (await db()).delete('blobs', id);
  if (urls.has(id)) {
    URL.revokeObjectURL(urls.get(id)!);
    urls.delete(id);
  }
}
export async function prepareMedia(id: string, mime: string) {
  if (native) return;
  if (!urls.has(id)) urls.set(id, URL.createObjectURL(await getBlob(id, mime)));
}
export function localMediaUrl(id: string) {
  return native ? Capacitor.convertFileSrc(baseUri + id) : urls.get(id) || '';
}
export async function browserSnapshot() {
  const d = await db();
  const tx = d.transaction(['kv', 'blobs']);
  const values = Object.fromEntries(
    (await tx.objectStore('kv').getAllKeys()).map(String).map((k) => [k, '']),
  );
  for (const k of Object.keys(values)) values[k] = await tx.objectStore('kv').get(k);
  const blobs: Record<string, Blob> = {};
  for (const k of await tx.objectStore('blobs').getAllKeys())
    blobs[String(k)] = await tx.objectStore('blobs').get(k);
  await tx.done;
  return { values, blobs };
}
export async function browserRestore(values: Record<string, string>, blobs: Record<string, Blob>) {
  const d = await db(),
    tx = d.transaction(['kv', 'blobs'], 'readwrite');
  await tx.objectStore('kv').clear();
  await tx.objectStore('blobs').clear();
  for (const [k, v] of Object.entries(values)) await tx.objectStore('kv').put(v, k);
  for (const [k, v] of Object.entries(blobs)) await tx.objectStore('blobs').put(v, k);
  await tx.done;
  for (const u of urls.values()) URL.revokeObjectURL(u);
  urls.clear();
}
