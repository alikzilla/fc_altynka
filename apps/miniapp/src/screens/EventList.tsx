import { teamAppearance, type EventDetailDto, type SignupDto } from '@altynka/core';
import { useRef, useState } from 'react';
import { Avatar, Icon } from '../components/Icon';
import { ActionSheet } from '../components/ActionSheet';
import { api } from '../lib/api';
import { isOpen } from '../lib/labels';
import { patchResource } from '../lib/resource';
import { withoutSignup } from '../lib/roster';
import { canManageEvent, useMe } from '../state/me';
import { PlayerProfileSheet } from './PlayerProfile';
import { InviteSheet, minutesLeft, resendInvite } from './InviteFriend';
import { AddChoiceSheet, AddMembersSheet } from './AddMembers';
import { AddGuestSheet } from './AddGuest';
import { ConfirmButton, useToast } from '../components/ui';

export function EventList({ ev, reload }: { ev: EventDetailDto; reload: () => void }) {
  const me = useMe();
  const toast = useToast();
  const open = isOpen(ev.status);
  // Гость матча видит только этот матч: без профилей игроков и без «Добавить».
  const guest = !!ev.guest;
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [profileId, setProfileId] = useState<number | null>(null);
  const [selected, setSelected] = useState<SignupDto | null>(null);
  const [adding, setAdding] = useState<'choice' | 'members' | 'friend' | 'guest' | null>(null);
  // Once teams are published every row ends with its team's colour: a dot only, the name is for screen readers.
  const teamOf = new Map(ev.teams?.publishedAt ? ev.teams.teams.flatMap((ids, team) => ids.map(id => [id, team] as const)) : []);
  const teamMark = (signupId: number) => {
    const index = teamOf.get(signupId);
    if (index === undefined) return null;
    const team = teamAppearance(index, ev.teams?.colors);
    return <span className={`row-team team-${team.key}`}><span className="team-dot" aria-hidden="true" /><span className="sr-only">{team.name}</span></span>;
  };
  const canRemove = (s: SignupDto) => open && (canManageEvent(ev) || s.userId === null && s.invitedByUserId === me.userId || s.userId !== null && s.userId !== me.userId && s.addedByUserId === me.userId);
  async function remove(s: SignupDto) {
    if (locked.current || !canRemove(s)) return;
    locked.current = true; setBusy(true);
    // The row leaves at once and the first reservist moves up; a refused request puts the list back.
    const undo = await patchResource<EventDetailDto>(`/api/events/${ev.id}`, current => withoutSignup(current, x => x.id === s.id, me.userId));
    if (undo) setSelected(null);
    try { await api.send('DELETE', `/api/signups/${s.id}`); toast(`${s.name} убран из списка`); setSelected(null); }
    catch { undo?.(); toast(`Не получилось убрать игрока ${s.name}. Попробуй ещё раз.`, { tone: 'error' }); }
    finally { locked.current = false; setBusy(false); reload(); }
  }
  const guestNote = (s: SignupDto) => s.invite && s.guestOfName ? `друг: ${s.guestOfName} · ждём ответа, ${minutesLeft(s.invite.expiresAt)} мин`
    : s.guestOfName ? `(друг: ${s.guestOfName})` : s.invitedByName ? `гость: ${s.invitedByName}` : null;
  async function resend(s: SignupDto) {
    setSelected(null);
    try { await resendInvite(s.id); }
    catch { toast('Не получилось отправить ссылку. Попробуй ещё раз.', { tone: 'error' }); reload(); }
  }
  const row = (s: SignupDto, i: number) => <li key={s.id} className={`person ${s.userId === me.userId ? 'me' : ''} ${s.invite ? 'pending-invite' : ''}`}>
    <span className="num">{i + 1}</span><Avatar name={s.name} photoUrl={s.photoUrl} injured={s.injured} crowned={s.reigningMvp} />
    <span className="name">{canRemove(s)
      // Whoever may remove this row taps the row itself: one sheet holds the profile and the removal, no «⋯» on every line.
      ? <button className="btn-plain player-row-button" aria-label={`Действия: ${s.name}`} aria-haspopup="dialog" onClick={() => setSelected(s)} disabled={busy}>{s.name}</button>
      : s.userId !== null && !guest ? <button className="btn-plain player-profile-link" onClick={() => setProfileId(s.userId)}>{s.name}</button> : s.name}{s.userId === me.userId && <span className="you">ты</span>}{guestNote(s) && <small className="match-guest muted">{guestNote(s)}</small>}{s.addedByName && <small className="match-guest muted">записал: {s.addedByName}</small>}</span>
    {teamMark(s.id)}
  </li>;
  return <>
    <section>
      <div className="section-heading match-list-heading"><h2>Основа <span className="match-count">{ev.main.length}/{ev.limit}</span></h2>{open && !guest && <button type="button" aria-haspopup="dialog" onClick={() => setAdding('choice')}><Icon name="plus" />Добавить</button>}</div>
      <ul className="card list material-graphite">{ev.main.length ? ev.main.map(row) : <li className="match-empty-row muted">Пока никого</li>}</ul>
    </section>
    {ev.reserve.length > 0 && <section><div className="section-heading"><h2>Резерв <span className="match-count">{ev.reserve.length}</span></h2></div><ul className="card list material-graphite">{ev.reserve.map(row)}</ul>{/* The queue rule matters to whoever waits in it; everyone else already reads the order from the numbers. */}{ev.my === 'reserve' && <p className="muted list-note">Освободится место в основе — его займёт первый в резерве.</p>}</section>}
    {adding === 'choice' && open && <AddChoiceSheet onMembers={() => setAdding('members')} onFriend={() => setAdding('friend')} onGuest={() => setAdding('guest')} onClose={() => setAdding(null)} />}
    {adding === 'members' && open && <AddMembersSheet eventId={ev.id} onClose={() => setAdding(null)} onAdded={reload} />}
    {adding === 'friend' && open && <InviteSheet eventId={ev.id} onClose={() => setAdding(null)} onInvited={reload} />}
    {adding === 'guest' && open && <AddGuestSheet eventId={ev.id} onClose={() => setAdding(null)} onAdded={reload} />}
    {profileId !== null && <PlayerProfileSheet userId={profileId} onClose={() => setProfileId(null)} />}
    {selected && canRemove(selected) && selected.invite && <ActionSheet title={selected.name} onClose={() => setSelected(null)} busy={busy}>
      <p className="muted">Ждём, пока друг откроет ссылку. Осталось {minutesLeft(selected.invite.expiresAt)} мин.</p>
      <button type="button" className="sheet-action" disabled={busy} onClick={() => void resend(selected)}>Отправить ссылку ещё раз<Icon name="share" /></button>
      <ConfirmButton className="sheet-action danger-text" label="Убрать" confirmLabel="Точно убрать?" disabled={busy} onConfirm={() => remove(selected)} />
    </ActionSheet>}
    {selected && canRemove(selected) && !selected.invite && <ActionSheet title={selected.name} onClose={() => setSelected(null)} busy={busy}>{selected.userId !== null && <button className="sheet-action" disabled={busy} onClick={() => { const id = selected.userId; setSelected(null); setProfileId(id); }}>Профиль игрока</button>}<ConfirmButton className="sheet-action danger-text" label="Убрать из списка" confirmLabel="Точно убрать?" disabled={busy} onConfirm={() => remove(selected)} /></ActionSheet>}
  </>;
}
