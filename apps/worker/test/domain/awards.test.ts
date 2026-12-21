import type { ReviewInput } from '@altynka/core';
import { createScheduledController, env } from 'cloudflare:test';
import worker from '../../src/index';
import { and, eq } from 'drizzle-orm';
import { communities, events, memberships, reviewSubmissions } from '../../src/db/schema';
import { playerAwardCounts, refreshCrowns, reigningMvps } from '../../src/domain/awards';
import { getDb } from '../../src/db/client';
import { recordingD1, touching } from '../fakes/recordingD1';
import { playerGameStatistics } from '../../src/domain/playerStatistics';
import { closeReview, matchReview, submitReview } from '../../src/domain/ratings';
import { FakeSync } from '../fakes/fakeSync';
import { db, seedCommunity, seedUser } from '../helpers';
import { HOUR, NOW, reviewedMatch, vote } from './awardsFixture';

const deps = (now = NOW) => ({ db: db(), now, sync: new FakeSync() });
const rate = (userId: number, awards?: ReviewInput['awards']): ReviewInput => ({ scores: [{ userId, score: 8 }], gameScore: null, skipped: false, ...(awards ? { awards } : {}) });

async function trio() {
  const c = await seedCommunity();
  const [a, b, d] = await Promise.all(['Первый', 'Второй', 'Третий'].map(n => seedUser(n, { communityId: c.id })));
  const names = { [a.id]: 'Первый', [b.id]: 'Второй', [d.id]: 'Третий' };
  return { c, a, b, d, names };
}
const awardRows = async (authorId: number) => (await env.DB.prepare('SELECT award, recipient_id AS r FROM award_votes WHERE author_id = ? ORDER BY award, place').bind(authorId).all()).results;

describe('award_votes table', () => {
  it('a submission with awards writes one award_votes row per pick', async () => {
    const w = await trio();
    const ev = await reviewedMatch(w.c.id, [w.a.id, w.b.id, w.d.id]);
    await vote(ev.id, w.a.id, { [w.b.id]: 8 }, { mvp: w.b.id, defender: w.d.id });
    expect(await awardRows(w.a.id)).toEqual([{ award: 'defender', r: w.d.id }, { award: 'mvp', r: w.b.id }]);
  });
  it('a submission without awards writes no award_votes rows', async () => {
    const w = await trio();
    const ev = await reviewedMatch(w.c.id, [w.a.id, w.b.id, w.d.id]);
    await vote(ev.id, w.a.id, { [w.b.id]: 8 });
    expect(await awardRows(w.a.id)).toEqual([]);
  });
  it('the database rejects a self vote and an unknown award', async () => {
    const w = await trio();
    const ev = await reviewedMatch(w.c.id, [w.a.id, w.b.id, w.d.id]);
    await expect(vote(ev.id, w.a.id, { [w.b.id]: 8 }, { mvp: w.a.id })).rejects.toThrow();
    await expect(vote(ev.id, w.a.id, { [w.b.id]: 8 }, { captain: w.b.id })).rejects.toThrow();
    expect(await db().$count(reviewSubmissions)).toBe(0);
  });
});

