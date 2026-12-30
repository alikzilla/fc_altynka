import { escapeHtml, formatDateRu } from '@altynka/core';
import { mention } from '../telegram/links';
import { timeRange, type EventView, type PersonView } from './eventMessage';
import type { ScheduleSnapshot } from '../sync/port';
import type { PassThroughNotice } from '../sync/plan';

export type OutNotice =
  | { kind: 'moves'; promoted: PersonView[]; demoted: PersonView[]; scheduled: boolean; previous?: ScheduleSnapshot }
  | { kind: 'cancelled' }
  | { kind: 'announced' }
  | { kind: 'reminder'; debtors: PersonView[]; amountByTgId: Record<number, number> }
  | { kind: 'added'; people: PersonView[]; byName: string }
  | PassThroughNotice;

/** Отметка человека; для гостя отмечается пригласивший. */
export function personMention(p: PersonView): string {
  if (p.guestOf) return `${escapeHtml(p.name)} · приглашён: ${mention(p.guestOf.tgId, p.guestOf.name)}`;
  return p.tgId !== null ? mention(p.tgId, p.name) : escapeHtml(p.name);
}

/** «Игра назначена» или что именно изменилось; null — день, время и поле те же. */
export function scheduleChange(v: EventView, previous?: ScheduleSnapshot): string | null {
  const date = formatDateRu(v.date);
  const when = v.startTime && v.durationHours ? timeRange(v.startTime, v.durationHours) : 'Время пока не назначено';
  const at = (place: string | null) => place ? ` · ${escapeHtml(place)}` : '';
  if (!previous) return `<b>Игра назначена · ${date}</b>\n${when}${at(v.place)}`;
  const changedDate = previous.date !== undefined && previous.date !== v.date;
  const changedTime = previous.startTime !== v.startTime || previous.durationHours !== v.durationHours;
  const changedPlace = previous.place !== v.place;
  if (!changedDate && !changedTime && !changedPlace) return null;
  const oldTime = previous.startTime && previous.durationHours ? timeRange(previous.startTime, previous.durationHours) : null;
  if (changedDate) {
    // Без назначенного времени перенос — это просто другой день.
    const was = [formatDateRu(previous.date!), ...(oldTime ? [oldTime] : [])].join(' · ');
    const now = [date, ...(v.startTime && v.durationHours ? [when] : [])].join(' · ');
    return `<b>Матч перенесён · ${date}</b>\nБыло: ${was}${at(previous.place)}\nТеперь: ${now}${at(v.place)}`;
  }
  const title = changedTime && changedPlace ? 'Изменились детали матча' : changedTime ? 'Изменилось время' : 'Изменилось поле';
  return `<b>${title} · ${date}</b>\nБыло: ${oldTime ?? 'Время не назначено'}${at(previous.place)}\nТеперь: ${when}${at(v.place)}`;
}

export function renderNotice(n: OutNotice, v: EventView): string {
  const date = formatDateRu(v.date);
  switch (n.kind) {
    // Группа уже видит карточку матча: объявление уходит только лично.
    case 'announced':
    case 'added':
    case 'finish_reminder':
    case 'late_leave':
    case 'payment_marked':
      return '';
    case 'cancelled':
      return `<b>Матч отменён · ${date}</b>\nЗапись закрыта.`;
    case 'reminder': {
      const lines = n.debtors.map(p => `• ${personMention(p)}`);
      return [`<b>Напоминание об оплате · ${date}</b>`, 'Если ещё не перевёл, открой оплату в матче.', '', ...lines].join('\n');
    }
    case 'moves': {
      const lines: string[] = [];
      const change = n.scheduled ? scheduleChange(v, n.previous) : null;
      if (change) lines.push(change);
      if (n.promoted.length) lines.push(`В основе: ${n.promoted.map(personMention).join(', ')}`);
      if (n.demoted.length) lines.push(`В резерве: ${n.demoted.map(personMention).join(', ')}`);
      return lines.join('\n\n');
    }
  }
}
