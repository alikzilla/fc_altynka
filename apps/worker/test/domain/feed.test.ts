import { eq } from 'drizzle-orm';
import { feedPosts, users } from '../../src/db/schema';
import { cancelEvent, createEvent, getEvent, joinEvent, leaveEvent, moveEvent, scheduleEvent } from '../../src/domain/events';
import { awardsToPublish, hideFeedPost, listFeed, setFeedReaction } from '../../src/domain/feed';
import { env } from 'cloudflare:test';
import { startGameSession } from '../../src/domain/gameStart';
import { editGameResult, finishGameSession, recordGameResult } from '../../src/domain/games';
import { submitReview } from '../../src/domain/ratings';
import { seedUser } from '../helpers';
import { gameFixture } from './gameFixture';

type World = Awaited<ReturnType<typeof gameFixture>>;
const feed = async (w: World) => (await listFeed(w.d, [w.community], w.actorId)).posts;
const kinds = async (w: World) => (await feed(w)).map(p => p.kind).sort();
/** A full MVP ballot: the given players first, then the other players, never the voter; three places of four candidates. */
const fullBallot = (w: World, voterId: number, ...first: number[]) =>
  [...first, ...w.people.map(p => p.id).filter(id => id !== voterId && !first.includes(id))].slice(0, 3);

async function play(w: World) {
  await startGameSession(w.d, w.eventId, w.actorId, { requestId: 'start', expectedRevision: 0 });
  // Team 0 (signups 0..2) beats team 1 twice; its first player scores three.
  const first = await recordGameResult(w.d, w.eventId, w.actorId, { requestId: 'g1', expectedRevision: 1 }, { score: [2, 0], scorers: [{ signupId: w.ids[0], goals: 2 }] });
  if (first.kind !== 'ok') throw new Error(first.kind);
  await recordGameResult(w.d, w.eventId, w.actorId, { requestId: 'g2', expectedRevision: 2 }, { score: [1, 0], scorers: [{ signupId: w.ids[0], goals: 1 }] });
  w.d.now += 3_600_000;
  const done = await finishGameSession(w.d, w.eventId, w.actorId, { requestId: 'finish', expectedRevision: 3 }, w.ids);
  if (done.kind !== 'ok') throw new Error(done.kind);
  return first.protocol.games[0].id;
}

test('news before the match: signup, time, teams; a new time replaces the old wording', async () => {
  const w = await gameFixture(2);
  expect(await kinds(w)).toEqual(['scheduled', 'signup_open', 'teams_ready']);
  const before = (await feed(w)).find(p => p.kind === 'scheduled')!;
  expect(before.text).toContain('20:00');
  expect(before).toMatchObject({ eventId: w.eventId, eventDate: '2026-11-08', community: { id: w.community.id, title: w.community.title } });
  w.d.now += 1000;
  await scheduleEvent(w.d, w.eventId, { startTime: '21:30', durationHours: 2, place: 'Arena' });
  const after = (await feed(w)).filter(p => p.kind === 'scheduled');
  expect(after).toHaveLength(1);
  expect(after[0].text).toContain('21:30');
  expect(after[0].createdAt).toBe(w.d.now);
});

test('moving a match rewrites the dates in its pre-match news and keeps their order', async () => {
  const w = await gameFixture(2);
  w.d.now = Date.parse('2026-11-08T05:00:00Z');
  const before = await feed(w);
  expect(await moveEvent(w.d, w.eventId, '2026-11-15')).toBe('ok');
  const after = await feed(w);
  expect(after.map(p => [p.kind, p.createdAt, p.eventDate])).toEqual(before.map(p => [p.kind, p.createdAt, '2026-11-15']));
  for (const p of after) expect(p.text).not.toMatch(/8 ноября|воскресенье, 8/i);
  expect(after.find(p => p.kind === 'signup_open')!.text).toMatch(/15 ноября/);
  expect(after.find(p => p.kind === 'scheduled')!.text).toContain('20:00');
});