describe('MVP ballot', () => {
  async function five() {
    const c = await seedCommunity();
    const u = await Promise.all([1, 2, 3, 4, 5].map(i => seedUser(`P${i}`, { communityId: c.id })));
    return { c, ids: u.map(x => x.id) };
  }
  const ballotRows = async (authorId: number) => (await env.DB.prepare(
    "SELECT place, recipient_id AS r FROM award_votes WHERE author_id = ? AND award = 'mvp' ORDER BY place").bind(authorId).all()).results;
  it('a ballot writes one row per place, in order', async () => {
    const { c, ids: [a, b, d, e] } = await five();
    const ev = await reviewedMatch(c.id, [a, b, d, e]);
    await vote(ev.id, a, { [b]: 8 }, { mvp: [d, b, e], defender: b });
    expect(await ballotRows(a)).toEqual([{ place: 1, r: d }, { place: 2, r: b }, { place: 3, r: e }]);
    expect((await env.DB.prepare("SELECT place FROM award_votes WHERE author_id = ? AND award = 'defender'").bind(a).first())).toEqual({ place: 1 });
  });
  it('the database rejects a ballot naming a player twice or with four places', async () => {
    const { c, ids: [a, b, d, e, f] } = await five();
    const ev = await reviewedMatch(c.id, [a, b, d, e, f]);
    await expect(vote(ev.id, a, { [b]: 8 }, { mvp: [b, b] })).rejects.toThrow();
    await expect(vote(ev.id, a, { [b]: 8 }, { mvp: [b, d, e, f] })).rejects.toThrow();
    await expect(vote(ev.id, a, { [b]: 8 }, { forward: [b, d] as never })).rejects.toThrow();
    expect(await db().$count(reviewSubmissions)).toBe(0);
  });
  it('the domain accepts a full ballot and rejects a part-filled one, repeats, self and a fourth place', async () => {
    const { c, ids: [a, b, d, e, f] } = await five();
    const ev = await reviewedMatch(c.id, [a, b, d, e, f]);
    expect(await submitReview(deps(), ev, b, rate(a, { mvp: [a, a, d] }))).toBe('invalid');
    expect(await submitReview(deps(), ev, b, rate(a, { mvp: [a, b, d] }))).toBe('invalid');
    expect(await submitReview(deps(), ev, b, rate(a, { mvp: [a, d, e, f] }))).toBe('invalid');
    // Four candidates: one or two places are not a ballot.
    expect(await submitReview(deps(), ev, b, rate(a, { mvp: d }))).toBe('invalid');
    expect(await submitReview(deps(), ev, b, rate(a, { mvp: [d, e] }))).toBe('invalid');
    expect(await db().$count(reviewSubmissions)).toBe(0);
    expect(await submitReview(deps(), ev, b, rate(a, { mvp: [d, e, f] }))).toBe('ok');
    expect(await ballotRows(b)).toEqual([{ place: 1, r: d }, { place: 2, r: e }, { place: 3, r: f }]);
  });
  it('with fewer than three candidates the ballot names all of them, and one pick is stored as a number', async () => {
    const { c, ids: [a, b, d] } = await five();
    const pair = await reviewedMatch(c.id, [a, b]);
    expect(await submitReview(deps(), pair, a, rate(b, { mvp: [b] }))).toBe('ok');
    expect(await submitReview(deps(), pair, a, rate(b, { mvp: b }))).toBe('ok');
    const [row] = await db().select().from(reviewSubmissions).where(eq(reviewSubmissions.userId, a));
    expect(JSON.parse(row.payloadJson).awards).toEqual({ mvp: b });
    const trioMatch = await reviewedMatch(c.id, [a, b, d]);
    expect(await submitReview(deps(), trioMatch, a, rate(b, { mvp: [b] }))).toBe('invalid');
    expect(await submitReview(deps(), trioMatch, a, rate(b, { mvp: [d, b] }))).toBe('ok');
  });
  it('a part-filled ballot saved before the rule still counts and its retry is accepted', async () => {
    const { c, ids: [a, b, d, e] } = await five();
    const ev = await reviewedMatch(c.id, [a, b, d, e]);
    await vote(ev.id, a, { [b]: 8 }, { mvp: b });
    expect(await submitReview(deps(), ev, a, rate(b, { mvp: b }))).toBe('ok');
    expect(await ballotRows(a)).toEqual([{ place: 1, r: b }]);
  });
  it('the player ranked high on more ballots beats the one ranked first on fewer', async () => {
    const { c, ids: [a, b, d, e, f] } = await five();
    const ev = await reviewedMatch(c.id, [a, b, d, e, f], { names: { [a]: 'P1', [b]: 'P2', [d]: 'P3', [e]: 'P4', [f]: 'P5' } });
    // b: first on two ballots = 30. d: second on three ballots = 36. f: third on two = 20.
    expect(await submitReview(deps(), ev, a, rate(b, { mvp: [b, d, f] }))).toBe('ok');
    expect(await submitReview(deps(), ev, e, rate(b, { mvp: [b, d, f] }))).toBe('ok');
    expect(await submitReview(deps(), ev, f, rate(b, { mvp: [e, d, a] }))).toBe('ok');
    const closed = await matchReview(db(), ev, a, false, NOW + HOUR);
    // The two runners-up come with names and points, but not with how many named them.
    expect(closed.awards?.mvp).toEqual({ winners: [{ userId: d, name: 'P3', photoUrl: null }], votes: 3, points: 36,
      contenders: [{ userId: b, name: 'P2', photoUrl: null, points: 30, place: 2 }, { userId: f, name: 'P5', photoUrl: null, points: 20, place: 3 }] });
    expect((await matchReview(db(), ev, a, false, NOW)).awards).toBeNull();
  });
});

