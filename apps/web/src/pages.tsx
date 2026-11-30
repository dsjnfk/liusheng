import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Plus,
  Search,
  Feather,
  Headphones,
  ArrowLeft,
  PenLine,
  Archive,
  Quote,
  Sparkles,
  Trash2,
  FileDown,
} from 'lucide-react';
import { type Collection, type Entry, daysBetween, localDate } from '@journal/shared';
import { api, json, queryClient, mediaUrl } from './lib';
import { AudioCard, Cover, Empty, EntryCard, ErrorText, Modal } from './components';
import { exportCollectionMarkdown } from './export-md';

export const useCollections = () =>
  useQuery({ queryKey: ['collections'], queryFn: () => api<Collection[]>('/collections') });

export const useEntries = (collectionId?: string, month?: string) =>
  useQuery({
    queryKey: ['entries', collectionId || '', month || ''],
    queryFn: () =>
      api<Entry[]>(
        '/entries?' +
          new URLSearchParams({
            ...(collectionId ? { collectionId } : {}),
            ...(month ? { month } : {}),
          }),
      ),
  });

export function PageHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </div>
  );
}

export function QuickButton({ secondary = false }: { secondary?: boolean }) {
  const navigate = useNavigate();
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  return (
    <div>
      <button
        className={'button ' + (secondary ? 'secondary' : '')}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const c = await api<Collection>('/collections/quick', { method: 'POST' });
            await queryClient.invalidateQueries({ queryKey: ['collections'] });
            navigate('/write/' + c.id);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Plus size={17} />
        {busy ? '正在打开…' : '随手记一页'}
      </button>
      <ErrorText error={error} />
    </div>
  );
}

