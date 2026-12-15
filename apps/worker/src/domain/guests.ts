import { addDays, todayAlmaty, type GuestMatchDto, type GuestViewDto } from '@altynka/core';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { communities, joinRequests, signups } from '../db/schema';

/** Гость матча: человек, принявший приглашение на этот матч (строка его записи остаётся и после выхода). */
export async function isMatchGuest(db: Db, eventId: number, userId: number): Promise<boolean> {
  return (await db.select({ id: signups.id }).from(signups)
    .where(and(eq(signups.eventId, eventId), eq(signups.userId, userId), isNotNull(signups.invitedBy))).limit(1)).length > 0;
}

/** Что гость видит про вступление в группу матча. */
export async function guestView(db: Db, communityId: number, userId: number): Promise<GuestViewDto> {
  const [c] = await db.select({ canInvite: communities.canInvite }).from(communities).where(eq(communities.id, communityId));
  const [r] = await db.select({ status: joinRequests.status }).from(joinRequests)
    .where(and(eq(joinRequests.communityId, communityId), eq(joinRequests.userId, userId))).orderBy(desc(joinRequests.id)).limit(1);
  return { joinRequest: !r || r.status === 'cancelled' ? 'none' : r.status, canInvite: c?.canInvite ?? false };
}

/** Матчи чужих групп, где человек гость: предстоящие и сыгранные за последние 14 дней. */
export async function guestMatches(db: Db, userId: number, myGroupIds: number[], now: number): Promise<GuestMatchDto[]> {
  const since = addDays(todayAlmaty(new Date(now)), -14);
  const mine = myGroupIds.length ? sql`AND e.community_id NOT IN (${sql.join(myGroupIds.map(id => sql`${id}`), sql`, `)})` : sql``;
  const rows = await db.all<{ eventId: number; date: string; startTime: string | null; status: GuestMatchDto['status']; communityId: number; communityTitle: string }>(sql`
    SELECT e.id AS eventId, e.date, e.start_time AS startTime, e.status, c.id AS communityId, c.title AS communityTitle
    FROM signups s JOIN events e ON e.id = s.event_id JOIN communities c ON c.id = e.community_id
    WHERE s.user_id = ${userId} AND s.invited_by IS NOT NULL AND s.left_at IS NULL
      AND e.status <> 'cancelled' AND e.date >= ${since} ${mine}
    ORDER BY e.date, e.id`);
  return rows.map(({ communityId, communityTitle, ...r }) => ({ ...r, community: { id: communityId, title: communityTitle } }));
}
