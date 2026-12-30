export type Part = 'event' | 'teams' | 'bill';
/** Детали до изменения. date нет в уведомлениях, сохранённых до появления переноса дня. */
export interface ScheduleSnapshot { date?: string; startTime: string | null; durationHours: 1 | 2 | null; place: string | null; }

export type Notice =
  | { kind: 'promoted'; signupIds: number[] }
  | { kind: 'demoted'; signupIds: number[] }
  | { kind: 'scheduled'; previous?: ScheduleSnapshot }
  | { kind: 'cancelled' }
  /** Личные сообщения без дубля в группе: открыта запись. */
  | { kind: 'announced' }
  | { kind: 'reminder'; billId: number }
  /** Участника записал другой человек: только личное сообщение записанному. */
  | { kind: 'added'; signupIds: number[]; byUserId: number }
  /** Только лично организатору: матч закончился, а встречу не начали или не завершили. */
  | { kind: 'finish_reminder' }
  /** Только лично организатору: игрок вышел из основы незадолго до матча. */
  | { kind: 'late_leave'; userId: number; teamsPublished: boolean }
  /** Только лично получателю: игрок сам отметил перевод, его стоит сверить с Kaspi. */
  | { kind: 'payment_marked'; billId: number; userId: number };

export interface SyncRequest {
  parts: Part[];
  notices?: Notice[];
  review?: boolean;
}

export interface SyncPort {
  request(eventId: number, req: SyncRequest): Promise<void>;
}

import type { Env } from '../env';

/** Боевой порт: один Durable Object на сбор. */
export function doSyncPort(env: Pick<Env, 'EVENT_SYNC'>): SyncPort {
  return {
    request: (eventId, req) => env.EVENT_SYNC.get(env.EVENT_SYNC.idFromName(`event:${eventId}`)).request(eventId, req),
  };
}
