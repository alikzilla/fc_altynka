import { readPendingLive, writePendingLive } from '../src/lib/gameLiveStore';

beforeEach(() => localStorage.clear());

test('a stored value round-trips', () => {
  const live = { gameSequence: 2, updatedAt: 5000, runs: [[{ signupId: 1, assist: null, goals: 1 }], []] as const };
  writePendingLive(7, { ...live, runs: [[...live.runs[0]], []] });
  expect(readPendingLive(7)).toEqual(live);
});

test('a value without exactly two sides of runs is ignored', () => {
  for (const runs of [[], [[]], [[], [], []], [[], 'x'], 'runs']) {
    localStorage.setItem('altynka:game-live:7', JSON.stringify({ gameSequence: 1, updatedAt: 5000, runs }));
    expect(readPendingLive(7)).toBeNull();
  }
  localStorage.setItem('altynka:game-live:7', '{broken');
  expect(readPendingLive(7)).toBeNull();
});
