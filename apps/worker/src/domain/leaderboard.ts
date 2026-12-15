import { aggregatePlayerStatistics, summarizePlayerProtocol, type GameState, type LeaderboardDto, type PlayerProtocolSummary } from '@altynka/core';
import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import type { Db } from '../db/client';
import { events, memberships } from '../db/schema';
import { playerRatings } from './ratings';
import { communityMvpCounts } from './awards';

/**
 * Итоги игроков по группам смотрящего. Считаются по тем же сохранённым протоколам, что и профиль игрока;
 * в списке только действующие участники группы, чтобы строка открывала доступный профиль.
 */
export async function leaderboard(db: Db, groups: { id: number; title: string }[], now: number): Promise<LeaderboardDto> {
  if (!groups.length) return { groups: [] };
  const ids = groups.map(g => g.id);
  const [protocols, members, mvps] = await Promise.all([groupProtocols(db, ids), groupMembers(db, ids), communityMvpCounts(db, ids, now)]);
  const summaries = new Map<string, PlayerProtocolSummary[]>();
  for (const row of protocols) {
    const state = row.state;
    for (const userId of new Set(state.roster.flatMap(p => p.userId === null ? [] : [p.userId]))) {
      const summary = summarizePlayerProtocol(state, userId);
      if (!summary.games) continue;
      const key = `${row.communityId}:${userId}`;
      summaries.set(key, [...summaries.get(key) ?? [], summary]);
    }
  }
  const played = members.filter(m => summaries.has(`${m.communityId}:${m.userId}`));
  const people = await playerRatings(db, played.map(m => m.userId), now);
  return { groups: groups.map(community => ({
    community: { id: community.id, title: community.title },
    players: played.filter(m => m.communityId === community.id).flatMap(m => {
      const person = people.get(m.userId);
      if (!person) return [];
      const rows = summaries.get(`${community.id}:${m.userId}`)!;
      const { meetings, games, goals, assists, assistsTracked, wins } = aggregatePlayerStatistics(rows);
      const assistMeetings = rows.filter(r => r.assistsTracked).length;
      return [{ userId: m.userId, displayName: person.displayName, photoUrl: person.photoUrl ?? null, rating: person.rating.value, meetings, games, goals, assists, assistsTracked, assistMeetings, wins, mvps: mvps.get(`${community.id}:${m.userId}`) ?? 0 }];
    }).sort((a, b) => a.displayName.localeCompare(b.displayName, 'ru') || a.userId - b.userId),
  })) };
}

/** Протоколы начатых и не отменённых матчей групп: по ним считаются и таблица, и химия. */
export async function groupProtocols(db: Db, communityIds: number[]): Promise<{ eventId: number; communityId: number; state: GameState }[]> {
  if (!communityIds.length) return [];
  const rows = await db.select({ eventId: events.id, communityId: events.communityId, state: events.gameStateJson }).from(events)
    .where(and(inArray(events.communityId, communityIds), eq(events.protocolVersion, 1), isNotNull(events.startedAt),
      isNotNull(events.gameStateJson), ne(events.status, 'cancelled')));
  return rows.map(row => ({ eventId: row.eventId, communityId: row.communityId, state: JSON.parse(row.state!) as GameState }));
}

/** Действующие участники групп. */
export function groupMembers(db: Db, communityIds: number[]) {
  return db.select({ communityId: memberships.communityId, userId: memberships.userId }).from(memberships)
    .where(and(inArray(memberships.communityId, communityIds), eq(memberships.active, true)));
}
