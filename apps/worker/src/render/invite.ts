import { escapeHtml, formatDateRu } from '@altynka/core';

export interface InviteView {
  inviterName: string;
  communityTitle: string;
  date: string;
  startTime: string | null;
  place: string | null;
}

/** «Пошли играть»: что получит друг. Строки без разметки идут в `t.me/share/url`, если подготовленного сообщения нет. */
function lines(v: InviteView, mark: (s: string) => string, bold: (s: string) => string): string[] {
  const when = [formatDateRu(v.date), v.startTime].filter(Boolean).join(', ');
  return [
    bold('Пошли играть'),
    `${mark(v.inviterName)} зовёт тебя на матч ${mark(v.communityTitle)}`,
    [when, v.place ? mark(v.place) : null].filter(Boolean).join(' · '),
    'Место держим 10 минут',
  ];
}

export function inviteHtml(v: InviteView): string {
  return lines(v, escapeHtml, s => `<b>${s}</b>`).join('\n');
}

export function inviteText(v: InviteView): string {
  return lines(v, s => s, s => s).join('\n');
}
