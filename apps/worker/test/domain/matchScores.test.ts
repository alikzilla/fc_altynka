import { env } from 'cloudflare:test';
import { getDb } from '../../src/db/client';
import { awardsByEvent } from '../../src/domain/awards';
import { playerRatings } from '../../src/domain/ratings';
import { recordingD1, touching } from '../fakes/recordingD1';
import { seedCommunity, seedUser } from '../helpers';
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
