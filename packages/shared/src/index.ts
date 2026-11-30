import { z } from 'zod';

export const brand = { name: '留声', subtitle: '把读过的时光，留给未来的自己。' };

export const limits = {
  imageBytes: 10 * 1024 * 1024,
  audioBytes: 50 * 1024 * 1024,
  images: 9,
  audios: 50,
  audioSeconds: 1800,
};

export const username = z
  .string()
  .trim()
  .min(3, '用户名至少 3 位')
  .max(32)
  .regex(/^[a-zA-Z0-9_\u4e00-\u9fff]+$/, '用户名仅支持汉字、字母、数字和下划线')
  .transform((s) => s.toLowerCase());

export const password = z.string().min(10, '密码至少 10 位').max(128);
export const authSchema = z.object({ username, password });

export const collectionSchema = z.object({
  title: z.string().trim().min(1, '请填写标题').max(100),
  author: z.string().trim().max(100).default(''),
  source: z
    .string()
    .trim()
    .max(2000)
    .refine((v) => !v || /^https?:\/\//i.test(v), '来源请填写 http 或 https 链接')
    .default(''),
  kind: z.enum(['book', 'article', 'quotes', 'other']).default('book'),
  archived: z.boolean().default(false),
});

export const readingDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const d = new Date(v + 'T12:00:00Z');
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, '日期无效');

export const entrySchema = z
  .object({
    id: z.string().uuid(),
    collectionId: z.string().uuid(),
    date: readingDate,
    progress: z.string().trim().max(200).default(''),
    quotes: z.array(z.string().trim().max(10000)).max(30),
    reflection: z.string().trim().max(50000),
    mediaIds: z.array(z.string().uuid()).max(limits.images + limits.audios),
    version: z.number().int().min(0),
    mutationId: z.string().uuid(),
  })
  .refine(
    (v) => v.reflection || v.quotes.some(Boolean) || v.mediaIds.length,
    '留下一点文字、声音或图片再保存吧',
  );

export const mediaUpdateSchema = z.object({
  name: z.string().trim().min(1, '标题不能为空').max(200).optional(),
  transcript: z.string().max(100000).optional(),
  transcriptLang: z.string().max(32).optional(),
  translation: z.string().max(100000).optional(),
  translationLang: z.string().max(32).optional(),
});

export type CollectionInput = z.infer<typeof collectionSchema>;
export type MediaUpdateInput = z.infer<typeof mediaUpdateSchema>;

export type Collection = CollectionInput & {
  id: string;
  createdAt: string;
  updatedAt: string;
  firstDate?: string | null;
  latestProgress?: string;
  count?: number;
};

export type Media = {
  id: string;
  kind: 'image' | 'audio';
  mime: string;
  size: number;
  duration: number | null;
  name: string;
  transcript?: string;
  transcriptLang?: string;
  translation?: string;
  translationLang?: string;
};

export type Entry = {
  id: string;
  collectionId: string;
  date: string;
  progress: string;
  quotes: string[];
  reflection: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  media: Media[];
  collection?: Collection;
};

export type User = { id: string; username: string };

export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function daysBetween(a: string, b: string) {
  return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);
}

export function formatDuration(seconds: number | null | undefined) {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function memoryEntry(entries: Entry[], today = localDate()) {
  const past = entries
    .filter((e) => daysBetween(e.date, today) >= 7)
    .sort((a, b) => b.date.localeCompare(a.date));
  return past.find((e) => daysBetween(e.date, today) >= 30) ?? past[0] ?? null;
}