describe('award picks in the review', () => {
  it('accepts picks, rejects a self pick and a non-participant', async () => {
    const w = await trio();
    const ev = await reviewedMatch(w.c.id, [w.a.id, w.b.id, w.d.id]);
    // Two candidates besides the voter: the ballot names both.
    expect(await submitReview(deps(), ev, w.a.id, rate(w.b.id, { mvp: w.b.id }))).toBe('invalid');
    expect(await submitReview(deps(), ev, w.a.id, rate(w.b.id, { mvp: [w.b.id, w.d.id], forward: w.d.id }))).toBe('ok');
    expect(await submitReview(deps(), ev, w.b.id, rate(w.a.id, { mvp: [w.b.id, w.a.id] }))).toBe('invalid');
    expect(await submitReview(deps(), ev, w.d.id, rate(w.a.id, { forward: 999 }))).toBe('invalid');
    expect(await awardRows(w.a.id)).toEqual([{ award: 'forward', r: w.d.id }, { award: 'mvp', r: w.b.id }, { award: 'mvp', r: w.d.id }]);
  });
  it('a retry with the same picks in another key order is ok, different picks conflict', async () => {
    const w = await trio();
    const ev = await reviewedMatch(w.c.id, [w.a.id, w.b.id, w.d.id]);
    expect(await submitReview(deps(), ev, w.a.id, rate(w.b.id, { mvp: [w.b.id, w.d.id], goalkeeper: w.d.id }))).toBe('ok');
    expect(await submitReview(deps(), ev, w.a.id, rate(w.b.id, { goalkeeper: w.d.id, mvp: [w.b.id, w.d.id] }))).toBe('ok');
    expect(await submitReview(deps(), ev, w.a.id, rate(w.b.id, { mvp: [w.d.id, w.b.id] }))).toBe('conflict');
  });
  it('a submission without awards stores the pre-release payload string', async () => {
    const w = await trio();
    const ev = await reviewedMatch(w.c.id, [w.a.id, w.b.id, w.d.id]);
    await submitReview(deps(), ev, w.a.id, { ...rate(w.b.id), awards: {} });
    const [row] = await db().select().from(reviewSubmissions);
    expect(row.payloadJson).toBe(JSON.stringify({ scores: [{ userId: w.b.id, score: 8 }], gameScore: null, skipped: false }));
  });
  it('hides awards while voting is open and shows winners with names after it closes', async () => {
    const w = await trio();
    const ev = await reviewedMatch(w.c.id, [w.a.id, w.b.id, w.d.id], { names: w.names });
    expect(await submitReview(deps(), ev, w.a.id, rate(w.b.id, { mvp: [w.b.id, w.d.id], defender: w.d.id }))).toBe('ok');
    expect(await submitReview(deps(), ev, w.d.id, rate(w.b.id, { mvp: [w.b.id, w.a.id] }))).toBe('ok');
    expect((await matchReview(db(), ev, w.a.id, false, NOW)).awards).toBeNull();
    const closed = await matchReview(db(), ev, w.a.id, false, NOW + HOUR);
    expect(closed.state).toBe('closed');
    expect(closed.awards?.mvp).toMatchObject({ winners: [{ userId: w.b.id, name: 'Второй', photoUrl: null }], votes: 2, points: 30 });
    expect(closed.awards?.defender).toBeNull();
  });
  it('the tie between two players goes to the one rated higher in this match', async () => {
    const c = await seedCommunity();
    const u = await Promise.all([1, 2, 3, 4, 5].map(i => seedUser(`P${i}`, { communityId: c.id })));
    const [a, b, d, e, f] = u.map(x => x.id);
    const ev = await reviewedMatch(c.id, [a, b, d, e, f]);
    await vote(ev.id, a, { [b]: 6, [d]: 9 }, { mvp: b });
    await vote(ev.id, e, { [b]: 6 }, { mvp: b });
    await vote(ev.id, b, { [d]: 9 }, { mvp: d });
    await vote(ev.id, f, { [d]: 9 }, { mvp: d });
    const closed = await matchReview(db(), ev, a, false, NOW + HOUR);
    expect(closed.awards?.mvp?.winners.map(x => x.userId)).toEqual([d]);
  });
  it('awards is null after close when nobody picked anything', async () => {
    const w = await trio();
    const ev = await reviewedMatch(w.c.id, [w.a.id, w.b.id, w.d.id]);
    await submitReview(deps(), ev, w.a.id, rate(w.b.id));
    expect((await matchReview(db(), ev, w.a.id, false, NOW + HOUR)).awards).toBeNull();
  });
});

