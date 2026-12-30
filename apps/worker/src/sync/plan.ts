import type { Notice, ScheduleSnapshot } from './port';

export const MIN_GAP_MS = 3000;
/** Первая правка после затишья ждёт чуть-чуть, чтобы собрать всплеск нажатий в одну. */
export const BURST_MS = 300;

export type MergedNotice =
  | { kind: 'moves'; promoted: number[]; demoted: number[]; scheduled: boolean; previous?: ScheduleSnapshot }
  | { kind: 'cancelled' }
  | { kind: 'announced' }
  | { kind: 'reminder'; billId: number }
  | { kind: 'added'; signupIds: number[]; byUserId: number }
  | PassThroughNotice;

/** Личные уведомления, которые не склеиваются с другими: только убираются повторы. */
export type PassThroughNotice = Extract<Notice, { kind: 'finish_reminder' | 'late_leave' | 'payment_marked' }>;
const passThrough = (n: Notice): n is PassThroughNotice => n.kind === 'finish_reminder' || n.kind === 'late_leave' || n.kind === 'payment_marked';

export function nextAlarmAt(now: number, lastSentAt: number | null): number {
  return Math.max(now + BURST_MS, (lastSentAt ?? -Infinity) + MIN_GAP_MS);
}

/** Склеивает накопленные уведомления по текущему состоянию очереди. */
export function mergeNotices(pending: Notice[], mainIds: Set<number>): MergedNotice[] {
  if (pending.some(n => n.kind === 'cancelled')) return [{ kind: 'cancelled' }];
  const promoted = new Set<number>();
  const demoted = new Set<number>();
  let scheduled = false;
  let previous: ScheduleSnapshot | undefined;
  const reminders: number[] = [];
  const added = new Map<number, number[]>();
  const announced = pending.some(n => n.kind === 'announced');
  for (const n of pending) {
    if (n.kind === 'promoted') n.signupIds.forEach(id => promoted.add(id));
    else if (n.kind === 'demoted') n.signupIds.forEach(id => demoted.add(id));
    else if (n.kind === 'scheduled') { if (!scheduled) previous = n.previous; scheduled = true; }
    else if (n.kind === 'reminder' && !reminders.includes(n.billId)) reminders.push(n.billId);
    else if (n.kind === 'added') added.set(n.byUserId, [...new Set([...(added.get(n.byUserId) ?? []), ...n.signupIds])]);
  }
  const up = [...promoted].filter(id => mainIds.has(id) && !demoted.has(id));
  const down = [...demoted].filter(id => !mainIds.has(id) && !promoted.has(id));
  const out: MergedNotice[] = [];
  if (scheduled || up.length || down.length) out.push({ kind: 'moves', promoted: up, demoted: down, scheduled, ...(previous ? { previous } : {}) });
  if (announced) out.push({ kind: 'announced' });
  for (const billId of reminders) out.push({ kind: 'reminder', billId });
  for (const [byUserId, signupIds] of added) out.push({ kind: 'added', signupIds, byUserId });
  const seen = new Set<string>();
  for (const n of pending.filter(passThrough)) {
    const key = JSON.stringify(n);
    if (!seen.has(key)) { seen.add(key); out.push(n); }
  }
  return out;
}

/** Обратно в исходные уведомления — чтобы сохранить неотправленное после 429. */
export function unmerge(m: MergedNotice): Notice[] {
  if (m.kind !== 'moves') return [m];
  const out: Notice[] = [];
  if (m.scheduled) out.push({ kind: 'scheduled', ...(m.previous ? { previous: m.previous } : {}) });
  if (m.promoted.length) out.push({ kind: 'promoted', signupIds: m.promoted });
  if (m.demoted.length) out.push({ kind: 'demoted', signupIds: m.demoted });
  return out;
}
