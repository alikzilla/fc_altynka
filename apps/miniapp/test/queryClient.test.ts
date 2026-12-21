import { shouldRefresh } from '../src/lib/queryClient';

test('a goal on the pitch refreshes tasks and lists, not the person, the player directory or the match it came back with', () => {
  const write = '/api/events/7/games/results';
  // The reply carries the new protocol and is applied to the match; a full reload would read the whole card again.
  expect(shouldRefresh(write, '/api/events/7')).toBe(false);
  expect(shouldRefresh('/api/events/7/games/undo', '/api/events/7')).toBe(false);
  expect(shouldRefresh(write, '/api/events/17')).toBe(true);
  expect(shouldRefresh('/api/events/7/games/results/g1', '/api/events/7')).toBe(true);
  expect(shouldRefresh(write, '/api/notifications')).toBe(true);
  expect(shouldRefresh(write, '/api/events')).toBe(true);
  expect(shouldRefresh(write, '/api/me')).toBe(false);
  expect(shouldRefresh(write, '/api/players/2')).toBe(false);
});

test('account writes and finished matches refresh everything', () => {
  for (const write of ['/api/me', '/api/me/skills', '/api/communities/3/join', '/api/events/7/games/finish', '/api/events/7/finish', '/api/events/7/review', '/api/events/7/bill']) {
    expect(shouldRefresh(write, '/api/me')).toBe(true);
    expect(shouldRefresh(write, '/api/players')).toBe(true);
  }
  expect(shouldRefresh(undefined, '/api/me')).toBe(true);
});

test('an admin marking an injury refreshes cached player profiles and lists', () => {
  const write = '/api/members/12?communityId=1';
  expect(shouldRefresh(write, '/api/players/12')).toBe(true);
  expect(shouldRefresh(write, '/api/players')).toBe(true);
  expect(shouldRefresh(write, '/api/events/7')).toBe(true);
});
