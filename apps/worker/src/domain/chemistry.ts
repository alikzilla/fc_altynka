import { addProtocolChemistry, chemistryBoards, chemistryPeople, emptyChemistry, mergeChemistry, rosterSynergy, type ChemistryCounts, type ChemistryDto, type TeamChemistryDto } from '@altynka/core';
import { and, inArray, isNull } from 'drizzle-orm';
import type { Db } from '../db/client';
import { users } from '../db/schema';
import { groupMembers, groupProtocols } from './leaderboard';
import { loadQueue } from './events';

const PEOPLE_CHUNK = 90;

/**
 * «Химия» по группам смотрящего: каждый протокол считается в своей группе только для её действующих участников,
 * «все группы» — сумма групп. Так в доске не появится человек, чей профиль смотрящему не открыть.
 */
export async function chemistry(db: Db, groups: { id: number; title: string }[]): Promise<ChemistryDto> {
  if (!groups.length) return { people: [], all: chemistryBoards(emptyChemistry()), groups: [] };
  const ids = groups.map(g => g.id);
  const [protocols, members] = await Promise.all([groupProtocols(db, ids), groupMembers(db, ids)]);
  const memberSets = new Map(ids.map(id => [id, new Set<number>()]));
  for (const m of members) memberSets.get(m.communityId)!.add(m.userId);
  const counts = new Map<number, ChemistryCounts>(ids.map(id => [id, emptyChemistry()]));
  for (const row of protocols) addProtocolChemistry(counts.get(row.communityId)!, row.state, memberSets.get(row.communityId)!);
  const all = emptyChemistry();
  for (const id of ids) mergeChemistry(all, counts.get(id)!);
  const result = { all: chemistryBoards(all), groups: groups.map(g => ({ community: { id: g.id, title: g.title }, boards: chemistryBoards(counts.get(g.id)!) })) };
  const shown = chemistryPeople([result.all, ...result.groups.map(g => g.boards)]);
  // D1 принимает до 100 параметров в запросе.
  const chunks: number[][] = [];
  for (let i = 0; i < shown.length; i += PEOPLE_CHUNK) chunks.push(shown.slice(i, i + PEOPLE_CHUNK));
  const people = (await Promise.all(chunks.map(chunk => db.select({ userId: users.id, displayName: users.displayName, photoUrl: users.photoUrl })
    .from(users).where(and(inArray(users.id, chunk), isNull(users.deletedAt)))))).flat();
  return { people, ...result };
}

/**
 * Химия для деления на команды: синергия пар из основы матча по прошлым матчам его группы (сам матч не считается).
 * Гости в химию не входят: у них нет истории.
 */
export async function teamChemistry(db: Db, eventId: number, communityId: number): Promise<TeamChemistryDto> {
  const [protocols, members, queue] = await Promise.all([groupProtocols(db, [communityId]), groupMembers(db, [communityId]), loadQueue(db, eventId)]);
  const memberSet = new Set(members.map(m => m.userId));
  const counts = emptyChemistry();
  for (const row of protocols) if (row.eventId !== eventId) addProtocolChemistry(counts, row.state, memberSet);
  const signupOf = new Map(queue.main.flatMap(s => s.userId === null ? [] : [[s.userId, s.id] as const]));
  return { pairs: rosterSynergy(counts, [...signupOf.keys()]).map(p => ({ ...p, a: signupOf.get(p.a)!, b: signupOf.get(p.b)! })) };
}
