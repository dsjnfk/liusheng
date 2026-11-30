import { type Collection, type Entry, formatDuration, localDate } from '@journal/shared';
import { download } from './lib';

const KIND_LABELS: Record<Collection['kind'], string> = {
  book: '一本书',
  article: '一篇文章',
  quotes: '句子与片段',
  other: '阅读主题',
};

/** 将单个阅读主题及其全部日记（含录音转写与译文）整理为 Markdown 文本 */
export function collectionToMarkdown(collection: Collection, entries: Entry[]): string {
  const sorted = [...entries].sort(
    (a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt),
  );
  const lines: string[] = [`# ${collection.title}`, ''];
  const meta = [`- 类型：${KIND_LABELS[collection.kind]}`];
  if (collection.author) meta.push(`- 作者：${collection.author}`);
  if (collection.source) meta.push(`- 来源：${collection.source}`);
  meta.push(`- 记录页数：${sorted.length} 页`, `- 导出日期：${localDate()}`);
  lines.push(...meta, '', '---', '');

  if (!sorted.length) {
    lines.push('_这个主题还没有写下日记。_');
    return lines.join('\n');
  }

  for (const entry of sorted) {
    lines.push(`## ${entry.date}${entry.progress ? ' · ' + entry.progress : ''}`, '');
    if (entry.quotes.length) {
      lines.push('### 摘抄', '');
      for (const q of entry.quotes) {
        lines.push(
          q
            .split('\n')
            .map((row) => `> ${row}`)
            .join('\n'),
          '',
        );
      }
    }
    if (entry.reflection) {
      lines.push('### 此刻的感受', '', entry.reflection, '');
    }
    const audios = entry.media.filter((m) => m.kind === 'audio');
    if (audios.length) {
      lines.push('### 留下的声音', '');
      for (const a of audios) {
        const dur = formatDuration(a.duration);
        lines.push(`#### ${a.name}${dur ? ` (${dur})` : ''}`, '');
        if (a.transcript) lines.push(`- **语音转写**：${a.transcript}`);
        if (a.translation) {
          const langTag = a.translationLang ? `（${a.translationLang}）` : '';
          lines.push(`- **译文${langTag}**：${a.translation}`);
        }
        if (!a.transcript && !a.translation) lines.push('- _（未添加文字转写）_');
        lines.push('');
      }
    }
    const images = entry.media.filter((m) => m.kind === 'image');
    if (images.length) {
      lines.push(`_附图片 ${images.length} 张：${images.map((i) => i.name).join('、')}_`, '');
    }
    lines.push('---', '');
  }
  return lines.join('\n');
}

/** 触发下载指定主题的 Markdown 读书笔记文件 */
export function exportCollectionMarkdown(collection: Collection, entries: Entry[]) {
  const safeName = collection.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || '阅读笔记';
  download(`${safeName}-阅读笔记-${localDate()}.md`, collectionToMarkdown(collection, entries));
}
