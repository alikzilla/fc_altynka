import type { EventDetailDto, GameLive, GameProtocolDto, GoalRuns } from '@altynka/core';
import { act, renderHook } from '@testing-library/react';
import { api, ApiError } from '../src/lib/api';
import { readPendingLive, writePendingLive } from '../src/lib/gameLiveStore';
import { resetServerClock } from '../src/lib/serverClock';
import { useLiveScore } from '../src/hooks/useLiveScore';
import { makeProtocol } from './gameFixtures';

vi.mock('../src/lib/api', async orig => ({ ...(await orig<typeof import('../src/lib/api')>()), api: { get: vi.fn(), send: vi.fn() } }));

const PATH = '/api/events/7/games/live';
const QUIET = { refresh: false }; // the live score does not refetch every screen
const SKEW = 5000; // the phone clock is 5 s behind the server
const send = () => vi.mocked(api.send);
const serverTime = () => Date.now() + SKEW;
const goals = (n: number, signupId: number | null = 1): GoalRuns => [n ? [{ signupId, assist: null, goals: n }] : [], []];
const live = (runs: GoalRuns, updatedAt: number, gameSequence = 1): GameLive => ({ gameSequence, updatedAt, runs });

function evWith(protocol: Partial<GameProtocolDto> = {}): EventDetailDto {
  return { id: 7, serverNow: serverTime(), gameProtocol: makeProtocol({ live: null, ...protocol }) } as EventDetailDto;
}
function renderLive(ev: EventDetailDto) {
  return renderHook(({ ev }) => useLiveScore(ev), { initialProps: { ev } });
}
const flush = () => act(async () => {});
const wait = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
/** A request that stays open until the test settles it. */
function holdNextSend() {
  let settle!: { resolve: (value: unknown) => void; reject: (error: unknown) => void };
  send().mockImplementationOnce(() => new Promise((resolve, reject) => { settle = { resolve, reject }; }));
  return () => settle;
}

