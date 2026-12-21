import type { EventDetailDto, GameLive, GameProtocolDto, GoalRuns } from '@altynka/core';
import { effectiveLive } from '../src/lib/gameLiveState';
import { makeProtocol } from './gameFixtures';

const runs = (goals: number): GoalRuns => [[{ signupId: 1, assist: null, goals }], []];
const live = (updatedAt: number, goals = 1, gameSequence = 1): GameLive => ({ gameSequence, updatedAt, runs: runs(goals) });
const ev = (protocol: Partial<GameProtocolDto>, serverNow = 5000) =>
  ({ id: 7, serverNow, gameProtocol: makeProtocol({ live: null, ...protocol }) }) as EventDetailDto;
const game = { id: 'g1', sequence: 1, pair: [0, 1] as [number, number], score: [1, 0] as [number, number], scorers: [], firstRestTeamIndex: 1, recordedAt: 1, recordedBy: 1, updatedAt: 1, updatedBy: 1 };

test('prefers the newer of server and local', () => {
  expect(effectiveLive(ev({ live: live(2000, 1) }), { live: live(3000, 2), confirmedAt: null })?.runs).toEqual(runs(2));
  expect(effectiveLive(ev({ live: live(4000, 2) }), { live: live(3000, 1), confirmedAt: null })?.runs).toEqual(runs(2));
  // A tie goes to the server, a missing server value to this device.
  expect(effectiveLive(ev({ live: live(3000, 2) }), { live: live(3000, 1), confirmedAt: null })?.runs).toEqual(runs(2));
  expect(effectiveLive(ev({}), { live: live(3000, 1), confirmedAt: null })?.runs).toEqual(runs(1));
  // Nothing outside a game in progress.
  expect(effectiveLive(ev({ state: 'completed', live: live(2000) }), { live: live(3000), confirmedAt: null })).toBeNull();
});

test('ignores a local value of another game', () => {
  expect(effectiveLive(ev({ games: [game] }), { live: live(3000), confirmedAt: null })).toBeNull();
  expect(effectiveLive(ev({ games: [game], live: live(2000, 2, 2) }), { live: live(3000), confirmedAt: null })?.runs).toEqual(runs(2));
});

test('drops a confirmed write once a later snapshot arrives', () => {
  const local = { live: live(3000), confirmedAt: 4000 };
  expect(effectiveLive(ev({}, 4000), local)?.updatedAt).toBe(3000);
  expect(effectiveLive(ev({}, 4001), local)).toBeNull();
});