test('«состав собран» appears when the main squad fills and leaves with the first free place', async () => {
  const w = await gameFixture(2);
  const eventId = await createEvent(w.d, { communityId: w.community.id, date: '2026-11-20', comment: null, createdBy: w.actorId });
  const squad = [...w.people];
  while (squad.length < 10) squad.push(await seedUser(`Новый ${squad.length}`, { communityId: w.community.id }));
  for (const p of squad.slice(0, 9)) await joinEvent(w.d, eventId, p.id);
  const full = async () => (await w.d.db.select().from(feedPosts).where(eq(feedPosts.eventId, eventId))).filter(p => p.kind === 'squad_full');
  expect(await full()).toHaveLength(0);
  await joinEvent(w.d, eventId, squad[9].id);
  expect((await full())[0].text).toMatch(/10|основ|Мест/i);
  await leaveEvent(w.d, eventId, squad[9].id);
  expect(await full()).toHaveLength(0);
});

test('a cancelled match leaves the feed', async () => {
  const w = await gameFixture(2);
  expect(await cancelEvent(w.d, w.eventId)).toBe('ok');
  expect(await feed(w)).toEqual([]);
});

test('finishing replaces pre-match news with the stories of the match, winner first', async () => {
  const w = await gameFixture(2);
  await play(w);
  const posts = await feed(w);
  expect(posts[0]).toMatchObject({ kind: 'winner', teamColor: 'red', highlights: ['Красные'] });
  expect(posts.find(p => p.kind === 'hat_trick')).toMatchObject({ userId: w.people[0].id, highlights: ['Игрок 0'] });
  expect(posts.map(p => p.kind)).not.toEqual(expect.arrayContaining(['signup_open']));
  expect(posts.every(p => p.createdAt === (posts[0].createdAt))).toBe(true);
  // Every story remembers whom it names, for the following tab (domain/visibility.ts).
  const people = new Map((await w.d.db.select().from(feedPosts)).map(p => [p.kind, JSON.parse(p.peopleJson ?? 'null') as number[] | null]));
  expect(people.get('hat_trick')).toEqual([w.people[0].id]);
  expect(people.get('winner')).toEqual([]);
  // Finishing again with the same request changes nothing.
  await finishGameSession(w.d, w.eventId, w.actorId, { requestId: 'finish', expectedRevision: 3 }, w.ids);
  const text = (rows: typeof posts) => rows.map(p => `${p.kind}:${p.text}`);
  expect(text(await feed(w))).toEqual(text(posts));
});

test('a result corrected after the finish rewrites the stories', async () => {
  const w = await gameFixture(2);
  const gameId = await play(w);
  const revision = (await getEvent(w.d.db, w.eventId))!.gameRevision;
  const edited = await editGameResult(w.d, w.eventId, gameId, w.actorId, { requestId: 'fix', expectedRevision: revision }, { score: [0, 4], scorers: [{ signupId: w.ids[3], goals: 4 }] });
  expect(edited.kind).toBe('ok');
  const posts = await feed(w);
  expect(posts[0]).toMatchObject({ kind: 'winner', teamColor: 'blue' });
  expect(posts[0].highlights[0]).toBe('Синие');
  expect(posts.find(p => p.kind === 'hat_trick')).toMatchObject({ userId: w.people[3].id });
  expect(posts.filter(p => p.kind === 'winner')).toHaveLength(1);
});

test('the best-rated player is announced once voting closes, from published aggregates only', async () => {
  const w = await gameFixture(2);
  await play(w);
  const ev = (await getEvent(w.d.db, w.eventId))!;
  for (const voter of w.people.slice(1, 4)) {
    const scores = [{ userId: w.people[0].id, score: 9 }, { userId: w.people[4].id, score: 6 }];
    expect(await submitReview(w.d, ev, voter.id, { scores, gameScore: 8, skipped: false })).toBe('ok');
  }
  expect(await kinds(w)).not.toContain('top_rated');
  w.d.now += 73 * 3_600_000;
  const post = (await feed(w))[0];
  expect(post).toMatchObject({ kind: 'top_rated', userId: w.people[0].id, highlights: ['Игрок 0'] });
  expect(post.text).toContain('9,0');
  expect((await feed(w)).filter(p => p.kind === 'top_rated')).toHaveLength(1);
});