describe('award totals of a player', () => {
  /** Match A: b is MVP and shares defender with d. Match B: b is MVP again. Both closed at NOW. */
  async function season() {
    const w = await trio();
    const e = await seedUser('Четвёртый', { communityId: w.c.id });
    const ids = [w.a.id, w.b.id, w.d.id, e.id];
    const evA = await reviewedMatch(w.c.id, ids, { date: '2026-11-07', closesAt: NOW - 2 * HOUR });
    await vote(evA.id, w.a.id, { [w.b.id]: 8 }, { mvp: w.b.id, defender: w.b.id });
    await vote(evA.id, e.id, { [w.b.id]: 8, [w.d.id]: 8 }, { mvp: w.b.id, defender: w.d.id });
    await vote(evA.id, w.b.id, { [w.d.id]: 8 }, { defender: w.d.id });
    await vote(evA.id, w.d.id, { [w.b.id]: 8 }, { defender: w.b.id, forward: w.a.id });
    const evB = await reviewedMatch(w.c.id, ids, { date: '2026-11-10', closesAt: NOW - HOUR });
    await vote(evB.id, w.a.id, { [w.b.id]: 8 }, { mvp: w.b.id });
    await vote(evB.id, w.d.id, { [w.b.id]: 8 }, { mvp: w.b.id });
    return { ...w, e, evA, evB };
  }
  it("counts a player's awards across closed matches, including a shared one", async () => {
    const w = await season();
    expect(await playerAwardCounts(db(), w.b.id, w.b.id, NOW)).toEqual({ mvp: 2, forward: 0, midfielder: 0, defender: 1, goalkeeper: 0 });
    expect(await playerAwardCounts(db(), w.d.id, w.d.id, NOW)).toEqual({ mvp: 0, forward: 0, midfielder: 0, defender: 1, goalkeeper: 0 });
    expect(await playerAwardCounts(db(), w.a.id, w.a.id, NOW)).toEqual({ mvp: 0, forward: 0, midfielder: 0, defender: 0, goalkeeper: 0 });
  });
  it('ignores a match that is still open', async () => {
    const w = await season();
    expect((await playerAwardCounts(db(), w.b.id, w.b.id, NOW - 90 * 60_000)).mvp).toBe(1);
  });
  it('ignores a cancelled match', async () => {
    const w = await season();
    await db().update(events).set({ status: 'cancelled' }).where(eq(events.id, w.evB.id));
    expect((await playerAwardCounts(db(), w.b.id, w.b.id, NOW)).mvp).toBe(1);
  });
  it('a peer sees only awards from groups shared with the player', async () => {
    const w = await season();
    const [other] = await db().insert(communities).values({ tgChatId: -777, title: 'Другая' }).returning();
    const stranger = await seedUser('Чужой', { communityId: other.id });
    const mate = await seedUser('Сосед', { communityId: other.id });
    await db().insert(memberships).values({ communityId: other.id, userId: w.b.id, checkedAt: 1 });
    const evC = await reviewedMatch(other.id, [w.b.id, stranger.id, mate.id], { closesAt: NOW - HOUR });
    await vote(evC.id, stranger.id, { [w.b.id]: 8 }, { goalkeeper: w.b.id });
    await vote(evC.id, mate.id, { [w.b.id]: 8 }, { goalkeeper: w.b.id });
    expect(await playerAwardCounts(db(), w.b.id, w.b.id, NOW)).toMatchObject({ mvp: 2, goalkeeper: 1 });
    expect(await playerAwardCounts(db(), w.b.id, w.a.id, NOW)).toMatchObject({ mvp: 2, goalkeeper: 0 });
    expect(await playerAwardCounts(db(), w.b.id, stranger.id, NOW)).toMatchObject({ mvp: 0, goalkeeper: 1 });
  });
  it('profile statistics carry award totals even without recorded games', async () => {
    const w = await season();
    expect((await playerGameStatistics(db(), w.b.id, w.b.id, NOW)).statistics).toMatchObject({ meetings: 0, mvps: 2, positionAwards: 1 });
  });
});

