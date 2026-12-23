import { FEED_REACTION_EMOJI, POLL_OPTION_MAX, POLL_OPTIONS_MAX, POLL_OPTIONS_MIN, POST_TEXT_MAX, plural, type FeedReactionsDto, type PollDto, type StoriesDto, type StoryAuthorDto, type StoryDto,
  type StoryViewersDto, type UserPostDto } from '@altynka/core';
import { useEffect, useId, useRef, useState } from 'react';
import { useResource } from '../hooks/useResource';
import { api, ApiError } from '../lib/api';
import { ago } from '../lib/feedPosts';
import { preparePhoto, uploadPhoto } from '../lib/photos';
import { haptic } from '../lib/tg';
import { useMe } from '../state/me';
import { ActionSheet } from './ActionSheet';
import { Avatar, Icon } from './Icon';
import { UserPostCard } from './UserPost';
import { useToast } from './ui';

/**
 * Приёмы крупных соцсетей в нашем виде (openspec/changes/social-mechanics): истории на сутки,
 * опрос в посте, «Сохранённое» и серия недель. Всё работает за флагом своих постов (`me.posts`).
 */

const STORY_MS = 6000;
const reducedMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// ——— Опрос ———

/** Опрос в посте: до голоса результатов не видно (как в Telegram), голос можно сменить или отозвать. */
export function PollBlock({ postId, poll, onChange }: { postId: number; poll: PollDto; onChange: (poll: PollDto) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  function vote(option: number | null) {
    if (busy) return;
    setBusy(true);
    haptic('light');
    api.send<PollDto>('PUT', `/api/posts/${postId}/poll`, { option }, { refresh: false })
      .then(onChange)
      .catch(() => toast('Не получилось сохранить голос'))
      .finally(() => setBusy(false));
  }
  return <div className="poll" role="group" aria-label="Опрос" aria-busy={busy}>
    {poll.options.map((option, i) => {
      const share = poll.total ? Math.round(option.votes / poll.total * 100) : 0;
      const chosen = poll.myVote === i;
      return <button key={i} type="button" className={`poll-option${poll.showResults ? ' shown' : ''}${chosen ? ' chosen' : ''}`} aria-pressed={chosen}
        onClick={() => vote(chosen ? null : i)}>
        {poll.showResults && <span className="poll-bar" style={{ width: `${share}%` }} aria-hidden="true" />}
        <span className="poll-text">{chosen && <Icon name="check" />}{option.text}</span>
        {poll.showResults && <span className="poll-share">{share}%</span>}
      </button>;
    })}
    <small className="muted poll-total">{poll.total ? `${poll.total} ${plural(poll.total, 'голос', 'голоса', 'голосов')}` : 'Голосов пока нет'}
      {poll.myVote !== null ? ' · нажми свой вариант ещё раз, чтобы отозвать' : poll.showResults ? '' : ' · результаты после голоса'}</small>
  </div>;
}

/** Варианты опроса в «Новом посте». */
export function PollEditor({ options, onChange }: { options: string[]; onChange: (options: string[]) => void }) {
  const id = useId();
  return <fieldset className="poll-editor">
    <legend>Опрос</legend>
    {options.map((value, i) => <div key={i} className="poll-editor-row">
      <label className="sr-only" htmlFor={`${id}-${i}`}>Вариант {i + 1}</label>
      <input id={`${id}-${i}`} className="poll-input" value={value} maxLength={POLL_OPTION_MAX} placeholder={`Вариант ${i + 1}`}
        onChange={e => onChange(options.map((o, j) => j === i ? e.target.value : o))} />
      {options.length > POLL_OPTIONS_MIN && <button type="button" className="poll-remove" aria-label={`Убрать вариант ${i + 1}`}
        onClick={() => onChange(options.filter((_, j) => j !== i))}><Icon name="close" /></button>}
    </div>)}
    {options.length < POLL_OPTIONS_MAX && <button type="button" className="btn-text" onClick={() => onChange([...options, ''])}><Icon name="plus" />Вариант</button>}
  </fieldset>;
}

// ——— Истории ———

/** Ряд кружков над лентой: свои истории первыми, непросмотренные с цветным кольцом. */
export function StoriesRow() {
  const me = useMe();
  const { data, replace, reload } = useResource<StoriesDto>(me.posts ? '/api/stories' : null);
  const [open, setOpen] = useState<number | null>(null);
  const [writing, setWriting] = useState(false);
  if (!me.posts) return null;
  const authors = data?.authors ?? [];
  const mine = authors.find(a => a.mine);
  const markSeen = (storyId: number) => replace(d => ({ authors: d.authors.map(a => {
    const stories = a.stories.map(s => s.id === storyId ? { ...s, viewed: true } : s);
    return { ...a, stories, seen: stories.every(s => s.viewed) };
  }) }));
  const removeStory = (storyId: number) => replace(d => ({ authors: d.authors.map(a => ({ ...a, stories: a.stories.filter(s => s.id !== storyId) })).filter(a => a.stories.length) }));
  const patchStory = (story: StoryDto) => replace(d => ({ authors: d.authors.map(a => ({ ...a, stories: a.stories.map(s => s.id === story.id ? story : s) })) }));
  return <section className="stories" aria-label="Истории">
    <ul className="stories-row">
      <li><button type="button" className="story-bubble add" onClick={() => mine ? setOpen(authors.indexOf(mine)) : setWriting(true)}>
        <span className="story-ring own"><Avatar name={me.displayName} photoUrl={me.telegram?.photoUrl} />
          {!mine && <span className="story-plus" aria-hidden="true"><Icon name="plus" /></span>}</span>
        <span className="story-name">{mine ? 'Моя' : 'Добавить'}<span className="sr-only">{mine ? ' история' : ' историю'}</span></span>
      </button></li>
      {authors.map((a, i) => a.mine ? null : <li key={a.key}><button type="button" className="story-bubble" onClick={() => setOpen(i)}>
        <span className={`story-ring${a.seen ? ' seen' : ''}`}>{a.team ? <span className="feed-icon"><Icon name="shield" /></span> : <Avatar name={a.name} photoUrl={a.photoUrl} />}</span>
        <span className="story-name"><span className="sr-only">История: </span>{a.name}{!a.seen && <span className="sr-only"> (новая)</span>}</span>
      </button></li>)}
    </ul>
    {open !== null && authors[open] && <StoryViewer authors={authors} start={open} onClose={() => setOpen(null)} onSeen={markSeen}
      onRemoved={removeStory} onChange={patchStory} onAdd={() => { setOpen(null); setWriting(true); }} />}
    {writing && <StoryComposer onClose={() => setWriting(false)} onPosted={reload} />}
  </section>;
}

/** Просмотр историй: полоски сверху, тап справа — дальше, слева — назад, удержание — пауза. */
export function StoryViewer({ authors, start, onClose, onSeen, onRemoved, onChange, onAdd }: {
  authors: StoryAuthorDto[]; start: number; onClose: () => void; onSeen: (id: number) => void; onRemoved: (id: number) => void; onChange: (story: StoryDto) => void; onAdd: () => void;
}) {
  const toast = useToast();
  const [authorIndex, setAuthorIndex] = useState(start);
  const author = authors[authorIndex];
  const firstUnseen = (a: StoryAuthorDto | undefined) => Math.max(0, a?.stories.findIndex(s => !s.viewed) ?? 0);
  const [storyIndex, setStoryIndex] = useState(() => firstUnseen(authors[start]));
  const [paused, setPaused] = useState(false);
  const [viewers, setViewers] = useState(false);
  const [progress, setProgress] = useState(0);
  const story = author?.stories[Math.min(storyIndex, (author?.stories.length ?? 1) - 1)];
  const sent = useRef(new Set<number>());

  useEffect(() => {
    if (!story || story.viewed || sent.current.has(story.id) || author.mine) return;
    sent.current.add(story.id);
    onSeen(story.id);
    void api.send('POST', `/api/stories/${story.id}/view`, undefined, { refresh: false }).catch(() => undefined);
  }, [story, author, onSeen]);

  function next() {
    if (!author) return onClose();
    if (storyIndex < author.stories.length - 1) { setStoryIndex(storyIndex + 1); return; }
    if (authorIndex < authors.length - 1) { setAuthorIndex(authorIndex + 1); setStoryIndex(firstUnseen(authors[authorIndex + 1])); return; }
    onClose();
  }
  function prev() {
    if (storyIndex > 0) { setStoryIndex(storyIndex - 1); return; }
    if (authorIndex > 0) { setAuthorIndex(authorIndex - 1); setStoryIndex(0); }
  }
  // Таймер не идёт, когда человек держит палец, открыт список просмотров или включено «меньше движения».
  const hold = paused || viewers || reducedMotion();
  useEffect(() => { setProgress(0); }, [story?.id]);
  useEffect(() => {
    if (hold || !story) return;
    const started = performance.now() - progress * STORY_MS;
    let frame = 0;
    const tick = (t: number) => {
      const p = (t - started) / STORY_MS;
      if (p >= 1) { next(); return; }
      setProgress(p);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hold, story?.id]);

  function react() {
    if (!story) return;
    const reaction = story.myReaction === 'fire' ? null : 'fire';
    onChange({ ...story, myReaction: reaction });
    haptic('light');
    api.send<FeedReactionsDto>('PUT', `/api/posts/${story.id}/reaction`, { reaction }, { refresh: false })
      .catch(() => { onChange(story); toast('Не получилось сохранить реакцию'); });
  }
  function remove() {
    if (!story) return;
    api.send('DELETE', `/api/posts/${story.id}`).then(() => { toast('История удалена'); onRemoved(story.id); if (author.stories.length <= 1) onClose(); })
      .catch(() => toast('Не получилось удалить историю', { tone: 'error' }));
  }
  if (!author || !story) return null;
  const now = Date.now();
  const left = Math.max(1, Math.ceil((story.expiresAt - now) / 3_600_000));
  return <ActionSheet title={author.name} description={`${ago(story.createdAt, now)} · исчезнет через ${left} ч`} onClose={onClose} className="story-sheet">
    <div className="story-progress" aria-hidden="true">{author.stories.map((s, i) =>
      <span key={s.id}><i style={{ transform: `scaleX(${i < storyIndex ? 1 : i === storyIndex ? progress : 0})` }} /></span>)}</div>
    <div className={`story-frame${story.media ? ' photo' : ' text'}`}
      onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)} onPointerCancel={() => setPaused(false)} onPointerLeave={() => setPaused(false)}>
      {story.media ? <img src={story.media.url} alt="Фото истории" width={story.media.width} height={story.media.height} /> : null}
      {story.text && <p className="story-text">{story.text}</p>}
      <button type="button" className="story-tap prev" aria-label="Предыдущая история" onClick={prev} disabled={storyIndex === 0 && authorIndex === 0} />
      <button type="button" className="story-tap next" aria-label="Следующая история" onClick={next} />
    </div>
    <div className="story-actions">
      {story.views !== null
        ? <button type="button" className="btn-text" onClick={() => setViewers(true)}><Icon name="people" />{story.views} {plural(story.views, 'просмотр', 'просмотра', 'просмотров')}</button>
        : <button type="button" className="feed-reaction" aria-pressed={story.myReaction === 'fire'} aria-label="Огонь" onClick={react}>
          <span className="feed-emoji" aria-hidden="true">{FEED_REACTION_EMOJI.fire}</span></button>}
      <span className="story-actions-gap" />
      {author.mine && <button type="button" className="btn-text" onClick={onAdd}><Icon name="plus" />Ещё</button>}
      {story.canDelete && <button type="button" className="btn-text danger-text" onClick={remove}><Icon name="trash" />Удалить</button>}
    </div>
    {viewers && <StoryViewers id={story.id} onClose={() => setViewers(false)} />}
  </ActionSheet>;
}

