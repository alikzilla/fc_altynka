import { eq } from 'drizzle-orm';
import { communities, events, memberships, signups, users } from '../../src/db/schema';
import { rewind } from '../../src/domain/rewind';
import { db, seedUser } from '../helpers';
import { HOUR, NOW, reviewedMatch, vote } from './awardsFixture';

async function world() {
  const [a, b] = await db().insert(communities).values([{ tgChatId: -301, title: 'Альфа' }, { tgChatId: -302, title: 'Бета' }]).returning();
  const people = [];
  for (const name of ['Алихан', 'Дамир', 'Ернар', 'Тимур']) people.push(await seedUser(name, { communityId: a.id }));
  return { a, b, ids: people.map(p => p.id) };
}

/** Первые двое против двух других; первый забивает дважды с пасом второго, команда 0 выигрывает. */
function protocol(ids: number[], signupOf: (userId: number, i: number) => number = (_, i) => 10 + i) {
  const roster = ids.map((userId, i) => ({ signupId: signupOf(userId, i), userId, name: `P${i}`, teamIndex: i < 2 ? 0 : 1 }));
  const s = (i: number) => roster[i].signupId;
  const games = [1, 2].map(sequence => ({ id: `g${sequence}`, sequence, pair: [0, 1], score: [2, 0], scorers: [{ signupId: s(0), goals: 2 }],
    assists: [{ scorerSignupId: s(0), assistSignupId: s(1), goals: 1 }], firstRestTeamIndex: null, recordedAt: 1, recordedBy: ids[0], updatedAt: 1, updatedBy: ids[0] }));
  return JSON.stringify({ teamCount: 2, roster, initialPair: [0, 1], currentPair: [0, 1], receipts: [], finishParticipants: null, games });
}
async function night(communityId: number, ids: number[], date: string, status: 'closed' | 'cancelled' = 'closed') {
  await db().insert(events).values({ communityId, date, place: 'Арена', status, protocolVersion: 1, startedAt: 1, gameStateJson: protocol(ids), createdBy: ids[0], createdAt: 1 });
}

test('the year counts only its own matches; cancelled ones and other years stay out', async () => {
  const w = await world();
  const [alikhan, damir] = w.ids;
  await night(w.a.id, w.ids, '2025-12-30');
  await night(w.a.id, w.ids, '2026-03-04');
  await night(w.a.id, w.ids, '2026-03-11');
  await night(w.a.id, w.ids, '2026-04-01', 'cancelled');
  const r = await rewind(db(), alikhan, 2026, [{ id: w.a.id, title: w.a.title }], NOW);
  expect(r).toMatchObject({ year: 2026, meetings: 2, games: 4, goals: 8, wins: 4, busiestMonth: 2, favoriteVenue: { name: 'Арена', meetings: 2 }, peers: 4, goalsPlace: 1 });
  expect(r.assistedBy).toMatchObject({ person: { userId: damir, displayName: 'Дамир' }, goals: 4 });
  expect(r.teammates.map(t => t.person.userId)).toEqual([damir]);
  expect(r.groups).toEqual([{ community: { id: w.a.id, title: 'Альфа' }, meetings: 2, goals: 8, topScorer: { person: { userId: alikhan, displayName: 'Алихан', photoUrl: null }, goals: 8 } }]);
});

test('awards and published scores come from closed votes of the year', async () => {
  const w = await world();
  const [alikhan, damir, ernar, timur] = w.ids;
  const ev = await reviewedMatch(w.a.id, w.ids, { date: '2026-11-07', closesAt: NOW - HOUR });
  const rows = await db().select().from(signups).where(eq(signups.eventId, ev.id));
  await db().update(events).set({ protocolVersion: 1, startedAt: 1, gameStateJson: protocol(w.ids, userId => rows.find(s => s.userId === userId)!.id) }).where(eq(events.id, ev.id));
  await vote(ev.id, damir, { [alikhan]: 9 }, { mvp: [alikhan, ernar, timur] });
  await vote(ev.id, ernar, { [alikhan]: 8 }, { mvp: [alikhan, damir, timur] });
  await vote(ev.id, timur, { [alikhan]: 7 }, { mvp: [alikhan, damir, ernar] });
  const r = await rewind(db(), alikhan, 2026, [{ id: w.a.id, title: w.a.title }], NOW);
  expect(r.awards.mvp).toBe(1);
  expect(r.bestScore).toEqual({ eventId: ev.id, date: '2026-11-07', score: 8 });
  expect(r.achievements.map(a => a.id)).toContain('mvp');
});

test('people who deleted their data and members of other groups never appear', async () => {
  const w = await world();
  const [alikhan, damir, ernar, timur] = w.ids;
  await night(w.a.id, w.ids, '2026-05-05');
  await db().update(users).set({ deletedAt: 1 }).where(eq(users.id, damir));
  // Тимур ушёл из группы: в итогах группы его нет, но как соперник по своей встрече он остаётся.
  await db().update(memberships).set({ active: false }).where(eq(memberships.userId, timur));
  const r = await rewind(db(), alikhan, 2026, [{ id: w.a.id, title: w.a.title }, { id: w.b.id, title: w.b.title }], NOW);
  expect(r.teammates).toEqual([]);
  expect(r.assistedBy).toBeNull();
  expect(r.peers).toBe(3);
  expect(r.groups.map(g => g.meetings)).toEqual([1, 0]);
  expect(r.groups[1].topScorer).toBeNull();
  expect(ernar).toBeGreaterThan(0);
});
