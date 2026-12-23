import { COMMENT_TEXT_MAX, type CommentDto, type CommentsDto, type FeedPostDto, type FeedReaction, type FeedReactionsDto, type PostPageDto, type UserPostDto } from '@altynka/core';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { ActionSheet } from '../components/ActionSheet';
import { CeremonyCards } from '../components/CeremonyPost';
import { GroupTag } from '../components/GroupTag';
import { Avatar, Icon } from '../components/Icon';
import { ReportSheet } from '../components/Social';
import { ReactionRow, UserPostCard } from '../components/UserPost';
import { EmptyState, ErrorNote, Screen, useReveal, useToast } from '../components/ui';
import { PlayersSkeleton } from '../components/skeletons';
import { useResource } from '../hooks/useResource';
import { api, ApiError } from '../lib/api';
import { ago, dayLabel, toggled } from '../lib/feedPosts';
import { haptic } from '../lib/tg';
import { useMe } from '../state/me';
import { PlayerProfileSheet } from './PlayerProfile';

/** `/post/12` — свой пост, `/post/m34` — пост о матче. */
export function parsePostParam(raw: string): { source: 'user' | 'match'; id: number } | null {
  const m = /^(m?)([1-9]\d*)$/.exec(raw);
  return m && Number.isSafeInteger(Number(m[2])) ? { source: m[1] ? 'match' : 'user', id: Number(m[2]) } : null;
}

const COMMENT_ERRORS: Record<string, string> = {
  blocked: 'Автор поста ограничил тебе обсуждение.',
  too_many: 'На сегодня комментариев достаточно: попробуй завтра.',
  too_long: `Слишком длинно: не больше ${COMMENT_TEXT_MAX} символов.`,
  not_found: 'Пост удалён или больше не доступен.',
};

/**
 * Экран поста с обсуждением. Поле ввода всегда внизу, «Ответить» подставляет имя и ставит курсор, новый
 * комментарий появляется сразу, а ошибка возвращает текст в поле.
 */