function StoryViewers({ id, onClose }: { id: number; onClose: () => void }) {
  const { data, error } = useResource<StoryViewersDto>(`/api/stories/${id}/viewers`, { alwaysRefresh: true });
  return <ActionSheet title="Просмотры" description="Видишь только ты и организаторы команды" onClose={onClose}>
    {error ? <p className="muted">Не получилось загрузить</p> : !data ? <p className="muted">Загружаем…</p>
      : data.viewers.length ? <ul className="story-viewers">{data.viewers.map(v => <li key={v.userId}><Avatar name={v.name} photoUrl={v.photoUrl} />
        <b>{v.name}</b><small className="muted">{ago(v.viewedAt, Date.now())}</small></li>)}</ul>
      : <p className="muted">Пока никто не посмотрел</p>}
  </ActionSheet>;
}

/** Новая история: фото или текст на сутки, видят соигроки по группам. */
export function StoryComposer({ onClose, onPosted }: { onClose: () => void; onPosted: () => void }) {
  const toast = useToast();
  const textId = useId();
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<{ preview: string; id?: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.preview); }, [photo]);
  async function pick(file: File | undefined) {
    if (!file || !file.type.startsWith('image/')) return;
    const preview = URL.createObjectURL(file);
    setPhoto({ preview });
    try {
      const saved = await uploadPhoto((await preparePhoto(file)).blob);
      setPhoto(p => p && p.preview === preview ? { ...p, id: saved.id } : p);
    } catch {
      setPhoto(null);
      toast('Фото не загрузилось. Попробуй ещё раз.', { tone: 'error' });
    }
  }
  const uploading = !!photo && photo.id === undefined;
  const ready = !busy && !uploading && [...text].length <= POST_TEXT_MAX && (!!text.trim() || photo?.id !== undefined);
  async function publish() {
    if (!ready) return;
    setBusy(true);
    try {
      await api.send('POST', '/api/posts', { text, audience: 'groups', story: true, mediaIds: photo?.id !== undefined ? [photo.id] : [] });
      haptic('success');
      toast('История на сутки опубликована');
      onPosted();
      onClose();
    } catch (e) {
      toast(e instanceof ApiError && e.code === 'too_many' ? 'На сегодня достаточно: попробуй завтра' : 'Не получилось опубликовать', { tone: 'error' });
    } finally { setBusy(false); }
  }
  return <ActionSheet title="Новая история" description="Исчезнет через 24 часа. Видят соигроки по группам." onClose={onClose} busy={busy}
    footer={<button type="button" className="btn primary wide" disabled={!ready} onClick={() => void publish()}>{busy ? 'Публикуем…' : uploading ? 'Загружаем фото…' : 'Опубликовать'}</button>}>
    <input ref={picker} type="file" accept="image/*" hidden onChange={e => void pick(e.target.files?.[0])} />
    {photo ? <div className="story-compose-photo"><img src={photo.preview} alt="Фото истории" />
      <button type="button" className="composer-photo-remove" aria-label="Убрать фото" onClick={() => setPhoto(null)}><Icon name="close" /></button></div>
      : <button type="button" className="card material-graphite story-compose-pick" onClick={() => picker.current?.click()}><Icon name="plus" />Фото с игры</button>}
    <label className="sr-only" htmlFor={textId}>Текст истории</label>
    <textarea id={textId} className="composer-text" rows={3} value={text} placeholder="Подпись или просто текст: «Кто сегодня на поле?»" onChange={e => setText(e.target.value)} />
  </ActionSheet>;
}

