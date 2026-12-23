import { formatDayMonthRu, formatRating, plural, playingPositionLabel, type TeamPageDto } from '@altynka/core';
import { useState } from 'react';
import { Link } from 'wouter';
import { PlayerProfileSheet } from './PlayerProfile';
import { useResource } from '../hooks/useResource';
import { FeedPosts } from '../components/NewsFeed';
import { Avatar, Icon } from '../components/Icon';
import { FollowButton, SocialMenu } from '../components/Social';
import { EmptyState, ErrorNote, Screen, useReveal } from '../components/ui';
import { PlayersSkeleton } from '../components/skeletons';
import { Composer } from '../components/Composer';
import { useMe } from '../state/me';
import { TeamLeagueCard } from '../components/TeamMatches';

/** Страница открытой команды: игроки с открытым профилем, результаты и посты. Участник группы видит её всегда. */
export function Team({ id }: { id: number }) {
  const { data, error, loading, reload, replace } = useResource<TeamPageDto>(`/api/teams/${id}`);
  const [profileId, setProfileId] = useState<number | null>(null);
  const [menu, setMenu] = useState(false);
  const [followers, setFollowers] = useState<number | null>(null);
  const reveal = useReveal(loading && !data);
  const me = useMe();
  const [writing, setWriting] = useState(false);
  const canPost = !!me.posts && me.communities.some(c => c.id === id && c.role !== 'player');
  const title = data?.community.title ?? 'Команда';
  const action = data && !data.member
    ? <button type="button" className="player-menu-button" aria-label="Действия с командой" onClick={() => setMenu(true)}><Icon name="more" /></button>
    : undefined;
  return <Screen title={title} back="/discover" action={action} className="team-page">
    {loading && !data && <PlayersSkeleton />}
    {error && (error.status === 404
      ? <EmptyState title="Команда закрыта или не найдена" text="Посмотреть можно только открытые команды." />
      : <ErrorNote text="Не получилось загрузить команду" retry={reload} />)}
    {data && <>
      <section className={`card material-blue team-hero ${reveal}`} aria-label="О команде">
        <span className="team-hero-mark" aria-hidden="true"><Icon name="shield" /></span>
        <span className="team-hero-copy"><b>{data.community.title}</b><small>{data.member ? 'Твоя команда' : 'Открытая команда'}</small></span>
        <dl className="team-hero-counts">
          <div><dt>{plural(data.players.length + data.hiddenPlayers, 'игрок', 'игрока', 'игроков')}</dt><dd>{data.players.length + data.hiddenPlayers}</dd></div>
          <div><dt>{plural(data.matches, 'матч', 'матча', 'матчей')}</dt><dd>{data.matches}</dd></div>
          <div><dt>{plural(followers ?? data.followers, 'подписчик', 'подписчика', 'подписчиков')}</dt><dd>{followers ?? data.followers}</dd></div>
        </dl>
        {!data.member && <FollowButton kind="community" id={data.community.id} following={data.following} className="btn primary wide"
          onChange={next => setFollowers(n => Math.max(0, (n ?? data.followers) + (next ? 1 : -1)))} />}
      </section>

      {me.social && <TeamLeagueCard id={id} title={data.community.title} canChallenge={!data.member && (me.find?.teams.length ?? 0) > 0} />}

      <h2 className="section">Игроки</h2>
      {data.players.length ? <ul className="card list player-directory">{data.players.map(person => <li key={person.userId}>
        <button type="button" className="btn-plain player-directory-row" onClick={() => setProfileId(person.userId)}>
          <Avatar name={person.name} photoUrl={person.photoUrl} /><span className="player-directory-name"><b>{person.name}</b><small className="muted">{person.playingPosition ? playingPositionLabel[person.playingPosition] : 'Позиция не указана'}</small></span>
          {person.rating && <span className="rating-small">{formatRating(person.rating.value)}</span>}<Icon name="back" className="chevron-right" />
        </button>
      </li>)}</ul> : <p className="muted">Профили игроков закрыты.</p>}
      {data.hiddenPlayers > 0 && data.players.length > 0 && <p className="muted team-hidden-players">Ещё {data.hiddenPlayers} {plural(data.hiddenPlayers, 'игрок', 'игрока', 'игроков')} с закрытым профилем</p>}

      {data.results.length > 0 && <>
        <h2 className="section">Последние матчи</h2>
        <ul className="card list team-results">{data.results.map(result => {
          const body = <><span className="team-result-date"><b>{formatDayMonthRu(result.date)}</b><small className="muted">{result.teamCount} {plural(result.teamCount, 'команда', 'команды', 'команд')} · {result.games} {plural(result.games, 'игра', 'игры', 'игр')}</small></span></>;
          return <li key={result.eventId}>{data.member
            ? <Link className="btn-plain team-result-row" href={`/event/${result.eventId}?tab=games`}>{body}<Icon name="back" className="chevron-right" /></Link>
            : <div className="team-result-row">{body}</div>}</li>;
        })}</ul>
      </>}

      {(data.posts.length > 0 || (data.userPosts?.length ?? 0) > 0 || canPost) && <>
        <div className="section-heading"><h2 className="section">Новости команды</h2>
          {canPost && <button type="button" className="btn-text feed-write" onClick={() => setWriting(true)}><Icon name="plus" />Пост от команды</button>}</div>
        {data.posts.length + (data.userPosts?.length ?? 0) > 0
          ? <FeedPosts posts={data.posts} userPosts={data.userPosts} preview={10} reload={reload}
            replace={update => replace(page => { const next = update({ posts: page.posts, userPosts: page.userPosts }); return { ...page, posts: next.posts, userPosts: next.userPosts }; })} />
          : <p className="muted">Расскажи о сборе, поле или результате: пост увидят участники{data.community && me.social?.teams.find(t => t.id === id)?.public ? ' и, если выберешь «Все», подписчики команды' : ''}.</p>}
      </>}
    </>}
    {profileId !== null && <PlayerProfileSheet key={profileId} userId={profileId} onClose={() => setProfileId(null)} />}
    {writing && <Composer communityId={id} onClose={() => setWriting(false)}
      onPosted={post => replace(page => ({ ...page, userPosts: [post, ...(page.userPosts ?? []).filter(p => p.id !== post.id)] }))} />}
    {menu && data && <SocialMenu target="community" id={data.community.id} name={data.community.title} onClose={() => setMenu(false)} />}
  </Screen>;
}
