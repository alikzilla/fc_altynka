import { DISCOVER_MIN_QUERY, formatRating, playingPositionLabel, plural, type DiscoverDto, type PlayersDto } from '@altynka/core';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { useResource } from '../hooks/useResource';
import { Avatar, Icon } from '../components/Icon';
import { FollowButton, VisibilitySheet } from '../components/Social';
import { PlayersSkeleton } from '../components/skeletons';
import { EmptyState, ErrorNote, Screen, useReveal } from '../components/ui';
import { useMe } from '../state/me';
import { PlayerProfileSheet } from './PlayerProfile';

type Filter = 'all' | 'players' | 'teams';
const FILTERS: [Filter, string][] = [['all', 'Все'], ['players', 'Игроки'], ['teams', 'Команды']];
type Team = DiscoverDto['teams'][number];
type Person = DiscoverDto['players'][number];

/** Запрос уходит, когда человек перестал печатать. */
function useSettled(value: string, delay = 300): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => { const timer = setTimeout(() => setSettled(value), delay); return () => clearTimeout(timer); }, [value, delay]);
  return settled;
}

export function TeamRow({ team }: { team: Team }) {
  return <li className="discover-row">
    <Link className="btn-plain player-directory-row" href={`/team/${team.id}`}>
      <span className="discover-team-mark" aria-hidden="true"><Icon name="shield" /></span>
      <span className="player-directory-name"><b>{team.title}</b><small className="muted">Команда · {team.players} {plural(team.players, 'игрок', 'игрока', 'игроков')}</small></span>
    </Link>
    <FollowButton kind="community" id={team.id} following={team.following} className="btn primary discover-follow" />
  </li>;
}

function PersonRow({ person, onOpen, follow = true }: { person: Person; onOpen: (id: number) => void; follow?: boolean }) {
  return <li className="discover-row">
    <button type="button" className="btn-plain player-directory-row" onClick={() => onOpen(person.userId)}>
      <Avatar name={person.name} photoUrl={person.photoUrl} />
      <span className="player-directory-name"><b>{person.name}</b><small className="muted">{person.playingPosition ? playingPositionLabel[person.playingPosition] : 'Позиция не указана'}{person.rating ? ` · ${formatRating(person.rating.value)}` : ''}</small></span>
    </button>
    {follow && <FollowButton kind="user" id={person.userId} following={person.following} className="btn primary discover-follow" />}
  </li>;
}

function Section({ title, children, more }: { title: string; children: React.ReactNode; more?: React.ReactNode }) {
  const id = `discover-${title.replace(/\s+/g, '-')}`;
  return <section className="discover-section" aria-labelledby={id}>
    <h2 className="section" id={id}>{title}</h2>
    <ul className="card list player-directory discover-list">{children}</ul>
    {more}
  </section>;
}

/**
 * Единое место, где ищут людей и команды: свои группы и открытые профили и команды всех остальных.
 * До ввода — мои подписки и подсказки; запрос живёт в адресе, поэтому «Назад» со страницы команды возвращает к результатам.
 */
