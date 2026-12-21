import { matchStartsAt, type EventDetailDto } from '@altynka/core';
import { useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { api } from '../lib/api';
import { openTelegramLink } from '../lib/tg';
import { useReloadMe } from '../state/me';
import { useToast } from './ui';

/** Матч гостя уже начался: после этого он может попроситься в группу. */
const started = (ev: Pick<EventDetailDto, 'date' | 'startTime' | 'status'>, now = Date.now()) => {
  const kickoff = matchStartsAt(ev);
  return ev.status === 'billing' || ev.status === 'closed' || kickoff !== null && kickoff <= now;
};

/** Карточка гостя матча над вкладками: «Хочу в группу» и ответ организатора. */
export function GuestJoinCard({ ev, reload }: { ev: EventDetailDto; reload: () => void }) {
  const toast = useToast();
  const reloadMe = useReloadMe();
  const [, navigate] = useLocation();
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const guest = ev.guest;
  if (!guest || !started(ev)) return null;
  const title = ev.community.title;

  async function ask() {
    if (locked.current) return;
    locked.current = true; setBusy(true);
    try {
      const r = await api.send<{ link: string }>('POST', `/api/events/${ev.id}/join-request`);
      openTelegramLink(r.link);
    } catch {
      toast('Не получилось отправить заявку. Попробуй ещё раз.', { tone: 'error' });
    } finally { locked.current = false; setBusy(false); reload(); }
  }

  const note = (heading: string, text: string, action?: React.ReactNode, material = '') =>
    <section className={`card match-rating-entry guest-join ${material}`}><h2>{heading}</h2><p className="muted">{text}</p>{action}</section>;
  if (guest.joinRequest === 'approved') return note('Тебя приняли', `Теперь ты в ${title}. Твоя статистика уже с тобой.`,
    <button type="button" className="btn primary wide" onClick={() => { reloadMe(); navigate('/matches'); }}>Открыть команду</button>, 'material-blue');
  if (guest.joinRequest === 'pending') return note('Заявка отправлена', `Организатор ${title} посмотрит её. Бот напишет, когда решат.`);
  if (guest.joinRequest === 'declined') return note('Заявку отклонили', 'Можно попроситься снова после следующей игры.');
  if (!guest.canInvite) return note('Группа пока не принимает заявки', 'Организатор скоро это исправит.');
  return note('Понравилось?', `Попросись в ${title}. Решит организатор.`,
    <button type="button" className="btn primary wide" disabled={busy} onClick={() => void ask()}>Хочу в группу</button>);
}