test('too few votes: nobody is announced', async () => {
  const w = await gameFixture(2);
  await play(w);
  const ev = (await getEvent(w.d.db, w.eventId))!;
  await submitReview(w.d, ev, w.people[1].id, { scores: [{ userId: w.people[0].id, score: 10 }], gameScore: 8, skipped: false });
  w.d.now += 73 * 3_600_000;
  expect(await kinds(w)).not.toContain('top_rated');
});

test('a player post carries the player with the Telegram photo; reactions survive a rewritten match', async () => {
  const w = await gameFixture(2);
  const gameId = await play(w);
  await w.d.db.update(users).set({ photoUrl: 'https://t.me/i/userpic/320/a.jpg' }).where(eq(users.id, w.people[0].id));
  const posts = await feed(w);
  expect(posts.find(p => p.kind === 'hat_trick')!.player).toEqual({ userId: w.people[0].id, name: 'Игрок 0', photoUrl: 'https://t.me/i/userpic/320/a.jpg' });
  expect(posts[0]).toMatchObject({ kind: 'winner', player: null, reactions: { fire: 0, good: 0, bad: 0 }, myReaction: null });
  const groups = [w.community.id];
  expect(await setFeedReaction(w.d, posts[0].id, w.actorId, groups, 'fire')).toEqual({ reactions: { fire: 1, good: 0, bad: 0 }, myReaction: 'fire' });
  expect(await setFeedReaction(w.d, posts[0].id, w.people[1].id, groups, 'fire')).toMatchObject({ reactions: { fire: 2 }, myReaction: 'fire' });
  // One reaction per person: another choice replaces the first.
  expect(await setFeedReaction(w.d, posts[0].id, w.actorId, groups, 'bad')).toEqual({ reactions: { fire: 1, good: 0, bad: 1 }, myReaction: 'bad' });
  expect(await setFeedReaction(w.d, posts[0].id, w.actorId, [w.community.id + 1], 'good')).toBeNull();
  const revision = (await getEvent(w.d.db, w.eventId))!.gameRevision;
  await editGameResult(w.d, w.eventId, gameId, w.actorId, { requestId: 'fix', expectedRevision: revision }, { score: [3, 0], scorers: [{ signupId: w.ids[0], goals: 2 }] });
  const rewritten = (await feed(w))[0];
  expect(rewritten.id).not.toBe(posts[0].id);
  expect(rewritten).toMatchObject({ kind: 'winner', reactions: { fire: 1, good: 0, bad: 1 }, myReaction: 'bad' });
  expect(await setFeedReaction(w.d, rewritten.id, w.actorId, groups, null)).toEqual({ reactions: { fire: 1, good: 0, bad: 0 }, myReaction: null });
});

test('a removed post stays removed when the match is rewritten', async () => {
  const w = await gameFixture(2);
  const gameId = await play(w);
  const winner = (await feed(w))[0];
  expect(await hideFeedPost(w.d, winner.id, w.actorId, [w.community.id], [w.community.id])).toBe('ok');
  expect(await kinds(w)).not.toContain('winner');
  const revision = (await getEvent(w.d.db, w.eventId))!.gameRevision;
  await editGameResult(w.d, w.eventId, gameId, w.actorId, { requestId: 'fix', expectedRevision: revision }, { score: [3, 0], scorers: [] });
  const after = await kinds(w);
  expect(after).not.toContain('winner');
  expect(after.length).toBeGreaterThan(0);
});

test('a match finished before the feed existed gets its stories on the next read, dated by the match', async () => {
  const w = await gameFixture(2);
  await play(w);
  const original = await feed(w);
  await w.d.db.delete(feedPosts).where(eq(feedPosts.eventId, w.eventId));
  w.d.now += 5 * 86_400_000;
  const restored = await feed(w);
  expect(restored.map(p => `${p.kind}:${p.text}`)).toEqual(original.map(p => `${p.kind}:${p.text}`));
  expect(restored.every(p => p.createdAt === original[0].createdAt)).toBe(true);
  // Nothing is written twice.
  const ids = restored.map(p => p.id);
  expect((await feed(w)).map(p => p.id)).toEqual(ids);
});