export function Post({ param }: { param: string }) {
  const parsed = parsePostParam(param);
  const base = parsed ? (parsed.source === 'user' ? `/api/posts/${parsed.id}` : `/api/match-posts/${parsed.id}`) : null;
  const { data, error, loading, reload, replace } = useResource<PostPageDto>(base, { alwaysRefresh: true });
  const reveal = useReveal(loading && !data);
  const [, navigate] = useLocation();
  const me = useMe();
  const toast = useToast();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [older, setOlder] = useState(false);
  const [menu, setMenu] = useState<CommentDto | null>(null);
  const [reporting, setReporting] = useState<number | null>(null);
  const [profileId, setProfileId] = useState<number | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const inputId = useId();
  const now = Date.now();

  // Поле растёт вместе с текстом, но не выше трети экрана.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight / 3))}px`;
  }, [text]);

  const comments = data?.comments.comments ?? [];
  const setComments = (update: (c: CommentsDto) => CommentsDto) => replace(page => ({ ...page, comments: update(page.comments) }));
  const bump = (delta: number) => replace(page => page.post.source === 'user'
    ? { ...page, post: { source: 'user', item: { ...page.post.item, comments: Math.max(0, page.post.item.comments + delta) } } }
    : { ...page, post: { source: 'match', item: { ...page.post.item, comments: Math.max(0, (page.post.item.comments ?? 0) + delta) } } });

  async function send() {
    const body = text.trim();
    if (!body || sending || !base) return;
    setSending(true);
    const temp: CommentDto = { id: -now, text: body, createdAt: now, deleted: false, canDelete: false,
      author: { userId: me.userId, name: me.displayName, photoUrl: me.telegram?.photoUrl ?? null } };
    setComments(c => ({ ...c, comments: [...c.comments, temp] }));
    setText('');
    requestAnimationFrame(() => list.current?.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    try {
      const saved = await api.send<{ comment: CommentDto }>('POST', `${base}/comments`, { text: body }, { refresh: false });
      setComments(c => ({ ...c, comments: c.comments.map(x => x.id === temp.id ? saved.comment : x) }));
      bump(1);
      haptic('light');
    } catch (e) {
      setComments(c => ({ ...c, comments: c.comments.filter(x => x.id !== temp.id) }));
      setText(current => current || body);
      toast(e instanceof ApiError ? COMMENT_ERRORS[e.code] ?? 'Не получилось отправить. Попробуй ещё раз.' : 'Нет связи. Комментарий остался в поле.', { tone: 'error' });
    } finally {
      setSending(false);
    }
  }

  function reply(c: CommentDto) {
    if (!c.author) return;
    const prefix = `${c.author.name}, `;
    setText(current => current.startsWith(prefix) ? current : prefix + current);
    requestAnimationFrame(() => { const el = input.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
  }

  async function remove(c: CommentDto) {
    setMenu(null);
    setComments(list => ({ ...list, comments: list.comments.map(x => x.id === c.id ? { ...x, deleted: true, text: '', author: null, canDelete: false } : x) }));
    try { await api.send('DELETE', `${base}/comments/${c.id}`, undefined, { refresh: false }); bump(-1); toast('Комментарий удалён'); }
    catch { reload(); toast('Не получилось удалить. Попробуй ещё раз.', { tone: 'error' }); }
  }

  async function loadOlder() {
    if (!base || !comments.length) return;
    setOlder(true);
    try {
      const page = await api.get<CommentsDto>(`${base}/comments?before=${comments[0].id}`);
      setComments(c => ({ more: page.more, comments: [...page.comments, ...c.comments] }));
    } catch { toast('Не получилось загрузить. Попробуй ещё раз.', { tone: 'error' }); }
    finally { setOlder(false); }
  }

  const post = data?.post;
  return <Screen title="Обсуждение" back="/" className="post-screen">
    {loading && !data && <PlayersSkeleton />}
    {(error || !parsed) && (error?.status === 404 || !parsed
      ? <EmptyState title="Пост не найден" text="Его удалили или он больше тебе не доступен." action={<Link className="btn primary" href="/">На главную</Link>} />
      : <ErrorNote text="Не получилось загрузить пост" retry={reload} />)}
    {post && <div className={reveal}>
      <ul className="feed post-single">
        {post.source === 'user'
          ? <UserPostCard standalone post={post.item} now={now}
            onChange={(next: UserPostDto) => replace(page => ({ ...page, post: { source: 'user', item: next } }))}
            onRemove={() => navigate('/', { replace: true })} />
          : <MatchPostCard post={post.item} onChange={next => replace(page => ({ ...page, post: { source: 'match', item: next } }))} onOpenPlayer={setProfileId} now={now} />}
      </ul>

      <h2 className="section" id="post-comments">{comments.length ? 'Комментарии' : 'Пока без комментариев'}</h2>
      {data.comments.more && <button type="button" className="btn-text post-older" disabled={older} onClick={() => void loadOlder()}>{older ? 'Загружаем…' : 'Показать предыдущие'}</button>}
      {comments.length > 0 ? <ol ref={list} className="comments" aria-labelledby="post-comments">
        {comments.map(c => <li key={c.id} className={`comment${c.deleted ? ' deleted' : ''}${c.id < 0 ? ' pending' : ''}`}>
          {c.deleted ? <p className="muted comment-deleted">Комментарий удалён</p> : <>
            <button type="button" className="comment-avatar" disabled={!c.author}
              onClick={() => c.author && setProfileId(c.author.userId)}><Avatar name={c.author?.name ?? 'Игрок'} photoUrl={c.author?.photoUrl} /><span className="sr-only">Профиль: {c.author?.name ?? 'Игрок'}</span></button>
            <div className="comment-body">
              <p className="comment-head"><b>{c.author?.name ?? 'Игрок'}</b><small>{c.id < 0 ? 'отправляем…' : ago(c.createdAt, now)}</small></p>
              <p className="comment-text">{c.text}</p>
              {c.id > 0 && <div className="comment-actions">
                {data.canComment && c.author && c.author.userId !== me.userId && <button type="button" className="btn-text" onClick={() => reply(c)}>Ответить</button>}
                {(c.canDelete || (c.author && c.author.userId !== me.userId && !!me.social)) &&
                  <button type="button" className="btn-text comment-more" aria-label="Действия с комментарием" onClick={() => setMenu(c)}><Icon name="more" /></button>}
              </div>}
            </div>
          </>}
        </li>)}
      </ol> : <p className="muted comments-empty">{data.canComment ? 'Напиши первым — автор поста получит уведомление.' : 'Обсуждение тебе недоступно.'}</p>}

      {data.canComment ? <form className="comment-composer" onSubmit={e => { e.preventDefault(); void send(); }}>
        <label className="sr-only" htmlFor={inputId}>Комментарий</label>
        <textarea ref={input} id={inputId} rows={1} value={text} maxLength={COMMENT_TEXT_MAX * 2} placeholder="Комментарий…"
          onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); } }} />
        <button type="submit" className="comment-send" aria-label="Отправить" disabled={!text.trim() || sending || [...text].length > COMMENT_TEXT_MAX}><Icon name="arrow" /></button>
      </form> : null}
    </div>}
    {menu && <ActionSheet title="Комментарий" description={menu.text.slice(0, 120)} onClose={() => setMenu(null)}>
      {menu.author && menu.author.userId !== me.userId && data?.canComment && <button type="button" className="sheet-action" onClick={() => { const c = menu; setMenu(null); reply(c); }}>Ответить<Icon name="chat" /></button>}
      {menu.author && menu.author.userId !== me.userId && !!me.social && <button type="button" className="sheet-action" onClick={() => { setReporting(menu.id); setMenu(null); }}>Пожаловаться<Icon name="alert" /></button>}
      {menu.canDelete && <button type="button" className="sheet-action danger-text" onClick={() => void remove(menu)}>Удалить комментарий<Icon name="trash" /></button>}
    </ActionSheet>}
    {reporting !== null && <ReportSheet target="comment" id={reporting} onClose={() => setReporting(null)} />}
    {profileId !== null && <PlayerProfileSheet key={profileId} userId={profileId} onClose={() => setProfileId(null)} />}
  </Screen>;
}

