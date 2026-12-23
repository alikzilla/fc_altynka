import { FEED_REACTIONS, FEED_REACTION_EMOJI, FEED_REACTION_LABEL, postPath, type FeedDto, type FeedKind, type FeedPostDto, type FeedReaction, type FeedReactionsDto, type UserPostDto } from '@altynka/core';
import { Fragment, useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { useResource } from '../hooks/useResource';
import { dayLabel, toggled } from '../lib/feedPosts';
import { api } from '../lib/api';
import { GroupTag } from './GroupTag';
import { PlayerProfileSheet } from '../screens/PlayerProfile';
import { useMe } from '../state/me';
import { ActionSheet } from './ActionSheet';
import { CeremonyCards } from './CeremonyPost';
import { Avatar, Icon } from './Icon';
import { HomeFeedSkeleton } from './skeletons';
import { SocialMenu } from './Social';
import { Composer } from './Composer';
import { CommentsLink, UserPostCard } from './UserPost';
import { StoriesRow } from './Engage';
import { ConfirmButton, useReveal, useToast } from './ui';

const PREVIEW = 5;
type IconName = Parameters<typeof Icon>[0]['name'];
const ICON: Record<FeedKind, IconName> = {
  winner: 'trophy', hero: 'flame', hat_trick: 'ball', scorer: 'ball', assistant: 'target', duo: 'people', blowout: 'flame', goal_fest: 'ball',
  streak: 'flame', summary: 'ball', achievement: 'shield', debut: 'user', scoring_run: 'ball', winning_run: 'trophy', top_rated: 'trophy', awards: 'star', ceremony: 'trophy',
  signup_open: 'calendar', scheduled: 'clock', squad_full: 'people', teams_ready: 'shirt',
};

/** The heading of a post, like the author line of a social post: what kind of news this is. */
const LABEL: Record<FeedKind, string> = {
  winner: 'Итог матча', hero: 'Герой матча', hat_trick: 'Хет-трик', scorer: 'Бомбардир', assistant: 'Ассистент', duo: 'Связка',
  blowout: 'Крупный счёт', goal_fest: 'Голевая игра', streak: 'Серия побед', summary: 'Матч в цифрах', achievement: 'Достижение',
  debut: 'Дебют', scoring_run: 'Голевая серия', winning_run: 'Победная серия', top_rated: 'Выбор игроков', awards: 'Награды матча', ceremony: 'Церемония',
  signup_open: 'Запись открыта', scheduled: 'Время и поле', squad_full: 'Состав собран', teams_ready: 'Составы',
};

/** Team news opens the teams tab, a finished match its games. A post about a player opens that player's profile in place. */
function target(post: FeedPostDto): string {
  if (post.kind === 'teams_ready') return `/event/${post.eventId}?tab=teams`;
  if (post.kind === 'signup_open' || post.kind === 'scheduled' || post.kind === 'squad_full' || post.kind === 'top_rated' || post.kind === 'awards' || post.kind === 'ceremony') return `/event/${post.eventId}`;
  return `/event/${post.eventId}?tab=games`;
}

/** Names of players and teams stand out, so the feed can be scanned for «who». */
function emphasise(text: string, names: readonly string[]): ReactNode {
  const found = [...new Set(names)].filter(Boolean).sort((a, b) => b.length - a.length);
  let parts: (string | { name: string })[] = [text];
  for (const name of found) parts = parts.flatMap(part => typeof part !== 'string' ? [part]
    : part.split(name).flatMap((piece, i) => i ? [{ name }, piece] : [piece]));
  return parts.map((part, i) => typeof part === 'string' ? <Fragment key={i}>{part}</Fragment> : <b key={i}>{part.name}</b>);
}

type FeedTab = 'groups' | 'following' | 'popular';

/**
 * Short stories about played and upcoming matches of the person's groups. Silent when there is nothing to tell.
 * With the social network on, a second tab shows posts of followed players and open teams.
 */
export function NewsFeed() {
  const me = useMe();
  const social = !!me.social;
  const canWrite = !!me.posts;
  const [tab, setTab] = useState<FeedTab>('groups');
  // «Популярное» — свои посты за неделю по реакциям и обсуждениям (как вкладки «Рекомендации» в TikTok и YouTube, но без бесконечной ленты).
  const tabs = ([['groups', 'Мои группы'], ...(social ? [['following', 'Подписки']] : []), ...(canWrite ? [['popular', 'Популярное']] : [])] as [FeedTab, string][]);
  const current = tabs.some(([value]) => value === tab) ? tab : 'groups';
  const { data, loading, replace, reload } = useResource<FeedDto>(current === 'groups' ? '/api/feed' : `/api/feed?tab=${current}`);
  const reveal = useReveal(loading && !data);
  const posts = Array.isArray(data?.posts) ? data.posts : [];
  const userPosts = Array.isArray(data?.userPosts) ? data.userPosts : [];
  const [writing, setWriting] = useState(false);
  const any = posts.length + userPosts.length > 0;
  // The first load holds the place of the cards; a group with nothing to tell shows no section at all.
  if (!social && !canWrite && !any) return loading && !data ? <HomeFeedSkeleton /> : null;
  if ((social || canWrite) && current === 'groups' && !any && loading && !data) return <HomeFeedSkeleton />;
  return <section className={`home-section ${reveal}`} aria-labelledby="home-feed">
    <div className="section-heading"><h2 id="home-feed">Лента</h2>
      {canWrite && <button type="button" className="btn-text feed-write" onClick={() => setWriting(true)}><Icon name="plus" />Написать</button>}</div>
    {writing && <Composer onClose={() => setWriting(false)} onPosted={post => {
      if (current !== 'groups') setTab('groups');
      replace(feed => ({ ...feed, userPosts: [post, ...(feed.userPosts ?? []).filter(p => p.id !== post.id)] }));
    }} />}
    <StoriesRow />
    {tabs.length > 1 && <div className="tabs feed-tabs" role="tablist" aria-label="Лента">
      {tabs.map(([value, label], i) => <button key={value} type="button" role="tab" id={`feed-${value}`}
        aria-selected={current === value} aria-controls="feed-panel" tabIndex={current === value ? 0 : -1} className={current === value ? 'on' : ''} onClick={() => setTab(value)}
        onKeyDown={e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length][0]; setTab(next); document.getElementById(`feed-${next}`)?.focus(); } }}>{label}</button>)}
    </div>}
    <div id="feed-panel" role={tabs.length > 1 ? 'tabpanel' : undefined} aria-labelledby={tabs.length > 1 ? `feed-${current}` : undefined}>
      {any ? <FeedPosts posts={posts} userPosts={userPosts} replace={replace} reload={reload} ranked={current === 'popular'} />
        : loading && !data ? null
        : current === 'popular' ? <div className="card material-graphite feed-empty"><b>За неделю пока ничего не зажгло</b>
          <p className="muted">Здесь собираются посты соигроков, которые чаще всего обсуждают и отмечают 🔥.</p></div>
        : current === 'following' ? <div className="card material-graphite feed-empty"><b>Пока ни на кого не подписан</b>
          <p className="muted">Подпишись на игроков и открытые команды: их новости появятся здесь.</p>
          <Link className="btn primary" href="/discover">Найти команды и игроков</Link></div>
        : canWrite ? <div className="card material-graphite feed-empty"><b>Пока тихо</b>
          <p className="muted">Расскажи, как прошла игра, или позови на следующую: пост увидят соигроки по группам.</p>
          <button type="button" className="btn primary" onClick={() => setWriting(true)}>Написать пост</button></div>
        : <p className="muted feed-empty-text">Пока новостей нет.</p>}
    </div>
  </section>;
}

