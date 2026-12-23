import { FEED_REACTIONS, FEED_REACTION_EMOJI, FEED_REACTION_LABEL, plural, postPath, type FeedReaction, type FeedReactionsDto, type PostMediaDto, type UserPostDto } from '@altynka/core';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { api } from '../lib/api';
import { postLink } from '../lib/bot';
import { ago, toggled } from '../lib/feedPosts';
import { shareLink } from '../lib/tg';
import { useMe } from '../state/me';
import { ActionSheet } from './ActionSheet';
import { Composer } from './Composer';
import { Avatar, Icon } from './Icon';
import { ReportSheet } from './Social';
import { ConfirmButton, useToast } from './ui';

/** Длинный текст в ленте сворачивается до нескольких строк; «ещё» раскрывает его на месте. */
const CLAMP_CHARS = 280;

/** Три реакции; пустой ряд — одна кнопка «Реакция», чтобы лента не пестрела нулями. */
export function ReactionRow({ value, onReact, children }: { value: FeedReactionsDto; onReact: (r: FeedReaction) => void; children?: React.ReactNode }) {
  const [unfolded, setUnfolded] = useState(false);
  const empty = FEED_REACTIONS.every(r => !(value.reactions?.[r] > 0)) && !value.myReaction;
  return <div className={`feed-reactions${unfolded ? ' unfolding' : ''}`} role="group" aria-label="Реакции">
    {!empty || unfolded ? FEED_REACTIONS.map(reaction => {
      const count = value.reactions?.[reaction] ?? 0;
      return <button key={reaction} type="button" className="feed-reaction" aria-pressed={value.myReaction === reaction}
        aria-label={`${FEED_REACTION_LABEL[reaction]}${count ? `, ${count}` : ''}`} onClick={() => onReact(reaction)}>
        <span className="feed-emoji" aria-hidden="true">{FEED_REACTION_EMOJI[reaction]}</span>{count > 0 && <span aria-hidden="true">{count}</span>}
      </button>;
    }) : <button type="button" className="feed-reaction feed-react-add" aria-expanded="false" onClick={event => {
      const row = event.currentTarget.parentElement;
      setUnfolded(true);
      requestAnimationFrame(() => row?.querySelector<HTMLButtonElement>('.feed-reaction')?.focus({ preventScroll: true }));
    }}><Icon name="smile" />Реакция</button>}
    {children}
  </div>;
}

/** Кнопка обсуждения: число комментариев или приглашение написать первым. */
export function CommentsLink({ href, count }: { href: string; count: number }) {
  return <Link className="feed-reaction feed-comments" href={href} aria-label={count ? `Комментарии, ${count}` : undefined}>
    <Icon name="chat" />{count > 0 ? <span aria-hidden="true">{count}</span> : <span>Обсудить</span>}
  </Link>;
}

/** Фото поста: одно — во всю ширину, несколько — сеткой. В ленте ведут на экран поста. */
export function PostPhotos({ media, href, full = false }: { media: PostMediaDto[]; href?: string; full?: boolean }) {
  if (!media.length) return null;
  if (full) return <div className="post-photos full">{media.map((m, i) =>
    <img key={m.id} src={m.url} alt={`Фото ${i + 1} из ${media.length}`} width={m.width} height={m.height} loading="lazy" decoding="async" />)}</div>;
  const grid = <div className={`post-photos n${Math.min(media.length, 4)}`}>{media.slice(0, 4).map((m, i) =>
    <img key={m.id} src={m.url} alt={`Фото ${i + 1} из ${media.length}`} loading="lazy" decoding="async"
      style={media.length === 1 ? { aspectRatio: `${m.width} / ${Math.max(m.height, m.width * 0.6)}` } : undefined} />)}</div>;
  return href ? <Link href={href} className="post-photos-link" aria-label={`Открыть ${media.length} ${plural(media.length, 'фото', 'фото', 'фото')}`}>{grid}</Link> : grid;
}