test('the ceremony is posted once after voting closes and replaces the best-rated post when an MVP exists', async () => {
  const w = await gameFixture(2);
  await play(w);
  const ev = (await getEvent(w.d.db, w.eventId))!;
  for (const voter of w.people.slice(1, 4)) {
    const scores = [{ userId: w.people[0].id, score: 9 }, { userId: w.people[4].id, score: 6 }];
    // The MVP ballot also names runners-up: the results carry contenders, the ceremony must not.
    expect(await submitReview(w.d, ev, voter.id, { scores, gameScore: 8, skipped: false, awards: { mvp: fullBallot(w, voter.id, w.people[0].id, w.people[4].id), goalkeeper: w.people[4].id } })).toBe('ok');
  }
  expect(await kinds(w)).not.toContain('ceremony');
  w.d.now += 73 * 3_600_000;
  const post = (await feed(w))[0];
  // The ceremony is posted by the match: the MVP is one of its heroes, not the author.
  expect(post).toMatchObject({ kind: 'ceremony', userId: null, player: null });
  expect(post.ceremony!.map(c => [c.award, c.userId, c.votes])).toEqual([['mvp', w.people[0].id, 3], ['goalkeeper', w.people[4].id, 3]]);
  expect(post.ceremony![0]).toMatchObject({ name: 'Игрок 0', photoUrl: null, stats: { goals: 3, games: 2, wins: 2, assists: 0 }, sharedWith: [] });
  expect(post.ceremony![0].text).toContain('Игрок 0');
  const [stored] = await w.d.db.select({ payloadJson: feedPosts.payloadJson }).from(feedPosts).where(eq(feedPosts.id, post.id));
  expect(stored.payloadJson).not.toContain('contenders');
  expect(post.ceremony!.some(c => 'contenders' in c)).toBe(false);
  const after = await kinds(w);
  expect(after.filter(k => k === 'ceremony')).toHaveLength(1);
  expect(after).not.toContain('top_rated');
  expect(after).not.toContain('awards');
  // A ceremony stored earlier with the MVP as author is still shown as the match's post.
  await w.d.db.update(feedPosts).set({ userId: w.people[0].id }).where(eq(feedPosts.id, post.id));
  expect((await feed(w)).find(p => p.id === post.id)).toMatchObject({ userId: null, player: null });
});

test('without an MVP the best-rated post still appears next to the ceremony', async () => {
  const w = await gameFixture(2);
  await play(w);
  const ev = (await getEvent(w.d.db, w.eventId))!;
  for (const voter of w.people.slice(1, 4)) {
    await submitReview(w.d, ev, voter.id, { scores: [{ userId: w.people[0].id, score: 9 }], gameScore: 8, skipped: false, awards: { defender: w.people[4].id } });
  }
  w.d.now += 73 * 3_600_000;
  const after = await kinds(w);
  expect(after).toContain('top_rated');
  expect(after).toContain('ceremony');
  expect((await feed(w)).find(p => p.kind === 'ceremony')).toMatchObject({ userId: null });
});

test('a match where no award reached two votes is not picked up for publishing again', async () => {
  const w = await gameFixture(2);
  await play(w);
  const ev = (await getEvent(w.d.db, w.eventId))!;
  // Three voters, three different defenders: votes exist, nobody wins. (A full MVP ballot from three voters always finds a winner.)
  for (const [i, voter] of w.people.slice(1, 4).entries()) {
    expect(await submitReview(w.d, ev, voter.id, { scores: [{ userId: w.people[0].id, score: 9 }], gameScore: 8, skipped: false, awards: { defender: w.people[[0, 4, 1][i]].id } })).toBe('ok');
  }
  w.d.now += 73 * 3_600_000;
  expect(await awardsToPublish(w.d, [w.community.id])).toEqual([]);
  expect(await kinds(w)).not.toContain('ceremony');
  expect(await kinds(w)).toContain('top_rated');
});

test('a match with a winner is picked up once and leaves the queue after its post is written', async () => {
  const w = await gameFixture(2);
  await play(w);
  const ev = (await getEvent(w.d.db, w.eventId))!;
  for (const voter of w.people.slice(1, 3)) {
    await submitReview(w.d, ev, voter.id, { scores: [{ userId: w.people[0].id, score: 9 }], gameScore: 8, skipped: false, awards: { defender: w.people[4].id } });
  }
  w.d.now += 73 * 3_600_000;
  expect((await awardsToPublish(w.d, [w.community.id])).map(r => r.eventId)).toEqual([w.eventId]);
  expect(await kinds(w)).toContain('ceremony');
  expect(await awardsToPublish(w.d, [w.community.id])).toEqual([]);
});

