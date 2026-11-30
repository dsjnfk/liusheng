import { describe, it, expect } from 'vitest';
import { entrySchema, readingDate, memoryEntry, daysBetween } from '@journal/shared';
import { randomUUID } from 'node:crypto';
describe('日记规则', () => {
  const base = {
    id: randomUUID(),
    collectionId: randomUUID(),
    date: '2026-09-10',
    progress: '',
    quotes: [],
    reflection: '',
    mediaIds: [],
    version: 0,
    mutationId: randomUUID(),
  };
  it('拒绝空记录，允许单独摘抄、感受或媒体', () => {
    expect(entrySchema.safeParse(base).success).toBe(false);
    for (const edit of [
      { quotes: ['一句话'] },
      { reflection: '今天很平静' },
      { mediaIds: [randomUUID()] },
    ])
      expect(entrySchema.safeParse({ ...base, ...edit }).success).toBe(true);
  });
  it('验证真实日历日期', () => {
    expect(readingDate.safeParse('2026-02-30').success).toBe(false);
    expect(readingDate.safeParse('2024-02-29').success).toBe(true);
    expect(daysBetween('2026-08-11', '2026-09-10')).toBe(30);
  });
  it('回忆优先三十天前，否则七天前，没有历史不伪造', () => {
    const rows = [
      { date: '2026-09-09', id: 'new' },
      { date: '2026-09-01', id: 'week' },
      { date: '2026-08-10', id: 'month' },
    ] as any;
    expect(memoryEntry(rows, '2026-09-10')?.id).toBe('month');
    expect(memoryEntry(rows.slice(0, 2), '2026-09-10')?.id).toBe('week');
    expect(memoryEntry(rows.slice(0, 1), '2026-09-10')).toBeNull();
  });
});