export function PostHead({ post, now }: { post: UserPostDto; now: number }) {
  const name = post.team ? post.team.title : post.author?.name ?? 'Игрок';
  const meta = [post.team && post.author ? post.author.name : null, ago(post.createdAt, now), post.editedAt ? 'изменён' : null].filter(Boolean).join(' · ');
  return <span className="feed-head">
    {post.team ? <span className="feed-icon"><Icon name="shield" /></span> : <Avatar name={name} photoUrl={post.author?.photoUrl} />}
    <span className="feed-meta"><b>{name}</b><small>{meta}{post.audience === 'public' ? <> · <span className="post-audience">все</span></> : null}</small></span>
  </span>;
}

/**
 * Свой пост в ленте, на странице команды и в профиле. Всё, что можно сделать с постом, — на месте:
 * реакция, обсуждение, «⋯» с правкой, удалением, ссылкой и жалобой.
 */
export function UserPostCard({ post, onChange, onRemove, standalone = false, now = Date.now() }: {
  post: UserPostDto; onChange: (post: UserPostDto) => void; onRemove: (id: number) => void; standalone?: boolean; now?: number;
}) {
  const clamp = !standalone;
  const me = useMe();
  const toast = useToast();
  const [, navigate] = useLocation();
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const href = postPath('user', post.id);
  const long = clamp && [...post.text].length > CLAMP_CHARS;
  const mine = post.author?.userId === me.userId;
  function react(reaction: FeedReaction) {
    const next = toggled(post, reaction);
    onChange({ ...post, ...next });
    api.send<FeedReactionsDto>('PUT', `/api/posts/${post.id}/reaction`, { reaction: next.myReaction }, { refresh: false })
      .then(saved => onChange({ ...post, ...saved }))
      .catch(() => { onChange(post); toast('Не получилось сохранить реакцию'); });
  }
  function remove() {
    setMenu(false);
    onRemove(post.id);
    api.send('DELETE', `/api/posts/${post.id}`).then(() => toast('Пост удалён'))
      .catch(() => { onChange(post); toast('Не получилось удалить пост. Попробуй ещё раз.', { tone: 'error' }); });
  }
  return <li className="card material-graphite feed-post user-post has-menu">
    {post.hidden && <p className="post-hidden-note"><Icon name="alert" />Скрыт модерацией: пост видишь только ты</p>}
    {standalone ? <div className="feed-open"><PostHead post={post} now={now} /></div> : <Link className="feed-open" href={href}><PostHead post={post} now={now} /></Link>}
    {post.text && <p className={`post-text${long && !expanded ? ' clamped' : ''}`}>{post.text}</p>}
    {long && !expanded && <button type="button" className="btn-text post-more" onClick={() => setExpanded(true)}>ещё</button>}
    {standalone ? <PostPhotos media={post.media} full /> : <PostPhotos media={post.media} href={href} />}
    <button type="button" className="player-menu-button feed-menu" aria-label="Действия с постом" onClick={() => setMenu(true)}><Icon name="more" /></button>
    <ReactionRow value={post} onReact={react}>{!standalone && <CommentsLink href={href} count={post.comments} />}</ReactionRow>
    {menu && <ActionSheet title="Пост" description={post.text.slice(0, 120) || undefined} onClose={() => setMenu(false)}>
      {!standalone && <button type="button" className="sheet-action" onClick={() => { setMenu(false); navigate(href); }}>Открыть обсуждение<Icon name="chat" /></button>}
      {post.canEdit && <button type="button" className="sheet-action" onClick={() => { setMenu(false); setEditing(true); }}>Изменить текст<Icon name="settings" /></button>}
      <button type="button" className="sheet-action" onClick={() => { setMenu(false); shareLink(postLink('user', post.id), post.text.slice(0, 100)); }}>Поделиться<Icon name="share" /></button>
      {!mine && !!me.social && <button type="button" className="sheet-action" onClick={() => { setMenu(false); setReporting(true); }}>Пожаловаться<Icon name="alert" /></button>}
      {post.canDelete && <ConfirmButton className="sheet-action danger-text" label="Удалить пост" confirmLabel="Точно удалить? Пост и обсуждение исчезнут" onConfirm={remove} />}
    </ActionSheet>}
    {editing && <Composer edit={post} onClose={() => setEditing(false)} onPosted={onChange} />}
    {reporting && <ReportSheet target="user_post" id={post.id} onClose={() => setReporting(false)} />}
  </li>;
}
