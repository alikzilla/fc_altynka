import { calculatePlayerRating } from '@altynka/core';
import { env } from 'cloudflare:test';
import { getDb } from '../../src/db/client';
import { awardsByEvent } from '../../src/domain/awards';
import { matchReview, playerProfile, playerRatings } from '../../src/domain/ratings';
import { recordingD1, touching } from '../fakes/recordingD1';
import { db as testDb, seedCommunity, seedUser } from '../helpers';
import { HOUR, NOW, reviewedMatch, vote } from './awardsFixture';

const totals = async (eventId: number) => (await env.DB.prepare(
  'SELECT user_id AS userId, total, votes FROM match_scores WHERE event_id = ? ORDER BY user_id').bind(eventId).all()).results;

async function squad(size: number) {
  const c = await seedCommunity();
  const people = await Promise.all(Array.from({ length: size }, (_, i) => seedUser(`Игрок ${i + 1}`, { communityId: c.id })));
  return { c, ids: people.map(p => p.id) };
}

describe('match_scores', () => {
  it('every rating adds to the total and the count of its recipient in that match', async () => {
    const { c, ids: [a, b, d] } = await squad(3);
    const ev = await reviewedMatch(c.id, [a, b, d]);
    await vote(ev.id, a, { [b]: 7, [d]: 4 });
    await vote(ev.id, d, { [b]: 9 });
    expect(await totals(ev.id)).toEqual([{ userId: b, total: 16, votes: 2 }, { userId: d, total: 4, votes: 1 }]);
  });

  it('keeps matches apart', async () => {
    const { c, ids: [a, b] } = await squad(2);
    const first = await reviewedMatch(c.id, [a, b]);
    const second = await reviewedMatch(c.id, [a, b]);
    await vote(first.id, a, { [b]: 6 });
    await vote(second.id, a, { [b]: 10 });
    expect(await totals(first.id)).toEqual([{ userId: b, total: 6, votes: 1 }]);
    expect(await totals(second.id)).toEqual([{ userId: b, total: 10, votes: 1 }]);
  });
});

describe('reads that must not walk every vote', () => {
  it('ratings and award winners read the per-match totals, never player_votes', async () => {
    const { c, ids } = await squad(4);
    const [a, b, d, e] = ids;
    const ev = await reviewedMatch(c.id, ids, { closesAt: NOW - HOUR });
    for (const voter of [a, d, e]) await vote(ev.id, voter, { [b]: 8 }, { mvp: b });
    const rec = recordingD1();
    const db = getDb(rec.d1);
    const ratings = await playerRatings(db, ids, NOW);
    const awards = await awardsByEvent(db, [ev.id]);
    expect(touching(rec.statements, 'player_votes')).toEqual([]);
    expect(ratings.get(b)!.rating.matchesCount).toBe(1);
    expect(awards.get(ev.id)?.mvp?.winners).toEqual([b]);
  });
});

describe('match score without the lowest and the highest rating', () => {
  async function rated() {
    const { c, ids } = await squad(7);
    const [a, b, d, e, f, g] = ids;
    const ev = await reviewedMatch(c.id, ids, { closesAt: NOW - HOUR });
    // b: 2, 7, 8, 9, 10 -> 8 (plain mean 7.2); d: 1, 9, 9 -> 9 (plain mean 6.3).
    await vote(ev.id, a, { [b]: 2, [d]: 1 }, { forward: b });
    await vote(ev.id, d, { [b]: 7 });
    await vote(ev.id, e, { [b]: 8, [d]: 9 }, { forward: d });
    await vote(ev.id, f, { [b]: 9, [d]: 9 }, { forward: b });
    await vote(ev.id, g, { [b]: 10 }, { forward: d });
    return { ev, ids, b, d };
  }

  it('the trigger keeps the lowest and the highest rating next to the total', async () => {
    const { ev, b, d } = await rated();
    const rows = (await env.DB.prepare('SELECT user_id AS userId, total, votes, min_score AS min, max_score AS max FROM match_scores WHERE event_id = ? ORDER BY user_id')
      .bind(ev.id).all()).results;
    expect(rows).toEqual([{ userId: b, total: 36, votes: 5, min: 2, max: 10 }, { userId: d, total: 19, votes: 3, min: 1, max: 9 }]);
  });

  it('the review results, the profile history and the rating use the trimmed average', async () => {
    const { ev, b, d } = await rated();
    const review = await matchReview(testDb(), ev, b, false, NOW);
    expect(Object.fromEntries(review.participants.filter(p => p.score !== null).map(p => [p.userId, p.score]))).toEqual({ [b]: 8, [d]: 9 });
    const profile = await playerProfile(testDb(), b, b, NOW);
    expect(profile!.history.map(h => h.score)).toEqual([8]);
    const rating = (await playerRatings(testDb(), [b], NOW)).get(b)!.rating;
    expect(rating.matchesCount).toBe(1);
    expect(rating.value).toBe(calculatePlayerRating(rating.initial, [{ eventId: ev.id, completedAt: 1, score: 8, votes: 5 }]));
  });

  it('the award tie-break compares the trimmed averages', async () => {
    const { ev, d } = await rated();
    const awards = await awardsByEvent(testDb(), [ev.id]);
    expect(awards.get(ev.id)?.forward?.winners).toEqual([d]);
  });
});