beforeEach(() => {
  vi.useFakeTimers({ now: 1794139800000 });
  resetServerClock();
  localStorage.clear();
  send().mockReset();
  send().mockImplementation(async (_method, _path, body) => ({ live: body }));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

test('sends one request after a burst of changes', async () => {
  const { result } = renderLive(evWith());
  expect(result.current.runs).toEqual([[], []]);
  act(() => result.current.change(goals(1)));
  await wait(150);
  act(() => result.current.change(goals(2)));
  await wait(150);
  const tap = serverTime();
  act(() => result.current.change(goals(2, 2)));
  expect(result.current.runs).toEqual(goals(2, 2));
  expect(result.current.pending).toBe(true);
  expect(readPendingLive(7)?.runs).toEqual(goals(2, 2));
  await wait(999);
  expect(send()).not.toHaveBeenCalled();
  await wait(1);
  expect(send()).toHaveBeenCalledTimes(1);
  expect(send()).toHaveBeenCalledWith('PUT', PATH, { gameSequence: 1, updatedAt: tap, runs: goals(2, 2) }, QUIET);
  expect(result.current.pending).toBe(false);
  expect(readPendingLive(7)).toBeNull();
});

test('keeps an unconfirmed local change over an older poll', async () => {
  const { result, rerender } = renderLive(evWith({ live: live(goals(1), serverTime() - 60_000) }));
  act(() => result.current.change(goals(2)));
  await wait(300);
  // A poll during the pause neither overwrites the change nor sends it early.
  rerender({ ev: evWith({ live: live(goals(1), serverTime() - 60_000) }) });
  await flush();
  expect(result.current.runs).toEqual(goals(2));
  expect(send()).not.toHaveBeenCalled();
  send().mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await wait(700);
  expect(send()).toHaveBeenCalledTimes(1);
  rerender({ ev: evWith({ live: live(goals(1), serverTime() - 60_000) }) });
  await flush();
  expect(result.current.runs).toEqual(goals(2));
  expect(send()).toHaveBeenCalledTimes(2); // re-sent on the snapshot
  expect(send().mock.calls[1][2]).toEqual(send().mock.calls[0][2]);
});

test('resends a pending change after a reload', async () => {
  const pending = live(goals(2), serverTime() - 1000);
  writePendingLive(7, pending);
  send().mockRejectedValue(new TypeError('Failed to fetch'));
  const { result, rerender } = renderLive(evWith({ live: live(goals(1), serverTime() - 60_000) }));
  await flush();
  expect(result.current.runs).toEqual(goals(2));
  expect(send()).toHaveBeenCalledWith('PUT', PATH, pending, QUIET);
  rerender({ ev: evWith({ live: live(goals(1), serverTime() - 60_000) }) });
  await flush();
  expect(send()).toHaveBeenCalledTimes(2);
  expect(readPendingLive(7)).toEqual(pending);
  // The server took it (from an earlier attempt): the pending copy is dropped.
  rerender({ ev: evWith({ live: pending }) });
  await flush();
  expect(send()).toHaveBeenCalledTimes(2);
  expect(readPendingLive(7)).toBeNull();
  expect(result.current).toMatchObject({ runs: goals(2), pending: false, saveState: 'saved' });
});

test('drops a pending change the server rejects for good', async () => {
  send().mockRejectedValueOnce(new ApiError(409, 'conflict'));
  const { result } = renderLive(evWith({ live: live(goals(1), serverTime() - 60_000) }));
  act(() => result.current.change(goals(2)));
  await wait(1000);
  expect(result.current.runs).toEqual(goals(1));
  expect(result.current.error).toBe('Счёт не сохранился: данные игры изменились.');
  expect(result.current.pending).toBe(false);
  expect(readPendingLive(7)).toBeNull();
  act(() => result.current.change(goals(0)));
  expect(result.current.error).toBeNull();
});

test('applies updaters against the latest local value', async () => {
  const { result } = renderLive(evWith({ live: live(goals(1), serverTime() - 60_000) }));
  const addGoal = (current: GoalRuns): GoalRuns => [[...current[0], { signupId: 1, assist: null, goals: 1 }], current[1]];
  act(() => { result.current.change(addGoal); result.current.change(addGoal); });
  expect(result.current.runs[0]).toHaveLength(3);
  await wait(1000);
  expect(send()).toHaveBeenCalledTimes(1);
  expect((send().mock.calls[0][2] as GameLive).runs[0]).toHaveLength(3);
});

test('orders a change after the server value even when this clock is behind it', async () => {
  // After an undo the server stamps the live score with its own time, which may run ahead of this device.
  const ahead = serverTime() + 30_000;
  const { result } = renderLive(evWith({ live: live(goals(1), ahead) }));
  act(() => result.current.change(goals(2)));
  await wait(1000);
  expect((send().mock.calls[0][2] as GameLive).updatedAt).toBe(ahead + 1);
});

test('reports saving while a change waits and while it is in flight', async () => {
  const { result } = renderLive(evWith());
  expect(result.current.saveState).toBe('saved');
  const settle = holdNextSend();
  act(() => result.current.change(goals(1)));
  expect(result.current.saveState).toBe('saving');
  await wait(1000);
  expect(send()).toHaveBeenCalledTimes(1);
  expect(result.current.saveState).toBe('saving');
  await act(async () => { settle().resolve({ live: send().mock.calls[0][2] }); });
  expect(result.current.saveState).toBe('saved');
});

test('reports offline when a send fails and the change is still pending', async () => {
  const { result, rerender } = renderLive(evWith());
  send().mockRejectedValueOnce(new ApiError(503, 'down'));
  act(() => result.current.change(goals(1)));
  await wait(1000);
  expect(result.current).toMatchObject({ saveState: 'offline', pending: true, error: null, runs: goals(1) });
  // The next poll re-sends it; the server answers this time.
  rerender({ ev: evWith() });
  await flush();
  expect(send()).toHaveBeenCalledTimes(2);
  expect(result.current.saveState).toBe('saved');
});

test('reports saved once the server confirms, even with a value another organizer wrote meanwhile', async () => {
  const { result } = renderLive(evWith());
  const theirs = live(goals(2, 2), serverTime() + 1000);
  send().mockResolvedValueOnce({ live: theirs });
  act(() => result.current.change(goals(1)));
  await wait(1000);
  expect(result.current).toMatchObject({ saveState: 'saved', pending: false, live: theirs, runs: goals(2, 2) });
});

test('discard drops the local value and cancels the waiting request', async () => {
  const { result } = renderLive(evWith());
  act(() => result.current.change(goals(1)));
  act(() => result.current.discard());
  expect(result.current).toMatchObject({ live: null, runs: [[], []], pending: false, saveState: 'saved' });
  expect(readPendingLive(7)).toBeNull();
  await wait(2000);
  expect(send()).not.toHaveBeenCalled();
});

test('a recorded game drops a pending value of the previous one', async () => {
  const game = { id: 'g1', sequence: 1, pair: [0, 1] as [number, number], score: [2, 0] as [number, number], scorers: [], firstRestTeamIndex: 1, recordedAt: 1, recordedBy: 1, updatedAt: 1, updatedBy: 1 };
  writePendingLive(7, live(goals(2), serverTime()));
  send().mockRejectedValue(new TypeError('Failed to fetch'));
  const { result, rerender } = renderLive(evWith());
  await flush();
  expect(send()).toHaveBeenCalledTimes(1);
  rerender({ ev: evWith({ games: [game], currentPair: [1, 2] }) });
  await flush();
  expect(send()).toHaveBeenCalledTimes(1);
  expect(readPendingLive(7)).toBeNull();
  expect(result.current).toMatchObject({ live: null, pending: false, saveState: 'saved' });
});

test('a change needs a game in progress and the right to record it', async () => {
  const { result, rerender } = renderLive(evWith({ canRecord: false }));
  act(() => result.current.change(goals(1)));
  rerender({ ev: evWith({ state: 'completed' }) });
  act(() => result.current.change(goals(1)));
  await wait(1000);
  expect(send()).not.toHaveBeenCalled();
  expect(result.current.runs).toEqual([[], []]);
});

test('sends a waiting change when the screen unmounts', async () => {
  const { result, unmount } = renderLive(evWith());
  const tap = serverTime();
  act(() => result.current.change(goals(1)));
  await wait(300);
  unmount();
  await flush();
  expect(send()).toHaveBeenCalledTimes(1);
  expect(send()).toHaveBeenCalledWith('PUT', PATH, { gameSequence: 1, updatedAt: tap, runs: goals(1) }, QUIET);
  expect(readPendingLive(7)).toBeNull();
  await wait(2000);
  expect(send()).toHaveBeenCalledTimes(1);
});

test('sends a waiting change when the app is hidden', async () => {
  const { result } = renderLive(evWith());
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  // Nothing waits yet: hiding the app sends nothing.
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(send()).not.toHaveBeenCalled();
  act(() => result.current.change(goals(1)));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(send()).toHaveBeenCalledTimes(1);
  expect(send()).toHaveBeenCalledWith('PUT', PATH, expect.objectContaining({ runs: goals(1) }), QUIET);
  expect(result.current.saveState).toBe('saved');
  visibility.mockReturnValue('visible');
  await wait(2000);
  expect(send()).toHaveBeenCalledTimes(1);
});

test('nothing is sent on leave when no change waits', async () => {
  // Offline: the value is still pending, but it was already sent and waits for the next poll, not for the pause.
  send().mockRejectedValue(new TypeError('Failed to fetch'));
  const { result, unmount } = renderLive(evWith());
  act(() => result.current.change(goals(1)));
  await wait(1000);
  expect(send()).toHaveBeenCalledTimes(1);
  expect(result.current.saveState).toBe('offline');
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(send()).toHaveBeenCalledTimes(1);
  visibility.mockRestore();
  unmount();
  await flush();
  expect(send()).toHaveBeenCalledTimes(1);
});

test('another event shows its own stored value and never receives the previous one', async () => {
  const theirs = live(goals(1, 2), serverTime() - 1000);
  writePendingLive(8, theirs);
  send().mockRejectedValue(new TypeError('Failed to fetch'));
  const { result, rerender } = renderLive(evWith());
  act(() => result.current.change(goals(2)));
  await wait(300);
  rerender({ ev: { ...evWith(), id: 8 } });
  await flush();
  expect(result.current.runs).toEqual(goals(1, 2));
  await wait(2000);
  const toEight = send().mock.calls.filter(call => call[1] === '/api/events/8/games/live');
  expect(toEight.map(call => call[2])).toEqual([theirs]);
  // An event with nothing stored starts empty.
  rerender({ ev: { ...evWith(), id: 9 } });
  expect(result.current.runs).toEqual([[], []]);
});
