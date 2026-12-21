import { eq, sql } from 'drizzle-orm';
import { communities, events, memberships, users } from '../../src/db/schema';
import { chemistry, teamChemistry } from '../../src/domain/chemistry';
import { createEvent, joinEvent, loadQueue } from '../../src/domain/events';
import { FakeSync } from '../fakes/fakeSync';
import { db, seedUser } from '../helpers';

async function world() {
  const [a, b] = await db().insert(communities).values([{ tgChatId: -201, title: 'Альфа' }, { tgChatId: -202, title: 'Бета' }]).returning();
  const people = [];
  for (const name of ['Алихан', 'Дамир', 'Ернар', 'Тимур']) people.push(await seedUser(name, { communityId: a.id }));
  await db().insert(memberships).values({ communityId: b.id, userId: people[0].id });
  return { a, b, people };
}
/** Две команды: первые двое против двух других; второй отдаёт первому `passes` раз за одну игру, команда 0 выигрывает. */
async function night(communityId: number, ids: number[], passes = 1, status: 'closed' | 'cancelled' = 'closed') {
  const roster = ids.map((userId, i) => ({ signupId: 10 + i, userId, name: `P${i}`, teamIndex: i < 2 ? 0 : 1 }));
  const games = [1, 2, 3].map(sequence => ({ id: `g${sequence}`, sequence, pair: [0, 1], score: [2, 0], scorers: [{ signupId: 10, goals: 2 }],
    assists: sequence === 1 ? [{ scorerSignupId: 10, assistSignupId: 11, goals: passes }] : [], firstRestTeamIndex: null, recordedAt: 1, recordedBy: ids[0], updatedAt: 1, updatedBy: ids[0] }));
  const state = { teamCount: 2, roster, initialPair: [0, 1], currentPair: [0, 1], receipts: [], finishParticipants: null, games };
  await db().insert(events).values({ communityId, date: '2026-12-01', status, protocolVersion: 1, startedAt: 1, gameStateJson: JSON.stringify(state), createdBy: ids[0], createdAt: 1 });
}
const groupsOf = (w: Awaited<ReturnType<typeof world>>) => [{ id: w.a.id, title: w.a.title }, { id: w.b.id, title: w.b.title }];

test('boards come per group and summed; people carry names and photos; cancelled matches do not count', async () => {
  const w = await world();
  const [alikhan, damir, ernar, timur] = w.people.map(p => p.id);
  await db().update(users).set({ photoUrl: 'https://t.me/i/userpic/a.jpg' }).where(eq(users.id, alikhan));
  await night(w.a.id, [alikhan, damir, ernar, timur]);
  await night(w.a.id, [alikhan, damir, ernar, timur]);
  await night(w.a.id, [alikhan, damir, ernar, timur], 5, 'cancelled');
  const result = await chemistry(db(), groupsOf(w));
  const alpha = result.groups[0].boards;
  expect(alpha.links).toEqual([{ players: [damir, alikhan], passes: [2, 0], together: { meetings: 2, games: 6, wins: 6, draws: 0 } }]);
  expect(alpha.duels.map(d => d.players)).toEqual([[alikhan, ernar], [alikhan, timur], [damir, ernar], [damir, timur]]);
  expect(alpha.trios).toEqual([]);
  expect(result.all).toEqual(alpha);
  expect(result.groups[1].boards).toEqual({ links: [], trios: [], duels: [] });
  expect(result.people).toEqual([
    { userId: alikhan, displayName: 'Алихан', photoUrl: 'https://t.me/i/userpic/a.jpg' },
    { userId: damir, displayName: 'Дамир', photoUrl: null },
    { userId: ernar, displayName: 'Ернар', photoUrl: null },
    { userId: timur, displayName: 'Тимур', photoUrl: null },
  ]);
});

test('a protocol counts only in its own group and only for its active members', async () => {
  const w = await world();
  const [alikhan, damir, ernar, timur] = w.people.map(p => p.id);
  // В «Бете» состоит только Алихан: его пасы с Дамиром там не считаются.
  await night(w.b.id, [alikhan, damir, ernar, timur], 3);
  await night(w.a.id, [alikhan, damir, ernar, timur], 2);
  await db().update(memberships).set({ active: false }).where(eq(memberships.userId, timur));
  const result = await chemistry(db(), groupsOf(w));
  expect(result.groups[1].boards.links).toEqual([]);
  expect(result.all.links).toMatchObject([{ players: [damir, alikhan], passes: [2, 0] }]);
  expect(result.people.map(p => p.userId)).not.toContain(timur);
  expect(await chemistry(db(), [])).toEqual({ people: [], all: { links: [], trios: [], duels: [] }, groups: [] });
});

test('team chemistry gives the synergy of main-list pairs by signup, from past matches of the group only', async () => {
  const w = await world();
  const [alikhan, damir, ernar, timur] = w.people.map(p => p.id);
  // Алихан и Дамир вместе выигрывают всё; затем порознь один вечер вничью-поражение.
  for (let i = 0; i < 3; i++) await night(w.a.id, [alikhan, damir, ernar, timur]);
  await night(w.a.id, [alikhan, ernar, damir, timur], 0);
  await db().update(events).set({ gameStateJson: sql`json_replace(game_state_json, '$.games[0].score', json('[0,2]'), '$.games[1].score', json('[1,1]'))` }).where(sql`id = (SELECT max(id) FROM events)`);
  await night(w.b.id, [alikhan, damir, ernar, timur]);
  const d = { db: db(), now: Date.parse('2026-12-10T10:00:00Z'), sync: new FakeSync() };
  const eventId = await createEvent(d, { communityId: w.a.id, date: '2026-12-12', comment: null, createdBy: alikhan });
  for (const id of [damir, alikhan, ernar]) await joinEvent(d, eventId, id);
  const signups = new Map((await loadQueue(db(), eventId)).main.map(s => [s.userId, s.id]));
  const { pairs } = await teamChemistry(db(), eventId, w.a.id);
  const strong = pairs.find(p => [p.a, p.b].sort().join() === [signups.get(alikhan), signups.get(damir)].sort().join());
  expect(strong).toMatchObject({ games: 9 });
  expect(strong!.value).toBeGreaterThan(0);
  expect(pairs.every(p => [...signups.values()].includes(p.a) && [...signups.values()].includes(p.b))).toBe(true);
});