export function Discover() {
  const me = useMe();
  const [, navigate] = useLocation();
  const params = new URLSearchParams(useSearch());
  const [query, setQuery] = useState(params.get('q') ?? '');
  const filter = (FILTERS.find(([f]) => f === params.get('show'))?.[0] ?? 'all') as Filter;
  const [profileId, setProfileId] = useState<number | null>(null);
  const [visibility, setVisibility] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const settled = useSettled(query.trim());
  const searching = [...settled].length >= DISCOVER_MIN_QUERY;

  // The address keeps the query and the filter without adding history entries for each letter.
  useEffect(() => {
    const next = new URLSearchParams();
    if (settled) next.set('q', settled);
    if (filter !== 'all') next.set('show', filter);
    const search = next.toString();
    navigate(`/discover${search ? `?${search}` : ''}`, { replace: true });
  }, [settled, filter, navigate]);
  // Opened from a search button, the field is ready to type into.
  useEffect(() => { if (!params.get('q')) input.current?.focus({ preventScroll: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const found = useResource<DiscoverDto>(searching ? `/api/discover?q=${encodeURIComponent(settled)}` : null);
  const suggested = useResource<DiscoverDto>(searching ? null : '/api/discover/suggestions');
  const mine = useResource<DiscoverDto>(searching ? null : '/api/follows', { alwaysRefresh: true });
  const groups = useResource<PlayersDto>(searching ? '/api/players' : null);
  const loading = searching ? found.loading && !found.data : suggested.loading && !suggested.data;
  const reveal = useReveal(loading);

  const needle = settled.toLocaleLowerCase('ru');
  const peers = new Map<number, Person>();
  for (const group of groups.data?.groups ?? []) for (const p of group.players)
    if (p.userId !== me.userId && p.displayName.toLocaleLowerCase('ru').includes(needle))
      peers.set(p.userId, { userId: p.userId, name: p.displayName, photoUrl: p.photoUrl ?? null, playingPosition: p.playingPosition, dominantFoot: p.dominantFoot, rating: p.rating, following: false });
  const myTeams = searching ? me.communities.filter(c => c.title.toLocaleLowerCase('ru').includes(needle)) : [];
  const showPlayers = filter !== 'teams', showTeams = filter !== 'players';

  const setFilter = (next: Filter) => {
    const search = new URLSearchParams();
    if (settled) search.set('q', settled);
    if (next !== 'all') search.set('show', next);
    navigate(`/discover${search.size ? `?${search}` : ''}`, { replace: true });
  };

  let body: React.ReactNode;
  if (searching) {
    const others = found.data;
    const players = (others?.players ?? []).filter(p => !peers.has(p.userId));
    const teams = (others?.teams ?? []).filter(t => !myTeams.some(c => c.id === t.id));
    const empty = others && (!showPlayers || (!players.length && !peers.size)) && (!showTeams || (!teams.length && !myTeams.length));
    body = <>
      {found.error && <ErrorNote text="Не получилось найти" retry={found.reload} />}
      {empty && <EmptyState title="Никого не нашли" text="Проверь написание. Ищутся твои группы и открытые профили и команды: закрытых в поиске нет." />}
      {showTeams && myTeams.length > 0 && <Section title="Мои команды">{myTeams.map(c => <li key={c.id} className="discover-row">
        <Link className="btn-plain player-directory-row" href={`/team/${c.id}`}>
          <span className="discover-team-mark" aria-hidden="true"><Icon name="shield" /></span>
          <span className="player-directory-name"><b>{c.title}</b><small className="muted">Твоя команда</small></span><Icon name="back" className="chevron-right" />
        </Link></li>)}</Section>}
      {showPlayers && peers.size > 0 && <Section title="Из моих групп">{[...peers.values()].map(p => <PersonRow key={p.userId} person={p} onOpen={setProfileId} follow={false} />)}</Section>}
      {showTeams && teams.length > 0 && <Section title="Открытые команды">{teams.map(t => <TeamRow key={t.id} team={t} />)}</Section>}
      {showPlayers && players.length > 0 && <Section title="Открытые профили">{players.map(p => <PersonRow key={p.userId} person={p} onOpen={setProfileId} />)}</Section>}
    </>;
  } else {
    const following = mine.data, tips = suggested.data;
    const followingPlayers = showPlayers ? following?.players ?? [] : [], followingTeams = showTeams ? following?.teams ?? [] : [];
    const tipPlayers = showPlayers ? tips?.players ?? [] : [], tipTeams = showTeams ? tips?.teams ?? [] : [];
    const nothing = tips && following && !followingPlayers.length && !followingTeams.length && !tipPlayers.length && !tipTeams.length;
    body = <>
      {suggested.error && <ErrorNote text="Не получилось загрузить подсказки" retry={suggested.reload} />}
      {(followingTeams.length > 0 || followingPlayers.length > 0) && <Section title="Мои подписки">
        {followingTeams.map(t => <TeamRow key={`t${t.id}`} team={t} />)}
        {followingPlayers.map(p => <PersonRow key={`p${p.userId}`} person={p} onOpen={setProfileId} />)}
      </Section>}
      {tipTeams.length > 0 && <Section title="Открытые команды">{tipTeams.map(t => <TeamRow key={t.id} team={t} />)}</Section>}
      {tipPlayers.length > 0 && <Section title="Игроки других команд">{tipPlayers.map(p => <PersonRow key={p.userId} person={p} onOpen={setProfileId} />)}</Section>}
      {nothing && <EmptyState title="Пока здесь пусто" text={me.social?.teams.some(t => !t.public) ? 'Других открытых команд пока нет. Открой свою в профиле, раздел «Соцсеть», и её смогут найти.' : 'Других открытых команд и профилей пока нет. Найди своих по имени в поле выше.'} />}
    </>;
  }

  return <Screen title="Поиск" back="/" className="discover-screen">
    <form className="form discover-search" role="search" onSubmit={e => { e.preventDefault(); input.current?.blur(); }}>
      <label><span className="sr-only">Игрок или команда</span>
        <span className="discover-field"><Icon name="search" />
          <input ref={input} type="search" enterKeyHint="search" placeholder="Игрок или команда" value={query} onChange={e => setQuery(e.target.value)} />
        </span>
      </label>
    </form>
    <div className="tabs discover-filters" role="group" aria-label="Что искать">
      {FILTERS.map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} className={filter === value ? 'on' : ''} onClick={() => setFilter(value)}>{label}</button>)}
    </div>
    {[...query.trim()].length === 1 && <p className="muted discover-hint">Введи ещё хотя бы одну букву.</p>}
    {me.social?.profileVisibility === 'groups' && !searching && <div className="card material-graphite discover-own">
      <span><b>Тебя пока не найдут</b><small className="muted">Профиль виден только твоим группам.</small></span>
      <button type="button" className="btn" onClick={() => setVisibility(true)}>Открыть</button>
    </div>}
    {loading ? <PlayersSkeleton /> : <div className={reveal}>{body}</div>}
    {profileId !== null && <PlayerProfileSheet key={profileId} userId={profileId} onClose={() => { setProfileId(null); mine.reload(); }} />}
    {visibility && <VisibilitySheet onClose={() => setVisibility(false)} />}
  </Screen>;
}