/** A list of feed posts with reactions, the player sheet, the admin's delete and, with the social network on, a report. */
export function FeedPosts({ posts, userPosts = [], replace, reload, preview = PREVIEW, ranked = false }: { posts: FeedPostDto[]; userPosts?: UserPostDto[]; replace: (update: (feed: FeedDto) => FeedDto) => void; reload: () => void; preview?: number; ranked?: boolean }) {
  const me = useMe();
  const [all, setAll] = useState(false);
  // Posts whose reaction row the person unfolded themselves; those animate, loaded rows do not.
  const [unfolded, setUnfolded] = useState<ReadonlySet<number>>(new Set());
  const [menu, setMenu] = useState<FeedPostDto | null>(null);
  const [reporting, setReporting] = useState<FeedPostDto | null>(null);
  const [profileId, setProfileId] = useState<number | null>(null);
  const toast = useToast();
  const now = Date.now();
  // Свои посты и посты о матчах — одна лента по времени.
  const merged: ({ user: UserPostDto } | { match: FeedPostDto })[] = [...userPosts.map(user => ({ user })), ...posts.map(match => ({ match }))];
  // «Популярное» приходит уже в порядке веса.
  const items = ranked ? merged : merged.sort((a, b) => ('user' in b ? b.user.createdAt : b.match.createdAt) - ('user' in a ? a.user.createdAt : a.match.createdAt));
  const shown = all ? items : items.slice(0, preview);
  const changeUser = (next: UserPostDto) => replace(feed => ({ ...feed, userPosts: (feed.userPosts ?? []).map(p => p.id === next.id ? next : p) }));
  const removeUser = (id: number) => replace(feed => ({ ...feed, userPosts: (feed.userPosts ?? []).filter(p => p.id !== id) }));
  const patch = (id: number, next: FeedReactionsDto) => replace(feed => ({ ...feed, posts: feed.posts.map(p => p.id === id ? { ...p, ...next } : p) }));
  // The tap shows at once; the server's counts settle it, and a failure puts the true state back.
  function react(post: FeedPostDto, reaction: FeedReaction) {
    const next = toggled(post, reaction);
    patch(post.id, next);
    api.send<FeedReactionsDto>('PUT', `/api/feed/${post.id}/reaction`, { reaction: next.myReaction })
      .then(saved => patch(post.id, saved))
      .catch(() => { reload(); toast('Не получилось сохранить реакцию'); });
  }
  const isAdmin = (post: FeedPostDto) => me.communities.some(c => c.id === post.community.id && c.role === 'admin');
  const canReport = !!me.social;
  // The post leaves at once; a refused removal puts it back where it stood.
  function remove(post: FeedPostDto) {
    const index = posts.findIndex(p => p.id === post.id);
    replace(feed => ({ ...feed, posts: feed.posts.filter(p => p.id !== post.id) }));
    setMenu(null);
    api.send('DELETE', `/api/feed/${post.id}`)
      .then(() => toast('Пост удалён'))
      .catch(() => {
        replace(feed => feed.posts.some(p => p.id === post.id) ? feed : { ...feed, posts: [...feed.posts.slice(0, Math.max(0, index)), post, ...feed.posts.slice(Math.max(0, index))] });
        toast('Не получилось удалить пост. Попробуй ещё раз.', { tone: 'error' });
      });
  }
  return <>
    <ul className="feed">
      {shown.map(item => {
        if ('user' in item) return <UserPostCard key={`u${item.user.id}`} post={item.user} now={now} onChange={changeUser} onRemove={removeUser} />;
        const post = item.match;
        const day = dayLabel(post.createdAt, now), label = LABEL[post.kind] ?? 'Новость';
        const content = <>
            <span className="feed-head">
              {post.player ? <Avatar name={post.player.name} photoUrl={post.player.photoUrl} />
                : <span className={`feed-icon${post.teamColor ? ` team-${post.teamColor}` : ''}`}><Icon name={ICON[post.kind] ?? 'ball'} /></span>}
              <span className="feed-meta">{post.player ? <><b>{post.player.name}</b><small>{label} · {day}</small></> : <><b>{label}</b><small>{day}</small></>}</span>
            </span>
            <span className="feed-text">{emphasise(post.text, post.highlights ?? [])}</span>
        </>;
        const admin = isAdmin(post);
        const member = me.communities.some(c => c.id === post.community.id);
        const hasMenu = admin || canReport;
        // A ceremony is about several people: its line leads to the match, each card to its winner.
        const cards = post.kind === 'ceremony' && Array.isArray(post.ceremony) && post.ceremony.length ? post.ceremony : null;
        const empty = FEED_REACTIONS.every(r => !(post.reactions?.[r] > 0)) && !post.myReaction;
        const open = !empty || unfolded.has(post.id);
        return <li key={`m${post.id}`} className={`card material-graphite feed-post${hasMenu ? ' has-menu' : ''}`}>
          {/* The profile opens as a sheet over Home: the player directory page is not everybody's to visit. A stranger's post has no match page to open. */}
          {post.userId !== null && !cards
            ? <button type="button" className="feed-open" onClick={() => setProfileId(post.userId)}>{content}</button>
            : member ? <Link className="feed-open" href={target(post)}>{content}</Link>
            : <div className="feed-open">{content}</div>}
          {cards && <CeremonyCards cards={cards} onOpen={setProfileId} />}
          {hasMenu && <button type="button" className="player-menu-button feed-menu" aria-label="Действия с постом" onClick={() => setMenu(post)}><Icon name="more" /></button>}
          <div className={`feed-reactions${unfolded.has(post.id) ? ' unfolding' : ''}`} role="group" aria-label="Реакции">
            {open ? FEED_REACTIONS.map(reaction => {
              const count = post.reactions?.[reaction] ?? 0;
              return <button key={reaction} type="button" className="feed-reaction" aria-pressed={post.myReaction === reaction}
                aria-label={`${FEED_REACTION_LABEL[reaction]}${count ? `, ${count}` : ''}`} onClick={() => react(post, reaction)}>
                <span className="feed-emoji" aria-hidden="true">{FEED_REACTION_EMOJI[reaction]}</span>{count > 0 && <span aria-hidden="true">{count}</span>}
              </button>;
            }) : <button type="button" className="feed-reaction feed-react-add" aria-expanded="false" onClick={event => {
              const row = event.currentTarget.parentElement;
              setUnfolded(ids => new Set(ids).add(post.id));
              // The three choices take the place of this button, so the keyboard moves onto the first of them.
              requestAnimationFrame(() => row?.querySelector<HTMLButtonElement>('.feed-reaction')?.focus({ preventScroll: true }));
            }}><Icon name="smile" />Реакция</button>}
            {!!me.posts && <CommentsLink href={postPath('match', post.id)} count={post.comments ?? 0} />}
            <GroupTag community={post.community} />
          </div>
        </li>;
      })}
    </ul>
    {!all && items.length > preview && <button type="button" className="btn-text feed-more" onClick={() => setAll(true)}>Показать ещё</button>}
    {profileId !== null && <PlayerProfileSheet key={profileId} userId={profileId} onClose={() => setProfileId(null)} />}
    {menu && <ActionSheet title="Пост в ленте" description={menu.text} onClose={() => setMenu(null)}>
      {canReport && <button type="button" className="sheet-action" onClick={() => { setReporting(menu); setMenu(null); }}>Пожаловаться<Icon name="alert" /></button>}
      {isAdmin(menu) && <ConfirmButton className="sheet-action danger-text feed-delete" label="Удалить пост" confirmLabel="Точно удалить? Пост исчезнет у всех" onConfirm={() => remove(menu)} />}
    </ActionSheet>}
    {reporting && <SocialMenu key={reporting.id} target="post" id={reporting.id} name="Пост в ленте" reportOnly onClose={() => setReporting(null)} />}
  </>;
}