/** Пост о матче на экране обсуждения: текст, карточки церемонии, реакции и переход к матчу. */
function MatchPostCard({ post, onChange, onOpenPlayer, now }: { post: FeedPostDto; onChange: (post: FeedPostDto) => void; onOpenPlayer: (id: number) => void; now: number }) {
  const me = useMe();
  const toast = useToast();
  const member = me.communities.some(c => c.id === post.community.id);
  function react(reaction: FeedReaction) {
    const next = toggled(post, reaction);
    onChange({ ...post, ...next });
    api.send<FeedReactionsDto>('PUT', `/api/feed/${post.id}/reaction`, { reaction: next.myReaction }, { refresh: false })
      .then(saved => onChange({ ...post, ...saved }))
      .catch(() => { onChange(post); toast('Не получилось сохранить реакцию'); });
  }
  const cards = post.kind === 'ceremony' && post.ceremony?.length ? post.ceremony : null;
  return <li className="card material-graphite feed-post">
    <div className="feed-open">
      <span className="feed-head">
        {post.player ? <Avatar name={post.player.name} photoUrl={post.player.photoUrl} /> : <span className="feed-icon"><Icon name="trophy" /></span>}
        <span className="feed-meta"><b>{post.player?.name ?? post.community.title}</b><small>{dayLabel(post.createdAt, now)}</small></span>
      </span>
      <span className="feed-text">{post.text}</span>
    </div>
    {cards && <CeremonyCards cards={cards} onOpen={onOpenPlayer} />}
    <ReactionRow value={{ reactions: post.reactions ?? { fire: 0, good: 0, bad: 0 }, myReaction: post.myReaction ?? null }} onReact={react}>
      <GroupTag community={post.community} />
    </ReactionRow>
    {member && <Link className="btn-text post-match-link" href={`/event/${post.eventId}?tab=games`}>Открыть матч<Icon name="back" className="chevron-right" /></Link>}
  </li>;
}
