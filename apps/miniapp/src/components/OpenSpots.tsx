import { formatRating, OPEN_SPOTS_MAX, playingPositionLabel, type EventDetailDto, type MatchOpenDto } from '@altynka/core';
import { useState } from 'react';
import { useResource } from '../hooks/useResource';
import { api, ApiError } from '../lib/api';
import { haptic } from '../lib/tg';
import { PlayerProfileSheet } from '../screens/PlayerProfile';
import { ActionSheet } from './ActionSheet';
import { Avatar } from './Icon';
import { useToast } from './ui';

/** Лист «Ищем игроков»: сколько мест открыть посторонним. */
function SpotsSheet({ ev, current, onClose, onSaved }: { ev: EventDetailDto; current: number | null; onClose: () => void; onSaved: (next: MatchOpenDto) => void }) {
  const toast = useToast();
  const [spots, setSpots] = useState(current ?? 2);
  const [busy, setBusy] = useState(false);
  async function save(value: number | null) {
    setBusy(true);
    try {
      onSaved(await api.send<MatchOpenDto>('PUT', `/api/events/${ev.id}/open`, { spots: value }));
      haptic('success');
      onClose();
    } catch (e) {
      toast(e instanceof ApiError && e.code === 'closed' ? 'Запись на этот матч уже закрыта.' : 'Не получилось сохранить. Попробуй ещё раз.', { tone: 'error' });
    } finally { setBusy(false); }
  }
  return <ActionSheet title="Ищем игроков" description="Матч появится в «Найти игру» у игроков твоего города. Они попросятся, а ты решишь, кого взять. Имена твоих игроков посторонние не увидят." onClose={onClose} busy={busy}
    footer={<div className="sheet-buttons">
      <button type="button" className="btn primary wide" disabled={busy} onClick={() => void save(spots)}>{current === null ? 'Открыть набор' : 'Сохранить'}</button>
      {current !== null && <button type="button" className="btn wide danger-text" disabled={busy} onClick={() => void save(null)}>Закрыть набор</button>}
    </div>}>
    <div className="open-spots-stepper" role="group" aria-label="Сколько игроков нужно">
      <button type="button" className="btn" aria-label="Меньше" disabled={spots <= 1} onClick={() => setSpots(spots - 1)}>−</button>
      <output aria-live="polite"><b>{spots}</b><small className="muted">{spots === 1 ? 'игрок' : spots < 5 ? 'игрока' : 'игроков'}</small></output>
      <button type="button" className="btn" aria-label="Больше" disabled={spots >= OPEN_SPOTS_MAX} onClick={() => setSpots(spots + 1)}>+</button>
    </div>
  </ActionSheet>;
}

/**
 * Карточка организатора на странице матча: набор игроков со стороны и заявки на него.
 * Пока набор закрыт — одна строка с кнопкой; открыт — счётчик и заявки с «Принять» и «Отклонить».
 */
export function OpenSpotsCard({ ev }: { ev: EventDetailDto }) {
  const toast = useToast();
  const { data, replace } = useResource<MatchOpenDto>(`/api/events/${ev.id}/requests`, { alwaysRefresh: true });
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [profileId, setProfileId] = useState<number | null>(null);
  if (!data) return null;
  const pending = data.requests.filter(r => r.status === 'pending');
  const taken = data.requests.filter(r => r.status === 'approved');

  async function decide(requestId: number, approve: boolean) {
    setBusy(requestId);
    try {
      replace(await api.send<MatchOpenDto>('POST', `/api/events/${ev.id}/requests/${requestId}`, { approve }));
      haptic(approve ? 'success' : 'light');
    } catch (e) {
      toast(e instanceof ApiError && e.code === 'full' ? 'Свободных мест не осталось: добавь места или откажи.' : 'Не получилось. Попробуй ещё раз.', { tone: 'error' });
    } finally { setBusy(null); }
  }

  return <section className="card material-graphite open-spots" aria-labelledby={`open-spots-${ev.id}`}>
    <div className="open-spots-head">
      <span>
        <h2 id={`open-spots-${ev.id}`}>{data.openSpots === null ? 'Не хватает людей?' : 'Ищем игроков'}</h2>
        <small className="muted">{data.openSpots === null ? 'Открой набор, и матч увидят игроки твоего города.' : `Взяли ${data.taken} из ${data.openSpots}${pending.length ? ` · заявок: ${pending.length}` : ''}`}</small>
      </span>
      <button type="button" className={data.openSpots === null ? 'btn primary' : 'btn'} onClick={() => setSheet(true)}>{data.openSpots === null ? 'Открыть набор' : 'Изменить набор'}</button>
    </div>
    {(pending.length > 0 || taken.length > 0) && <ul className="open-spots-requests">
      {[...pending, ...taken].map(r => <li key={r.id}>
        <button type="button" className="btn-plain open-spots-person" onClick={() => setProfileId(r.user.userId)}>
          <Avatar name={r.user.name} photoUrl={r.user.photoUrl} />
          <span><b>{r.user.name}</b><small className="muted">{r.user.playingPosition ? playingPositionLabel[r.user.playingPosition] : 'Позиция не указана'}{r.user.rating ? ` · ${formatRating(r.user.rating.value)}` : ''}</small></span>
        </button>
        {r.status === 'pending'
          ? <span className="open-spots-actions">
            <button type="button" className="btn" disabled={busy !== null} onClick={() => void decide(r.id, false)}>Отклонить</button>
            <button type="button" className="btn primary" disabled={busy !== null} onClick={() => void decide(r.id, true)}>Принять</button>
          </span>
          : <small className="open-spots-taken">В составе</small>}
      </li>)}
    </ul>}
    {sheet && <SpotsSheet ev={ev} current={data.openSpots} onClose={() => setSheet(false)} onSaved={replace} />}
    {profileId !== null && <PlayerProfileSheet key={profileId} userId={profileId} onClose={() => setProfileId(null)} />}
  </section>;
}