describe('closing a vote early', () => {
  it('wakes the match sync once, so the congratulation is not left waiting for the original deadline', async () => {
    const w = await trio();
    const ev = await reviewedMatch(w.c.id, [w.a.id, w.b.id, w.d.id]);
    const d = deps();
    expect(await closeReview(d, ev.id)).toBe(true);
    expect(d.sync.calls).toEqual([{ eventId: ev.id, req: { parts: [], review: true } }]);
    expect(await closeReview(d, ev.id)).toBe(true);
    expect(d.sync.calls).toHaveLength(1);
  });
  it('a failed wake neither fails the saved answer nor keeps the vote open', async () => {
    const w = await trio();
    const ev = await reviewedMatch(w.c.id, [w.a.id, w.b.id]);
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const d = { ...deps(), sync: { request: async () => { throw new Error('do down'); } } };
    try {
      expect(await closeReview(d, ev.id)).toBe(true);
      expect(quiet).toHaveBeenCalled();
    } finally { quiet.mockRestore(); }
  });
  it('an incomplete vote that stays open wakes nothing', async () => {
    const w = await trio();
    const ev = await reviewedMatch(w.c.id, [w.a.id, w.b.id, w.d.id]);
    const d = deps();
    expect(await closeReview(d, ev.id, true)).toBe(false);
    expect(d.sync.calls).toEqual([]);
  });
});

describe('reigning MVP', () => {
  const closedMatch = async (w: Awaited<ReturnType<typeof trio>>, closesAt: number) =>
    reviewedMatch(w.c.id, [w.a.id, w.b.id, w.d.id], { closesAt, names: w.names });
  it('the crown belongs to the MVP of the latest closed match and passes on', async () => {
    const w = await trio();
    const first = await closedMatch(w, NOW - 10 * HOUR);
    await vote(first.id, w.b.id, { [w.a.id]: 8 }, { mvp: w.a.id }); await vote(first.id, w.d.id, { [w.a.id]: 8 }, { mvp: w.a.id });
    expect((await reigningMvps(db(), [w.c.id], NOW)).get(w.c.id)).toEqual([w.a.id]);
    const second = await closedMatch(w, NOW - HOUR);
    await vote(second.id, w.a.id, { [w.b.id]: 8 }, { mvp: w.b.id }); await vote(second.id, w.d.id, { [w.b.id]: 8 }, { mvp: w.b.id });
    expect((await reigningMvps(db(), [w.c.id], NOW)).get(w.c.id)).toEqual([w.b.id]);
  });
  it('a later match without an MVP leaves the crown where it was', async () => {
    const w = await trio();
    const first = await closedMatch(w, NOW - 10 * HOUR);
    await vote(first.id, w.b.id, { [w.a.id]: 8 }, { mvp: w.a.id }); await vote(first.id, w.d.id, { [w.a.id]: 8 }, { mvp: w.a.id });
    const second = await closedMatch(w, NOW - HOUR);
    await vote(second.id, w.a.id, { [w.b.id]: 8 }, { defender: w.b.id }); await vote(second.id, w.d.id, { [w.b.id]: 8 }, { defender: w.b.id, mvp: w.a.id });
    expect((await reigningMvps(db(), [w.c.id], NOW)).get(w.c.id)).toEqual([w.a.id]);
  });
  it('an open vote and a cancelled match do not move the crown', async () => {
    const w = await trio();
    const first = await closedMatch(w, NOW - 10 * HOUR);
    await vote(first.id, w.b.id, { [w.a.id]: 8 }, { mvp: w.a.id }); await vote(first.id, w.d.id, { [w.a.id]: 8 }, { mvp: w.a.id });
    const open = await closedMatch(w, NOW + HOUR);
    await vote(open.id, w.a.id, { [w.b.id]: 8 }, { mvp: w.b.id }); await vote(open.id, w.d.id, { [w.b.id]: 8 }, { mvp: w.b.id });
    const cancelled = await closedMatch(w, NOW - HOUR);
    await vote(cancelled.id, w.a.id, { [w.d.id]: 8 }, { mvp: w.d.id }); await vote(cancelled.id, w.b.id, { [w.d.id]: 8 }, { mvp: w.d.id });
    await db().update(events).set({ status: 'cancelled' }).where(eq(events.id, cancelled.id));
    expect((await reigningMvps(db(), [w.c.id], NOW)).get(w.c.id)).toEqual([w.a.id]);
  });
  it('a shared MVP crowns both; a group without awards has no entry', async () => {
    const w = await trio();
    const [other] = await db().insert(communities).values({ tgChatId: -100777, title: 'Другая' }).returning();
    const [e, f] = await Promise.all(['Четвёртый', 'Пятый'].map(n => seedUser(n, { communityId: w.c.id })));
    const ev = await reviewedMatch(w.c.id, [w.a.id, w.b.id, w.d.id, e.id, f.id], { closesAt: NOW - HOUR });
    // По два голоса и одинаковая средняя: награду делят двое.
    await vote(ev.id, w.d.id, { [w.a.id]: 8 }, { mvp: w.a.id }); await vote(ev.id, e.id, { [w.a.id]: 8 }, { mvp: w.a.id });
    await vote(ev.id, f.id, { [w.b.id]: 8 }, { mvp: w.b.id }); await vote(ev.id, w.a.id, { [w.b.id]: 8 }, { mvp: w.b.id });
    const crowns = await reigningMvps(db(), [w.c.id, other.id], NOW);
    expect(crowns.get(w.c.id)).toEqual([w.a.id, w.b.id].sort((x, y) => x - y));
    expect(crowns.has(other.id)).toBe(false);
  });
});

