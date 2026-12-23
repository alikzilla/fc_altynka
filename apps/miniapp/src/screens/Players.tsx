import { formatRating, playingPositionLabel, type MemberDto, type PlayersDto, type PlayerSummaryDto } from '@altynka/core';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { api, ApiError } from '../lib/api';
import { haptic } from '../lib/tg';
import { showGroups, useMe } from '../state/me';
import { EmptyState, ErrorNote, Screen, useReveal, useToast } from '../components/ui';
import { PlayersSkeleton } from '../components/skeletons';
import { useResource } from '../hooks/useResource';
import { GroupTag } from '../components/GroupTag';
import { Avatar, Icon } from '../components/Icon';
import { PlayerProfileSheet } from './PlayerProfile';

function MemberEditor({ member, communityId, onSaved }: { member: MemberDto; communityId: number; onSaved: () => void }) {
  const [name, setName] = useState(member.displayName);
  const [busy, setBusy] = useState(false);
  // Role and injury switch at the tap and wait here for the refreshed member; a name waits for the server (it may be taken).
  const [shown, setShown] = useState<{ role?: 'organizer' | 'player'; injured?: boolean }>({});
  useEffect(() => setShown({}), [member]);
  const role = shown.role ?? member.role, injured = shown.injured ?? member.injured;
  const toast = useToast();
  async function patch(body: { displayName?: string; role?: 'organizer' | 'player'; injured?: boolean }) {
    if (busy) return;
    const instant = body.displayName === undefined;
    if (instant) { setShown(current => ({ ...current, ...body })); haptic('light'); }
    setBusy(true);
    try { await api.send('PATCH', `/api/members/${member.userId}?communityId=${communityId}`, body); onSaved(); }
    catch (err) {
      if (instant) setShown({});
      toast(err instanceof ApiError && err.code === 'name_taken' ? 'Это имя уже занято' : 'Не получилось сохранить. Попробуй ещё раз.', { tone: 'error' });
    }
    finally { setBusy(false); }
  }
  return <div className="editor form" aria-busy={busy}>
    {role !== 'admin' && <button className="btn wide" disabled={busy} onClick={() => patch({ role: role === 'organizer' ? 'player' : 'organizer' })}>{role === 'organizer' ? 'Сделать игроком' : 'Сделать организатором'}</button>}
    <button className="btn wide" disabled={busy} aria-pressed={injured} onClick={() => patch({ injured: !injured })}>{injured ? 'Снять травму' : 'Отметить травму'}</button>
    <label>Имя в списках<input maxLength={24} value={name} disabled={busy} onChange={e => setName(e.target.value)} /></label>
    <button className="btn wide" disabled={busy || !name.trim() || name.trim() === member.displayName} onClick={() => patch({ displayName: name.trim() })}>Имя</button>
  </div>;
}

function PlayerRow({ person, member, communityId, managing, toggle, onSaved }: { person: PlayerSummaryDto; member: MemberDto | undefined; communityId: number; managing: boolean; toggle: () => void; onSaved: () => void }) {
  const [, navigate] = useLocation();
  return <li>
    <button type="button" className="btn-plain player-directory-row" onClick={() => navigate(`/players/${person.userId}`)}>
      <Avatar name={person.displayName} photoUrl={person.photoUrl} injured={person.injured} crowned={person.reigningMvp} /><span className="player-directory-name"><b>{person.displayName}</b><small className="muted">{person.playingPosition ? playingPositionLabel[person.playingPosition] : 'Позиция не указана'}</small></span>
      <span className="rating-small">{formatRating(person.rating.value)}</span><Icon name="back" className="chevron-right" />
    </button>
    {member && <><button className="btn-text player-management-toggle" aria-expanded={managing} aria-label={`Управление: ${person.displayName}`} onClick={toggle}>Управление</button>
      {managing && <MemberEditor member={member} communityId={communityId} onSaved={onSaved} />}</>}
  </li>;
}

/** Role management is fetched only for a group the viewer administers. */
function GroupSection({ group, titled, search, onChanged, className }: { group: PlayersDto['groups'][number]; titled: boolean; search: string; onChanged: () => void; className: string }) {
  const admin = group.role === 'admin';
  const management = useResource<MemberDto[]>(admin ? `/api/members?communityId=${group.community.id}` : null);
  const [managing, setManaging] = useState<number | null>(null);
  const needle = search.trim().toLocaleLowerCase('ru');
  const players = group.players.filter(p => p.displayName.toLocaleLowerCase('ru').includes(needle));
  if (!players.length) return null;
  const headingId = `players-group-${group.community.id}`;
  return <section className={`players-group ${className}`} aria-labelledby={titled ? headingId : undefined}>
    {titled && <header className="players-group-header"><h2 id={headingId}><GroupTag community={group.community} /></h2><span className="muted">{group.players.length}</span></header>}
    <ul className="card list player-directory">{players.map(person => <PlayerRow key={person.userId} person={person} member={management.data?.find(m => m.userId === person.userId)} communityId={group.community.id} managing={managing === person.userId} toggle={() => setManaging(managing === person.userId ? null : person.userId)} onSaved={() => { onChanged(); management.reload(); }} />)}</ul>
  </section>;
}

export function Players({ selectedUserId }: { selectedUserId?: number } = {}) {
  const me = useMe();
  const [, navigate] = useLocation();
  const { data, error, loading, reload } = useResource<PlayersDto>('/api/players');
  const [search, setSearch] = useState('');
  const reveal = useReveal(loading && !data);
  const needle = search.trim().toLocaleLowerCase('ru');
  const empty = data && !data.groups.some(g => g.players.some(p => p.displayName.toLocaleLowerCase('ru').includes(needle)));
  return <Screen title="Игроки" back="/profile">
    <label className="form player-search"><span className="sr-only">Поиск игрока</span><input type="search" placeholder="Найти по имени" value={search} onChange={e => setSearch(e.target.value)} /></label>
    {/* Соцсеть: поиск за пределами своих групп живёт на отдельном экране, сюда — короткий вход с тем же запросом. */}
    {me.social && <Link className="card material-graphite task-preview discover-entry" href={`/discover${search.trim() ? `?q=${encodeURIComponent(search.trim())}` : ''}`}>
      <span className="task-icon"><Icon name="search" /></span>
      <span className="task-copy"><b>{search.trim() ? `Искать «${search.trim()}» везде` : 'Найти другие команды и игроков'}</b><small>Открытые профили и команды вне твоих групп</small></span>
      <Icon name="back" className="chevron-right" />
    </Link>}
    {loading && !data && <PlayersSkeleton />}{error && <ErrorNote text="Не получилось загрузить игроков" retry={reload} />}
    {empty && <EmptyState title={search ? 'Игрок не найден' : 'В команде пока никого'} text={search ? 'Попробуй другое имя.' : 'Игроки появятся после открытия приложения из группы.'} />}
    {data?.groups.map(group => <GroupSection key={group.community.id} group={group} titled={showGroups(me)} search={search} onChanged={reload} className={reveal} />)}
    <p className="muted">Рейтинг помогает собирать равные команды. Сначала он основан на анкете навыков, которая весит как три матча. Дальше учитываются оценки за последние 10 матчей, где набралось минимум три голоса.</p>
    {selectedUserId !== undefined && <PlayerProfileSheet key={selectedUserId} userId={selectedUserId} onClose={() => navigate('/players', { replace: true })} />}
  </Screen>;
}