test('a match that already has an old awards post never gets a ceremony', async () => {
  const w = await gameFixture(2);
  await play(w);
  const ev = (await getEvent(w.d.db, w.eventId))!;
  for (const voter of w.people.slice(1, 4)) {
    expect(await submitReview(w.d, ev, voter.id, { scores: [{ userId: w.people[0].id, score: 9 }], gameScore: 8, skipped: false, awards: { mvp: fullBallot(w, voter.id, w.people[0].id) } })).toBe('ok');
  }
  await w.d.db.insert(feedPosts).values({ communityId: w.community.id, eventId: w.eventId, kind: 'awards', slot: 'awards', variant: 0, position: 0, text: 'MVP матча: Игрок 0.', createdAt: w.d.now });
  w.d.now += 73 * 3_600_000;
  expect(await awardsToPublish(w.d, [w.community.id])).toEqual([]);
  const after = await kinds(w);
  expect(after).not.toContain('ceremony');
  expect(after).not.toContain('top_rated');
});

test('the ceremony survives a correction of the match result unchanged', async () => {
  const w = await gameFixture(2);
  const gameId = await play(w);
  const ev = (await getEvent(w.d.db, w.eventId))!;
  for (const voter of w.people.slice(1, 3)) {
    expect(await submitReview(w.d, ev, voter.id, { scores: [{ userId: w.people[0].id, score: 9 }], gameScore: 8, skipped: false, awards: { mvp: fullBallot(w, voter.id, w.people[0].id) } })).toBe('ok');
  }
  w.d.now += 73 * 3_600_000;
  const before = (await feed(w)).find(p => p.kind === 'ceremony')!;
  const revision = (await getEvent(w.d.db, w.eventId))!.gameRevision;
  expect((await editGameResult(w.d, w.eventId, gameId, w.actorId, { requestId: 'fix', expectedRevision: revision }, { score: [0, 4], scorers: [{ signupId: w.ids[3], goals: 4 }] })).kind).toBe('ok');
  const after = (await feed(w)).find(p => p.kind === 'ceremony')!;
  expect(after.id).toBe(before.id);
  expect(after.ceremony).toEqual(before.ceremony);
});

test('a failure while publishing awards does not take the best-rated post with it', async () => {
  const w = await gameFixture(2);
  await play(w);
  const ev = (await getEvent(w.d.db, w.eventId))!;
  for (const voter of w.people.slice(1, 4)) {
    await submitReview(w.d, ev, voter.id, { scores: [{ userId: w.people[0].id, score: 9 }], gameScore: 8, skipped: false });
  }
  w.d.now += 73 * 3_600_000;
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
  await env.DB.prepare('ALTER TABLE award_votes RENAME TO award_votes_away').run();
  try { expect(await kinds(w)).toContain('top_rated'); }
  finally { await env.DB.prepare('ALTER TABLE award_votes_away RENAME TO award_votes').run(); quiet.mockRestore(); }
});

test('a feed whose ceremonies name more than a hundred people still loads', async () => {
  const w = await gameFixture(2);
  const winners = [];
  for (let i = 0; i < 110; i++) winners.push(await seedUser(`Победитель ${i}`, { communityId: w.community.id }));
  const cards = winners.map(u => ({ award: 'mvp', userId: u.id, title: 'Человек матча', text: 'Текст.', votes: 2, stats: null, sharedWith: [] }));
  await w.d.db.insert(feedPosts).values({ communityId: w.community.id, eventId: w.eventId, kind: 'ceremony', slot: 'ceremony', variant: 0, position: 0,
    text: 'Церемония.', createdAt: w.d.now, payloadJson: JSON.stringify(cards) });
  const post = (await feed(w)).find(p => p.kind === 'ceremony')!;
  expect(post.ceremony).toHaveLength(110);
  expect(post.ceremony![109].name).toBe('Победитель 109');
});
