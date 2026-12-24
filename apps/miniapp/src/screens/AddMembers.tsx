import { useId, useRef, useState } from 'react';
import { plural, type AddMembersDto, type EventMemberDto } from '@altynka/core';
import { ActionSheet } from '../components/ActionSheet';
import { Avatar, Icon } from '../components/Icon';
import { useToast } from '../components/ui';
import { useResource } from '../hooks/useResource';
import { api, ApiError } from '../lib/api';

/** «Добавить» над списком: участника группы под его профилем, друга по ссылке или гостя без Telegram по имени. */
export function AddChoiceSheet({ onMembers, onFriend, onGuest, onClose }: { onMembers: () => void; onFriend: () => void; onGuest: () => void; onClose: () => void }) {
  return <ActionSheet title="Кого добавить" onClose={onClose}>
    <button type="button" className="sheet-action" onClick={onMembers}>Участника группы<Icon name="arrow" /></button>
    <button type="button" className="sheet-action" onClick={onFriend}>Друга по ссылке<Icon name="arrow" /></button>
    <button type="button" className="sheet-action" onClick={onGuest}>Гостя по имени<Icon name="arrow" /></button>
  </ActionSheet>;
}

const people = (n: number) => `${n} ${plural(n, 'участника', 'участников', 'участников')}`;
const nameKey = (s: string) => s.trim().toLocaleLowerCase('ru');

/** Множественный выбор участников группы: строки-кнопки с круглой отметкой, кнопка появляется после первой отметки. */
export function AddMembersSheet({ eventId, onClose, onAdded }: { eventId: number; onClose: () => void; onAdded: () => void }) {
  const toast = useToast();
  const searchId = useId();
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<number[]>([]);
  const { data: members } = useResource<EventMemberDto[]>(`/api/events/${eventId}/members`, { alwaysRefresh: true });
  const nameOf = (userId: number) => members?.find(m => m.userId === userId)?.displayName ?? 'Участник';
  const shown = (members ?? []).filter(m => nameKey(m.displayName).includes(nameKey(query)));
  const toggle = (userId: number) => setPicked(p => p.includes(userId) ? p.filter(x => x !== userId) : [...p, userId]);

  async function add() {
    if (locked.current || !picked.length) return;
    locked.current = true; setBusy(true);
    try {
      const r = await api.send<AddMembersDto>('POST', `/api/events/${eventId}/members`, { userIds: picked });
      const [one] = r.added;
      if (r.added.length > 1) {
        const reserve = r.added.filter(a => a.kind === 'reserve').length;
        toast(`Записали ${people(r.added.length)}${reserve ? `, ${reserve} в резерве` : ''}`);
      } else if (one) toast(one.kind === 'main' ? `${nameOf(one.userId)} в основе, №${one.position}` : `Мест нет, ${nameOf(one.userId)} в резерве №${one.position}`);
      else toast(r.skipped.length === 1 ? `${nameOf(r.skipped[0].userId)} уже записан` : 'Все уже записаны');
      onAdded();
      locked.current = false; setBusy(false);
      onClose();
    } catch (err) {
      toast(err instanceof ApiError && err.status === 409 ? 'Запись уже закрыта' : 'Не получилось записать. Попробуй ещё раз.', { tone: 'error' });
      locked.current = false; setBusy(false);
    }
  }

  return <ActionSheet title="Записать участников" onClose={onClose} busy={busy} className="add-members-sheet"
    footer={picked.length ? <button type="button" className="btn primary wide" disabled={busy} onClick={add}>{busy ? 'Записываем…' : `Добавить ${people(picked.length)}`}</button> : undefined}>
    <div className="form add-members">
      <label htmlFor={searchId}>Поиск</label>
      <input id={searchId} type="search" placeholder="Имя" autoComplete="off" enterKeyHint="search" value={query} onChange={e => setQuery(e.target.value)} />
      {members && !members.length && <p className="muted">Все участники группы уже записаны</p>}
      <ul className="pick-list">{shown.map(m => {
        const on = picked.includes(m.userId);
        return <li key={m.userId}><button type="button" className="pick-row" aria-pressed={on} disabled={busy} onClick={() => toggle(m.userId)}>
          <Avatar name={m.displayName} photoUrl={m.photoUrl} /><span className="pick-name">{m.displayName}</span>
          <span className={`pick-dot${on ? ' on' : ''}`} aria-hidden="true">{on && <Icon name="check" />}</span>
        </button></li>;
      })}</ul>
    </div>
  </ActionSheet>;
}
