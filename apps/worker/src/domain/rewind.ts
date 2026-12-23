import { AWARDS, buildRewind, MIN_REVIEW_VOTES, type AwardKey, type GameState, type RewindDto, type RewindPerson } from '@altynka/core';
import { and, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { users } from '../db/schema';
import { awardsByEvent } from './awards';
import { groupMembers } from './leaderboard';
import { matchScoreSql } from './matchScore';

/** D1 принимает до 100 параметров в запросе. */
const CHUNK = 90;
const idList = (ids: number[]) => sql.join(ids.map(id => sql`${id}`), sql`, `);

/**
 * Итоги года для самого игрока. Как и его профиль, встречи берутся из всех групп, где он играл (и из тех, что он
 * покинул); проценты, места и итоги групп — по его действующим группам и только по их действующим участникам.
 */
export async function rewind(db: Db, userId: number, year: number, groups: { id: number; title: string }[], now: number): Promise<RewindDto> {
  const ids = groups.map(g => g.id);
  const [meetings, awardRows, protocols, members] = await Promise.all([
    db.all<{ eventId: number; communityId: number; date: string; place: string | null; state: string; score: number | null }>(sql`
      SELECT e.id AS eventId, e.community_id AS communityId, e.date, e.place, e.game_state_json AS state,
        (SELECT CASE WHEN s.votes >= ${MIN_REVIEW_VOTES} THEN round(${matchScoreSql('s')},1) ELSE NULL END
          FROM match_scores s JOIN match_reviews r ON r.event_id=s.event_id
          WHERE s.event_id=e.id AND s.user_id=${userId} AND r.closes_at<=${now}) AS score
      FROM events e
      WHERE e.protocol_version=1 AND e.started_at IS NOT NULL AND e.game_state_json IS NOT NULL AND e.status<>'cancelled'
        AND e.date < ${`${year + 1}-01-01`}
        AND EXISTS (SELECT 1 FROM json_each(e.game_state_json,'$.roster') person WHERE json_extract(person.value,'$.userId')=${userId})`),
    db.all<{ eventId: number; date: string }>(sql`
      SELECT DISTINCT v.event_id AS eventId, e.date FROM award_votes v
      JOIN match_reviews r ON r.event_id = v.event_id JOIN events e ON e.id = v.event_id
      WHERE v.recipient_id = ${userId} AND r.closes_at <= ${now} AND e.status <> 'cancelled' AND e.date < ${`${year + 1}-01-01`}`),
    ids.length ? db.all<{ communityId: number; date: string; state: string }>(sql`
      SELECT community_id AS communityId, date, game_state_json AS state FROM events
      WHERE community_id IN (${idList(ids)}) AND protocol_version=1 AND started_at IS NOT NULL AND game_state_json IS NOT NULL
        AND status<>'cancelled' AND date >= ${`${year}-01-01`} AND date < ${`${year + 1}-01-01`}`) : Promise.resolve([]),
    ids.length ? groupMembers(db, ids) : Promise.resolve([]),
  ]);

  const dateOf = new Map(awardRows.map(r => [r.eventId, r.date]));
  const awards: { date: string; award: AwardKey }[] = [];
  for (const [eventId, results] of await awardsByEvent(db, awardRows.map(r => r.eventId))) {
    for (const key of AWARDS) if (results[key]?.winners.includes(userId)) awards.push({ date: dateOf.get(eventId)!, award: key });
  }

  const myMeetings = meetings.map(m => ({ ...m, state: JSON.parse(m.state) as GameState }));
  const groupProtocols = protocols.map(p => ({ ...p, state: JSON.parse(p.state) as GameState }));
  const memberSets = new Map(ids.map(id => [id, new Set<number>()]));
  for (const m of members) memberSets.get(m.communityId)!.add(m.userId);

  const everyone = new Set<number>();
  for (const { state } of [...myMeetings, ...groupProtocols]) for (const p of state.roster) if (p.userId !== null) everyone.add(p.userId);
  const people = await loadPeople(db, [...everyone]);

  return buildRewind({
    year, userId, awards, people,
    meetings: myMeetings,
    groups: groups.map(g => ({ community: { id: g.id, title: g.title }, members: memberSets.get(g.id)!,
      protocols: groupProtocols.filter(p => p.communityId === g.id) })),
  });
}

/** Имена и фото; удалившие свои данные не попадают ни в одну карточку. */
async function loadPeople(db: Db, ids: number[]): Promise<Map<number, RewindPerson>> {
  const chunks: number[][] = [];
  for (let i = 0; i < ids.length; i += CHUNK) chunks.push(ids.slice(i, i + CHUNK));
  const rows = (await Promise.all(chunks.map(chunk => db.select({ userId: users.id, displayName: users.displayName, photoUrl: users.photoUrl })
    .from(users).where(and(inArray(users.id, chunk), isNull(users.deletedAt)))))).flat();
  return new Map(rows.map(r => [r.userId, r]));
}