export function Home() {
  const cs = useCollections(),
    es = useEntries();
  const memory = useQuery({
    queryKey: ['revisit', localDate()],
    queryFn: () => api<{ memory: Entry | null }>('/revisit?today=' + localDate()),
  });
  const current = cs.data?.find((c) => !c.archived);
  const entries = es.data || [];
  const quotes = entries.flatMap((e) => e.quotes.map((q) => ({ q, e }))).slice(0, 3);
  const sounds = entries
    .flatMap((e) => e.media.filter((m) => m.kind === 'audio').map((m) => ({ m, e })))
    .slice(0, 3);
  const hour = new Date().getHours();
  const memAudio = memory.data?.memory?.media.find((m) => m.kind === 'audio');

  return (
    <>
      <PageHeading
        eyebrow="A LITTLE TIME FOR YOURSELF"
        title={hour < 11 ? '早上好。' : hour < 18 ? '下午好。' : '晚上好。'}
        description="今天，想继续读一点吗？"
        action={<QuickButton secondary />}
      />
      <ErrorText error={cs.error || es.error} />
      <section className="hero">
        <div className="hero-copy">
          <span className="section-kicker">
            <span className="live-dot" /> 正在阅读
          </span>
          {current ? (
            <>
              <h2>{current.title}</h2>
              <p>
                {current.firstDate
                  ? `已陪伴你 ${Math.max(1, daysBetween(current.firstDate, localDate()) + 1)} 天`
                  : '故事，从这一页开始'}
                {current.latestProgress && (
                  <span className="progress-label">最近读到：{current.latestProgress}</span>
                )}
              </p>
              <Link className="button" to={'/write/' + current.id}>
                开始今天的阅读 <ArrowRight size={17} />
              </Link>
            </>
          ) : (
            <>
              <h2>
                让喜欢的文字，
                <br />
                有一个安静的住处。
              </h2>
              <p>
                一本书、一段文章，或偶然读到的一句话。
                <br />
                都可以成为这一页的开始。
              </p>
              <Link className="button" to="/shelf">
                放下第一个阅读主题 <Plus size={17} />
              </Link>
            </>
          )}
        </div>
        <div className="hero-art" aria-hidden="true">
          {current ? (
            <Cover title={current.title} kind={current.kind} />
          ) : (
            <div className="notebook">
              <div className="notebook-label">
                <Feather size={29} strokeWidth={1} />
                <b>阅读手记</b>
                <span>
                  WORDS TO KEEP
                  <br />A VOICE TO REMEMBER
                </span>
              </div>
            </div>
          )}
          <div className="art-caption">慢一点，也没关系。</div>
        </div>
      </section>
      <div className="home-columns">
        <section>
          <div className="section-title">
            <h2>
              <Quote size={18} />
              最近留下的句子
            </h2>
            <Link to="/revisit">
              翻一翻 <ArrowRight size={14} />
            </Link>
          </div>
          {quotes.length ? (
            <div className="quote-list">
              {quotes.map(({ q, e }, i) => (
                <Link className="quote-item" key={e.id + i} to={'/entries/' + e.id}>
                  <span className="quote-mark">“</span>
                  <blockquote>{q}</blockquote>
                  <span className="caption">
                    {e.collection?.title} <i>·</i> {e.date.slice(5).replace('-', ' / ')}
                  </span>
                </Link>
              ))}
            </div>
          ) : (
            <div className="soft-empty">
              <Quote size={25} strokeWidth={1} />
              <p>有些句子，读到时会轻轻停一下。</p>
              <span>下次遇见，把它留在这里。</span>
            </div>
          )}
        </section>
        <section>
          <div className="section-title">
            <h2>
              <Headphones size={18} />
              最近的声音
            </h2>
            <span className="caption">听见此刻的自己</span>
          </div>
          {sounds.length ? (
            <div className="sound-list">
              {sounds.map(({ m, e }) => (
                <div className="sound-item" key={m.id}>
                  <Link to={'/entries/' + e.id}>
                    {e.date} · {e.collection?.title}
                  </Link>
                  <AudioCard
                    src={mediaUrl(m.id)}
                    name={m.name || e.reflection.slice(0, 35) || '一段阅读的声音'}
                    duration={m.duration}
                    transcript={m.transcript}
                    transcriptLang={m.transcriptLang}
                    translation={m.translation}
                    translationLang={m.translationLang}
                    media={m}
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="soft-empty sound-empty">
              <div className="mini-wave" aria-hidden="true">
                {[13, 27, 40, 22, 49, 34, 18, 32, 12].map((h, i) => (
                  <i key={i} style={{ height: h }} />
                ))}
              </div>
              <p>你今天的声音，未来会想念。</p>
              <span>录一小段，不需要准备好。</span>
            </div>
          )}
        </section>
      </div>
      <section className="memory-panel">
        <div className="memory-icon">
          <HistoryIcon />
        </div>
        <div>
          <span className="eyebrow">A LETTER FROM THE PAST</span>
          <h2>过去的自己</h2>
          {memory.data?.memory ? (
            <>
              <p>
                {daysBetween(memory.data.memory.date, localDate())} 天前，你正在读「
                {memory.data.memory.collection?.title}」。
              </p>
              <blockquote>
                {memory.data.memory.reflection ||
                  memory.data.memory.quotes[0] ||
                  '那天，你留下了一段属于自己的时光。'}
              </blockquote>
              {memAudio && (
                <AudioCard
                  src={mediaUrl(memAudio.id)}
                  name={memAudio.name || '留下的声音'}
                  duration={memAudio.duration}
                  transcript={memAudio.transcript}
                  transcriptLang={memAudio.transcriptLang}
                  translation={memAudio.translation}
                  translationLang={memAudio.translationLang}
                  media={memAudio}
                />
              )}
              <Link className="text-link" to={'/entries/' + memory.data.memory.id}>
                与那天的自己重逢 <ArrowRight size={14} />
              </Link>
            </>
          ) : (
            <>
              <p>再过一些日子，这里会出现过去的你。</p>
              <span className="muted">今天留下的一点点，都会成为未来珍贵的回声。</span>
            </>
          )}
          <ErrorText error={memory.error} />
        </div>
      </section>
    </>
  );
}

function HistoryIcon() {
  return <Sparkles size={29} strokeWidth={1} />;
}

function CollectionForm({ initial, onDone }: { initial?: Collection; onDone: () => void }) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const data = Object.fromEntries(new FormData(e.currentTarget));
    try {
      await api('/collections' + (initial ? '/' + initial.id : ''), {
        method: initial ? 'PATCH' : 'POST',
        body: json({ ...data, archived: initial?.archived || false }),
      });
      await queryClient.invalidateQueries({ queryKey: ['collections'] });
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit}>
      <label>
        给它一个名字
        <input
          name="title"
          required
          maxLength={100}
          autoFocus
          defaultValue={initial?.title}
          placeholder="书名、文章，或「让我停下来的句子」"
        />
      </label>
      <label>
        这是什么
        <select name="kind" defaultValue={initial?.kind || 'book'}>
          <option value="book">一本书</option>
          <option value="article">一篇文章</option>
          <option value="quotes">句子与片段</option>
          <option value="other">其他阅读主题</option>
        </select>
      </label>
      <label>
        作者 <span>选填</span>
        <input name="author" maxLength={100} defaultValue={initial?.author} />
      </label>
      <label>
        来源链接 <span>选填</span>
        <input type="url" name="source" defaultValue={initial?.source} placeholder="https://…" />
      </label>
      <ErrorText error={error} />
      <button className="button wide" disabled={busy}>
        {busy ? '正在保存…' : initial ? '保存修改' : '放进我的书架'}
      </button>
    </form>
  );
}

export function Shelf() {
  const cs = useCollections();
  const [search, setSearch] = useState(''),
    [archived, setArchived] = useState(false),
    [open, setOpen] = useState(false);
  const kw = search.trim().toLowerCase();
  const filtered =
    cs.data?.filter(
      (c) =>
        c.archived === archived &&
        (!kw || c.title.toLowerCase().includes(kw) || c.author.toLowerCase().includes(kw)),
    ) || [];
  return (
    <>
      <PageHeading
        eyebrow="MY LITTLE LIBRARY"
        title="我的书架"
        description="装得下一本书，也装得下偶然心动的一句话。"
        action={
          <button className="button" onClick={() => setOpen(true)}>
            <Plus size={17} />
            添加阅读主题
          </button>
        }
      />
      <div className="filter-bar">
        <div className="tabs">
          <button className={!archived ? 'active' : ''} onClick={() => setArchived(false)}>
            正在陪伴
          </button>
          <button className={archived ? 'active' : ''} onClick={() => setArchived(true)}>
            收好的阅读
          </button>
        </div>
        <div className="search-input">
          <Search size={17} />
          <input
            aria-label="搜索阅读主题"
            placeholder="找书名或作者…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>
      <ErrorText error={cs.error} />
      {cs.isLoading ? (
        <p className="muted">正在整理书架…</p>
      ) : filtered.length ? (
        <div className="shelf-grid">
          {filtered.map((c) => (
            <Link key={c.id} to={'/shelf/' + c.id} className="book-card">
              <div className="book-stage">
                <Cover title={c.title} kind={c.kind} />
              </div>
              <h3>{c.title}</h3>
              <p>
                {c.author ||
                  { book: '一本书', article: '一篇文章', quotes: '句子与片段', other: '阅读主题' }[
                    c.kind
                  ]}
              </p>
              <span className="caption">
                {c.count
                  ? `${c.count} 页日记 · ${c.latestProgress || '一点点，慢慢读'}`
                  : '等待第一页日记'}
              </span>
            </Link>
          ))}
        </div>
      ) : (
        <Empty
          title={
            search
              ? '还没有找到这个名字'
              : archived
                ? '读过的故事，可以慢慢收好'
                : '书架的第一格，为你留着'
          }
          action={
            !archived && !search ? (
              <button className="button secondary" onClick={() => setOpen(true)}>
                添加一个主题
              </button>
            ) : undefined
          }
        >
          无需上传书籍，一段喜欢的文字就可以开始。
        </Empty>
      )}
      <Modal
        open={open}
        onOpenChange={setOpen}
        title="添加阅读主题"
        description="不必是一本书，任何想留下的阅读都可以。"
      >
        <CollectionForm onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}

export function CollectionPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const cs = useCollections(),
    es = useEntries(id);
  const c = cs.data?.find((item) => item.id === id);
  const [edit, setEdit] = useState(false),
    [error, setError] = useState(''),
    [deleting, setDeleting] = useState(false);
  if (cs.isLoading) return <p>正在翻开…</p>;
  if (!c)
    return (
      <>
        <ErrorText error={cs.error} />
        <Empty title="没有找到这个主题">可以回到书架重新选择。</Empty>
      </>
    );

  const entryCount = es.data?.length ?? c.count ?? 0;

  return (
    <>
      <Link className="back-link" to="/shelf">
        <ArrowLeft size={16} />
        我的书架
      </Link>
      <section className="collection-header">
        <Cover title={c.title} kind={c.kind} small />
        <div>
          <span className="eyebrow">A JOURNEY IN WORDS</span>
          <h1>{c.title}</h1>
          <p className="muted">
            {c.author}
            {c.firstDate
              ? `${c.author ? ' · ' : ''}已陪伴 ${Math.max(1, daysBetween(c.firstDate, localDate()) + 1)} 天`
              : ''}
          </p>
          {c.source && (
            <a className="text-link" href={c.source} target="_blank" rel="noreferrer">
              打开原文 <ArrowRight size={14} />
            </a>
          )}
          <div className="actions">
            <Link className="button" to={'/write/' + c.id}>
              <PenLine size={16} />
              写今天的日记
            </Link>
            <button className="button secondary" onClick={() => setEdit(true)}>
              编辑主题
            </button>
            <button
              className="button secondary"
              type="button"
              onClick={() => exportCollectionMarkdown(c, es.data || [])}
            >
              <FileDown size={16} />
              导出 Markdown
            </button>
            <button
              className="icon-button"
              aria-label={c.archived ? '继续阅读' : '收好这个主题'}
              title={c.archived ? '移回正在陪伴' : '收好到归档'}
              onClick={async () => {
                try {
                  await api('/collections/' + c.id, {
                    method: 'PATCH',
                    body: json({ ...c, archived: !c.archived }),
                  });
                  await queryClient.invalidateQueries({ queryKey: ['collections'] });
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              <Archive size={18} />
            </button>
            <button
              className="icon-button danger-icon"
              aria-label="删除主题"
              title="删除这个阅读主题"
              disabled={deleting}
              onClick={async () => {
                const hint = entryCount
                  ? `确认永久删除阅读主题「${c.title}」及其下的 ${entryCount} 页日记和全部录音、图片附件？此操作无法撤销。`
                  : `确认永久删除阅读主题「${c.title}」？此操作无法撤销。`;
                if (!window.confirm(hint)) return;
                setDeleting(true);
                setError('');
                try {
                  await api('/collections/' + c.id, { method: 'DELETE' });
                  await queryClient.invalidateQueries();
                  navigate('/shelf', { replace: true });
                } catch (e) {
                  setError((e as Error).message);
                  setDeleting(false);
                }
              }}
            >
              <Trash2 size={18} />
            </button>
          </div>
        </div>
      </section>
      <ErrorText error={error || es.error} />
      <div className="section-title">
        <h2>这一程，留下的日记</h2>
        <Link to={'/revisit?collection=' + c.id}>
          回望这段阅读 <ArrowRight size={14} />
        </Link>
      </div>
      {es.data?.length ? (
        <div className="timeline">
          {es.data.map((e) => (
            <EntryCard key={e.id} entry={e} />
          ))}
        </div>
      ) : (
        <Empty title="从今天这一页开始">读到了哪里，想到了什么，都值得留下。</Empty>
      )}
      <Modal open={edit} onOpenChange={setEdit} title="编辑阅读主题">
        <CollectionForm initial={c} onDone={() => setEdit(false)} />
      </Modal>
    </>
  );
}

export function EntryPage() {
  const { id } = useParams(),
    navigate = useNavigate();
  const q = useQuery({ queryKey: ['entry', id], queryFn: () => api<Entry>('/entries/' + id) });
  const [error, setError] = useState('');
  return (
    <>
      <Link className="back-link" to={q.data ? '/shelf/' + q.data.collectionId : '/shelf'}>
        <ArrowLeft size={16} />
        回到阅读主题
      </Link>
      <PageHeading
        eyebrow="A PAGE OF YOUR LIFE"
        title="那天，留下的自己"
        description="文字有记忆，声音也是。"
        action={
          q.data ? (
            <div className="actions">
              <Link className="button secondary" to={'/entries/' + id + '/edit'}>
                <PenLine size={16} />
                编辑这一页
              </Link>
              <button
                className="icon-button danger-icon"
                aria-label="删除日记"
                onClick={async () => {
                  if (!window.confirm('删除这一页日记及其图片和声音？此操作无法撤销。')) return;
                  try {
                    await api('/entries/' + id + '?version=' + q.data!.version, {
                      method: 'DELETE',
                    });
                    await queryClient.invalidateQueries();
                    navigate('/shelf/' + q.data!.collectionId);
                  } catch (e) {
                    setError((e as Error).message);
                  }
                }}
              >
                <Trash2 size={17} />
              </button>
            </div>
          ) : undefined
        }
      />
      <ErrorText error={error || q.error} />
      {q.data ? (
        <EntryCard entry={q.data} showLink={false} />
      ) : q.isLoading ? (
        <p>正在打开这一页…</p>
      ) : null}
    </>
  );
}

export function Revisit() {
  const [searchParams, setSearchParams] = useSearchParams();
  const collection = searchParams.get('collection') || '';
  const month = searchParams.get('month') || '';

  const updateFilter = (next: { collection?: string; month?: string }) => {
    const params = new URLSearchParams(searchParams);
    if (next.collection !== undefined) {
      if (next.collection) params.set('collection', next.collection);
      else params.delete('collection');
    }
    if (next.month !== undefined) {
      if (next.month) params.set('month', next.month);
      else params.delete('month');
    }
    setSearchParams(params, { replace: true });
  };

  const cs = useCollections(),
    es = useEntries(collection || undefined, month || undefined),
    all = useEntries(collection || undefined);
  const ordered = all.data || [];
  const comparable = collection ? ordered : [];
  return (
    <>
      <PageHeading
        eyebrow="MEET YOURSELF AGAIN"
        title="回望"
        description="成长有时很轻。回头听听，才发现自己已经走了这么远。"
      />
      <div className="filter-bar">
        <label className="inline-label">
          阅读主题
          <select
            aria-label="筛选阅读主题"
            value={collection}
            onChange={(e) => updateFilter({ collection: e.target.value })}
          >
            <option value="">全部阅读</option>
            {cs.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
        <label className="inline-label">
          月份
          <input
            aria-label="筛选月份"
            type="month"
            value={month}
            onChange={(e) => updateFilter({ month: e.target.value })}
          />
        </label>
        {month && (
          <button className="text-link" onClick={() => updateFilter({ month: '' })}>
            全部月份
          </button>
        )}
      </div>
      <ErrorText error={cs.error || es.error || all.error} />
      {comparable.length >= 2 ? (
        <section className="comparison">
          <div>
            <span className="eyebrow">最初的那一页</span>
            <EntryCard compact entry={comparable.at(-1)!} />
          </div>
          <div>
            <span className="eyebrow">最近的你</span>
            <EntryCard compact entry={comparable[0]} />
          </div>
        </section>
      ) : (
        <div className="revisit-note">
          <Feather size={22} />
          <p>
            {collection
              ? '再留下一页，就能把最初与最近的自己放在一起。'
              : '选择一个阅读主题，听听最初与最近的自己。'}
          </p>
        </div>
      )}
      <div className="section-title">
        <h2>时光里的每一页</h2>
        <span className="caption">按阅读日期，慢慢翻阅</span>
      </div>
      {es.isLoading ? (
        <p>正在翻阅…</p>
      ) : es.data?.length ? (
        <div className="timeline">
          {es.data.map((e) => (
            <EntryCard entry={e} key={e.id} />
          ))}
        </div>
      ) : (
        <Empty title="这里会慢慢长出你的故事">每一次真诚的记录，都会留下回声。</Empty>
      )}
    </>
  );
}
