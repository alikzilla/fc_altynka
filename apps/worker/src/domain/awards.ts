import { AWARDS, awardWinners, emptyAwardCounts, type AwardKey, type AwardTally, type MatchAwardResults } from '@altynka/core';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { communities, memberships } from '../db/schema';
import { matchScoreSql } from './matchScore';

/** D1 allows 100 bound parameters per query. */
const EVENT_CHUNK = 50;
const idList = (ids: number[]) => sql.join(ids.map(id => sql`${id}`), sql`, `);

/**
 * Winners per match, worked out from the stored votes on every read. The caller is responsible for
 * passing only matches whose voting has closed; a match nobody picked awards in is absent from the map.
 */
export async function awardsByEvent(db: Db, eventIds: number[]): Promise<Map<number, MatchAwardResults>> {
  const ids = [...new Set(eventIds)];
  const out = new Map<number, MatchAwardResults>();
  for (let i = 0; i < ids.length; i += EVENT_CHUNK) {
    const chunk = ids.slice(i, i + EVENT_CHUNK);
    const [tallies, averages] = await Promise.all([
      db.all<AwardTally & { eventId: number }>(sql`
        SELECT event_id AS eventId, award, recipient_id AS userId, place, count(*) AS votes
        FROM award_votes WHERE event_id IN (${idList(chunk)}) GROUP BY event_id, award, recipient_id, place`),
      // The tie-break uses every rating of the match, below the publishing threshold too; it never leaves the server.
      db.all<{ eventId: number; userId: number; score: number }>(sql`
        SELECT event_id AS eventId, user_id AS userId, ${matchScoreSql()} AS score
        FROM match_scores WHERE event_id IN (${idList(chunk)})`),
    ]);
    for (const eventId of new Set(tallies.map(t => t.eventId))) {
      out.set(eventId, awardWinners(tallies.filter(t => t.eventId === eventId),
        new Map(averages.filter(a => a.eventId === eventId).map(a => [a.userId, a.score]))));
    }
  }
  return out;
}


/**
 * A player's awards in closed, not cancelled matches. Like the rest of the profile, a peer sees only
 * matches of active groups shared with the player; awards do not depend on recorded games.
 */
export async function playerAwardCounts(db: Db, userId: number, viewerId: number, now: number): Promise<Record<AwardKey, number>> {
  const scope = userId === viewerId ? sql`` : sql`AND c.active = 1 AND EXISTS (
    SELECT 1 FROM memberships mine JOIN memberships theirs ON theirs.community_id = mine.community_id
    WHERE mine.community_id = e.community_id AND mine.user_id = ${viewerId} AND mine.active = 1
      AND theirs.user_id = ${userId} AND theirs.active = 1)`;
  const rows = await db.all<{ eventId: number }>(sql`
    SELECT DISTINCT v.event_id AS eventId FROM award_votes v
    JOIN match_reviews r ON r.event_id = v.event_id JOIN events e ON e.id = v.event_id
    JOIN communities c ON c.id = e.community_id
    WHERE v.recipient_id = ${userId} AND r.closes_at <= ${now} AND e.status <> 'cancelled' ${scope}`);
  const counts = emptyAwardCounts();
  for (const results of (await awardsByEvent(db, rows.map(r => r.eventId))).values()) {
    for (const key of AWARDS) if (results[key]?.winners.includes(userId)) counts[key]++;
  }
  return counts;
}

