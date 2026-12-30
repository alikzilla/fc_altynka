import { matchEndsAt, todayAlmaty } from '@altynka/core';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { communities, events } from '../db/schema';
import { getEvent, type Deps } from './events';
import { clearEventFeed, feedSafely } from './feed';
import { finishGameSession } from './games';
import { parseGameState } from './gameStore';

/** Через столько после конца слота организатору приходит «Матч закончился?». */
export const FINISH_REMINDER_DELAY_MS = 3600_000;
/** Через столько после конца слота бот сам завершает начатую встречу или убирает не начатый матч в прошедшие. */
export const AUTO_CLOSE_DELAY_MS = 24 * 3600_000;
/** Встречи старше этого не завершаются сами: опрос по давнему матчу никому не нужен, а приглашения ушли бы всем. */
export const AUTO_FINISH_MAX_AGE_MS = 7 * 24 * 3600_000;

export interface FollowUpReport { reminded: number; finished: number; closed: number; cancelled: number }

/**
 * Матчи нового протокола, которые не довели до конца в приложении. Без этого такой матч висел бы на главной,
 * запись оставалась бы открытой, а опрос и рейтинг не наступали бы никогда.
 *
 * - Через час после конца слота: одно личное напоминание организатору.
 * - Через сутки: начатая встреча завершается со всем составом, назначенный, но не начатый матч уходит в прошедшие
 *   (status closed без протокола; взнос по нему выставить всё ещё можно), сбор без времени отменяется без сообщений.
 *   Встречу, которая кончилась больше недели назад, бот сам не завершает.
 */
export async function followUpMatches(d: Deps): Promise<FollowUpReport> {
  const report: FollowUpReport = { reminded: 0, finished: 0, closed: 0, cancelled: 0 };
  const today = todayAlmaty(new Date(d.now));
  const candidates = await d.db.select({ id: events.id }).from(events)
    .innerJoin(communities, eq(communities.id, events.communityId))
    .where(and(
      eq(events.protocolVersion, 1), isNull(events.completedAt), ne(events.status, 'cancelled'), eq(communities.active, true),
      sql`${events.date} <= ${today}`,
      // Взнос без начатой встречи уже значит «сыграли без протокола».
      sql`NOT (${events.startedAt} IS NULL AND ${events.status} IN ('billing', 'closed'))`,
    ))
    .orderBy(events.date, events.id).limit(50);
  for (const { id } of candidates) {
    const ev = await getEvent(d.db, id);
    const endsAt = ev ? matchEndsAt(ev) : null;
    if (!ev || endsAt === null || d.now < endsAt + FINISH_REMINDER_DELAY_MS) continue;
    if (d.now >= endsAt + AUTO_CLOSE_DELAY_MS) {
      if (ev.startedAt !== null) {
        const state = parseGameState(ev);
        if (!state || d.now >= endsAt + AUTO_FINISH_MAX_AGE_MS) continue;
        const result = await finishGameSession(d, id, ev.createdBy, { requestId: `auto-finish:${id}`, expectedRevision: ev.gameRevision },
          state.roster.map(p => p.signupId));
        if (result.kind === 'ok') report.finished++;
        continue;
      }
      const collecting = ev.status === 'collecting';
      const changed = await d.db.update(events).set({ status: collecting ? 'cancelled' : 'closed' })
        .where(and(eq(events.id, id), isNull(events.startedAt), inArray(events.status, ['collecting', 'scheduled']))).returning({ id: events.id });
      if (!changed.length) continue;
      if (collecting) { report.cancelled++; await feedSafely(() => clearEventFeed(d, id)); }
      else report.closed++;
      // Карточка в группе перерисовывается без отдельного сообщения: никто не отменял матч вручную.
      await d.sync.request(id, { parts: ['event'] });
      continue;
    }
    if (ev.finishReminderAt !== null || ev.status === 'collecting') continue;
    const marked = await d.db.update(events).set({ finishReminderAt: d.now })
      .where(and(eq(events.id, id), isNull(events.finishReminderAt))).returning({ id: events.id });
    if (!marked.length) continue;
    report.reminded++;
    await d.sync.request(id, { parts: [], notices: [{ kind: 'finish_reminder' }] });
  }
  return report;
}
