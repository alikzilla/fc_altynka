import { eq } from 'drizzle-orm';
import type { GameLive, GoalRuns } from '@altynka/core';
import { events } from '../../src/db/schema';
import { getEvent } from '../../src/domain/events';
import { getGameProtocol, startGameSession } from '../../src/domain/gameStart';
import { currentLive, parseStoredLive, setGameLive } from '../../src/domain/gameLive';
import type { FakeSync } from '../fakes/fakeSync';
import { gameFixture } from './gameFixture';

async function started() {
  const w = await gameFixture();
  await startGameSession(w.d, w.eventId, w.actorId, { requestId: 'start', expectedRevision: 0 });
  (w.d.sync as FakeSync).calls.length = 0;
  const protocol = (await getGameProtocol(w.d, w.eventId, true))!;
  const [left, right] = protocol.currentPair!;
  return { ...w, left: w.teams[left], right: w.teams[right], resting: w.teams[protocol.restingTeamIndex!] };
}

const liveAt = (now: number, runs: GoalRuns, over: Partial<GameLive> = {}): GameLive => ({ gameSequence: 1, updatedAt: now + 1000, runs, ...over });

test('saves the live score without touching the revision or Telegram', async () => {
  const w = await started();
  const before = await getEvent(w.d.db, w.eventId);
  const live = liveAt(w.d.now, [[{ signupId: w.left[0], assist: w.left[1], goals: 1 }], [{ signupId: null, assist: null, goals: 1 }]]);
  expect(await setGameLive(w.d, w.eventId, live)).toEqual({ kind: 'ok', live });
  expect((await getGameProtocol(w.d, w.eventId, false))?.live).toEqual(live);
  expect((await getEvent(w.d.db, w.eventId))?.gameRevision).toBe(before?.gameRevision);
  expect((w.d.sync as FakeSync).calls).toHaveLength(0);
});

test('keeps the newer value', async () => {
  const w = await started();
  const newer = liveAt(w.d.now, [[{ signupId: w.left[0], assist: null, goals: 2 }], []], { updatedAt: w.d.now + 2000 });
  await setGameLive(w.d, w.eventId, newer);
  expect(await setGameLive(w.d, w.eventId, liveAt(w.d.now, [[], []]))).toEqual({ kind: 'ok', live: newer });
  expect((await getGameProtocol(w.d, w.eventId, false))?.live).toEqual(newer);
});

test('conflicts for another game and after the finish', async () => {
  const w = await started();
  expect((await setGameLive(w.d, w.eventId, liveAt(w.d.now, [[], []], { gameSequence: 2 }))).kind).toBe('conflict');
  await w.d.db.update(events).set({ completedAt: w.d.now }).where(eq(events.id, w.eventId));
  expect((await setGameLive(w.d, w.eventId, liveAt(w.d.now, [[], []]))).kind).toBe('conflict');
  expect((await setGameLive(w.d, 999999, liveAt(w.d.now, [[], []]))).kind).toBe('not_found');
});

test('rejects a score over the limit, a stranger and a bad author count', async () => {
  const w = await started();
  const invalid = async (runs: GoalRuns, over: Partial<GameLive> = {}) => expect((await setGameLive(w.d, w.eventId, liveAt(w.d.now, runs, over))).kind).toBe('invalid');
  await invalid([[{ signupId: null, assist: null, goals: 3 }], []]);
  await invalid([[{ signupId: w.resting[0], goals: 1 }], []]);
  await invalid([[{ signupId: w.right[0], goals: 1 }], []]);
  // A player listed under the other side, with enough goals there for the totals to add up.
  await invalid([[{ signupId: w.right[0], goals: 1 }], [{ signupId: null, goals: 1 }]]);
  await invalid([[{ signupId: null, goals: 1 }], [{ signupId: w.left[0], goals: 1 }]]);
  await invalid([[{ signupId: w.left[0], assist: w.left[0], goals: 1 }], []]);
  await invalid([[{ signupId: w.left[0], goals: 0 }], []]);
  await invalid([[{ signupId: w.left[0], goals: 1.5 }], []]);
  await invalid([[], []], { updatedAt: w.d.now - 7 * 3600_000 });
  expect((await getGameProtocol(w.d, w.eventId, false))?.live).toBeNull();
});

test('drops the pass of an unknown author', async () => {
  const w = await started();
  const live = liveAt(w.d.now, [[{ signupId: null, assist: w.left[1], goals: 1 }], []]);
  const expected = liveAt(w.d.now, [[{ signupId: null, assist: null, goals: 1 }], []]);
  expect(await setGameLive(w.d, w.eventId, live)).toEqual({ kind: 'ok', live: expected });
  expect((await getGameProtocol(w.d, w.eventId, false))?.live).toEqual(expected);
});

test('stores only the known fields of a goal', async () => {
  const w = await started();
  const live = liveAt(w.d.now, [[{ signupId: w.left[0], goals: 1, note: 'x' } as never], []]);
  const expected = liveAt(w.d.now, [[{ signupId: w.left[0], assist: null, goals: 1 }], []]);
  expect(await setGameLive(w.d, w.eventId, live)).toEqual({ kind: 'ok', live: expected });
  expect((await getGameProtocol(w.d, w.eventId, false))?.live).toEqual(expected);
});

test('allows a restored score over the limit to be edited', async () => {
  const w = await started();
  const restored = liveAt(w.d.now, [[{ signupId: null, assist: null, goals: 3 }], [{ signupId: null, assist: null, goals: 1 }]]);
  await w.d.db.update(events).set({ gameLiveJson: JSON.stringify(restored) }).where(eq(events.id, w.eventId));
  const edited = liveAt(w.d.now, [[{ signupId: w.left[0], assist: null, goals: 3 }], [{ signupId: null, assist: null, goals: 1 }]], { updatedAt: w.d.now + 2000 });
  expect(await setGameLive(w.d, w.eventId, edited)).toEqual({ kind: 'ok', live: edited });
  const more = liveAt(w.d.now, [[{ signupId: w.left[0], assist: null, goals: 4 }], [{ signupId: null, assist: null, goals: 1 }]], { updatedAt: w.d.now + 3000 });
  expect((await setGameLive(w.d, w.eventId, more)).kind).toBe('invalid');
});

test('hides a live score of a past game', () => {
  const live = liveAt(0, [[], []]);
  expect(currentLive(live, 1)).toBeNull();
  expect(currentLive(live, 0)).toEqual(live);
  expect(currentLive(null, 0)).toBeNull();
});

test('a corrupt stored value reads as no live score', async () => {
  expect(parseStoredLive(null)).toBeNull();
  expect(parseStoredLive('{not json')).toBeNull();
  expect(parseStoredLive('42')).toBeNull();
  expect(parseStoredLive(JSON.stringify({ gameSequence: 1, updatedAt: 1, runs: [[{ signupId: null, goals: 'x' }], []] }))).toBeNull();
  const w = await started();
  await w.d.db.update(events).set({ gameLiveJson: '{not json' }).where(eq(events.id, w.eventId));
  expect((await getGameProtocol(w.d, w.eventId, false))?.live).toBeNull();
  const live = liveAt(w.d.now, [[], []]);
  expect(await setGameLive(w.d, w.eventId, live)).toEqual({ kind: 'ok', live });
});