/** MVP awards per group member, keyed `${communityId}:${userId}`; closed, not cancelled matches only. */
export async function communityMvpCounts(db: Db, communityIds: number[], now: number): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (!communityIds.length) return counts;
  const rows = await db.all<{ eventId: number; communityId: number }>(sql`
    SELECT DISTINCT v.event_id AS eventId, e.community_id AS communityId FROM award_votes v
    JOIN match_reviews r ON r.event_id = v.event_id JOIN events e ON e.id = v.event_id
    WHERE v.award = 'mvp' AND e.community_id IN (${idList(communityIds)}) AND r.closes_at <= ${now} AND e.status <> 'cancelled'`);
  const communityOf = new Map(rows.map(r => [r.eventId, r.communityId]));
  for (const [eventId, results] of await awardsByEvent(db, rows.map(r => r.eventId))) {
    for (const userId of results.mvp?.winners ?? []) {
      const key = `${communityOf.get(eventId)}:${userId}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

/** How many closed matches with MVP votes a group looks back through to find its crown. */
const CROWN_LOOKBACK = 10;

/**
 * The reigning MVP of each group: the MVP of the latest closed, not cancelled match where one was awarded.
 * A later match without an MVP leaves the crown with its holder; a shared MVP crowns everyone who shares it.
 */
export async function reigningMvps(db: Db, communityIds: number[], now: number): Promise<Map<number, number[]>> {
  const crowns = new Map<number, number[]>();
  const groups = [...new Set(communityIds)];
  if (!groups.length) return crowns;
  const rows = await db.all<{ eventId: number; communityId: number }>(sql`
    SELECT eventId, communityId FROM (
      SELECT e.id AS eventId, e.community_id AS communityId,
        row_number() OVER (PARTITION BY e.community_id ORDER BY r.closes_at DESC, e.id DESC) AS place
      FROM events e JOIN match_reviews r ON r.event_id = e.id
      WHERE e.community_id IN (${idList(groups)}) AND r.closes_at <= ${now} AND e.status <> 'cancelled'
        AND EXISTS (SELECT 1 FROM award_votes v WHERE v.event_id = e.id AND v.award = 'mvp')
    ) WHERE place <= ${CROWN_LOOKBACK} ORDER BY communityId, place`);
  const results = await awardsByEvent(db, rows.map(r => r.eventId));
  for (const { eventId, communityId } of rows) {
    if (crowns.has(communityId)) continue;
    const winners = results.get(eventId)?.mvp?.winners;
    if (winners?.length) crowns.set(communityId, winners);
  }
  return crowns;
}

/**
 * Writes the crown flag (memberships.reigning_mvp) of every group whose latest closed vote is newer than the one the
 * flag accounts for, so that lineups, the players list and profiles read a flag instead of working the crown out.
 * Run by the cron and when a vote closes early; without a newly closed vote it reads only the reviews.
 */
export async function refreshCrowns(db: Db, now: number): Promise<void> {
  const stale = await db.all<{ communityId: number; closesAt: number }>(sql`
    SELECT e.community_id AS communityId, max(r.closes_at) AS closesAt
    FROM match_reviews r JOIN events e ON e.id = r.event_id JOIN communities c ON c.id = e.community_id
    WHERE r.closes_at <= ${now} AND e.status <> 'cancelled'
    GROUP BY e.community_id HAVING max(r.closes_at) > coalesce(max(c.crown_closes_at), 0)`);
  if (!stale.length) return;
  const crowns = new Map<number, number[]>();
  for (let i = 0; i < stale.length; i += EVENT_CHUNK) {
    for (const [group, winners] of await reigningMvps(db, stale.slice(i, i + EVENT_CHUNK).map(s => s.communityId), now)) crowns.set(group, winners);
  }
  const writes = stale.flatMap(({ communityId, closesAt }) => {
    const winners = crowns.get(communityId) ?? [];
    return [
      db.update(memberships).set({ reigningMvp: false }).where(and(eq(memberships.communityId, communityId), eq(memberships.reigningMvp, true))),
      ...winners.length ? [db.update(memberships).set({ reigningMvp: true }).where(and(eq(memberships.communityId, communityId), inArray(memberships.userId, winners)))] : [],
      db.update(communities).set({ crownClosesAt: closesAt }).where(eq(communities.id, communityId)),
    ];
  });
  await db.batch(writes as [typeof writes[number], ...typeof writes]);
}