// ——— «Сохранённое» ———

/** Закладки в профиле: видит только сам человек. */
export function SavedPosts() {
  const me = useMe();
  const { data, replace } = useResource<{ posts: UserPostDto[] }>(me.posts ? '/api/saved' : null);
  const [all, setAll] = useState(false);
  const posts = data?.posts ?? [];
  if (!me.posts || !posts.length) return null;
  return <section aria-labelledby="saved-posts">
    <h2 className="section" id="saved-posts">Сохранённое</h2>
    <ul className="feed">{(all ? posts : posts.slice(0, 3)).map(post => <UserPostCard key={post.id} post={post}
      onChange={next => replace(d => ({ posts: next.saved === false ? d.posts.filter(p => p.id !== next.id) : d.posts.map(p => p.id === next.id ? next : p) }))}
      onRemove={id => replace(d => ({ posts: d.posts.filter(p => p.id !== id) }))} />)}</ul>
    {!all && posts.length > 3 && <button type="button" className="btn-text feed-more" onClick={() => setAll(true)}>Показать все {posts.length}</button>}
  </section>;
}

// ——— Серия ———

/** «🔥 5 недель подряд»: серия игр по неделям; меньше двух недель не показываем. */
export function StreakBadge({ weeks }: { weeks: number | undefined }) {
  if (!weeks || weeks < 2) return null;
  return <p className="streak-badge" aria-label={`Играет ${weeks} ${plural(weeks, 'неделю', 'недели', 'недель')} подряд`}>
    <span aria-hidden="true">🔥</span><b>{weeks}</b> {plural(weeks, 'неделя', 'недели', 'недель')} подряд на поле</p>;
}