describe('crown flag', () => {
  const crowned = async (communityId: number) => (await db().select({ userId: memberships.userId }).from(memberships)
    .where(and(eq(memberships.communityId, communityId), eq(memberships.reigningMvp, true)))).map(r => r.userId);
  const mvpMatch = async (w: Awaited<ReturnType<typeof trio>>, closesAt: number, mvp: number) => {
    const ev = await reviewedMatch(w.c.id, [w.a.id, w.b.id, w.d.id], { closesAt, names: w.names });
    for (const voter of [w.a.id, w.b.id, w.d.id].filter(id => id !== mvp)) await vote(ev.id, voter, { [mvp]: 8 }, { mvp });
    return ev;
  };

  it('a closed vote crowns its MVP in the group and the next one passes the crown on', async () => {
    const w = await trio();
    await mvpMatch(w, NOW - 10 * HOUR, w.a.id);
    await refreshCrowns(db(), NOW);
    expect(await crowned(w.c.id)).toEqual([w.a.id]);
    await mvpMatch(w, NOW - HOUR, w.b.id);
    await refreshCrowns(db(), NOW);
    expect(await crowned(w.c.id)).toEqual([w.b.id]);
  });

  it('a vote that is still open changes nothing until it closes', async () => {
    const w = await trio();
    await mvpMatch(w, NOW - 10 * HOUR, w.a.id);
    await mvpMatch(w, NOW + HOUR, w.b.id);
    await refreshCrowns(db(), NOW);
    expect(await crowned(w.c.id)).toEqual([w.a.id]);
    await refreshCrowns(db(), NOW + 2 * HOUR);
    expect(await crowned(w.c.id)).toEqual([w.b.id]);
  });

  it('without a newly closed vote the crown is not worked out again', async () => {
    const w = await trio();
    await mvpMatch(w, NOW - HOUR, w.a.id);
    await refreshCrowns(db(), NOW);
    const rec = recordingD1();
    await refreshCrowns(getDb(rec.d1), NOW + HOUR);
    expect(touching(rec.statements, 'award_votes')).toEqual([]);
    expect(touching(rec.statements, 'match_scores')).toEqual([]);
  });

  it('the cron crowns the MVP of a vote that closed by its deadline', async () => {
    const w = await trio();
    await mvpMatch(w, NOW - HOUR, w.b.id);
    await worker.scheduled(createScheduledController({ cron: '*/5 * * * *' }), env);
    expect(await crowned(w.c.id)).toEqual([w.b.id]);
  });

  it('the first run after the release crowns every group, however many there are', async () => {
    const groups = [];
    for (let i = 0; i < 100; i++) {
      const [group] = await db().insert(communities).values({ tgChatId: -200000 - i, title: `Группа ${i}` }).returning();
      const [a, b, d] = await Promise.all([1, 2, 3].map(n => seedUser(`И${i}-${n}`, { communityId: group.id })));
      groups.push({ c: group, a, b, d, names: {} });
    }
    for (const w of groups) await mvpMatch(w, NOW - HOUR, w.a.id);
    await refreshCrowns(db(), NOW);
    expect(await crowned(groups[99].c.id)).toEqual([groups[99].a.id]);
    // Seeding 100 groups takes 5–9 s on a CI runner; the default 5 s limit made it flaky.
  }, 30_000);

  it('closing a vote early crowns its MVP at once', async () => {
    const w = await trio();
    const ev = await mvpMatch(w, NOW + HOUR, w.d.id);
    expect(await closeReview(deps(), ev.id)).toBe(true);
    expect(await crowned(w.c.id)).toEqual([w.d.id]);
  });
});
