import type { GameProtocolDto } from '@altynka/core';
import { act } from '@testing-library/react';
import type { Mock } from 'vitest';
import { useGamePoll } from '../src/hooks/useGamePoll';
import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/queryClient';
import { player, renderWithApp } from './render';
import { makeProtocol } from './gameFixtures';

vi.mock('../src/lib/api', async orig => ({ ...(await orig<typeof import('../src/lib/api')>()), api: { get: vi.fn(), send: vi.fn() } }));
vi.mock('../src/lib/tg');

function Poll({ active }: { active: boolean }) { useGamePoll(7, active, 10_000); return null; }
const reply = (protocol: GameProtocolDto) => Promise.resolve({ protocol, serverNow: 1 });
const calls = () => (api.get as Mock).mock.calls.length;
const visibility = (state: 'visible' | 'hidden') => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });

beforeEach(() => { vi.useFakeTimers(); visibility('visible'); (api.get as Mock).mockReset(); });
afterEach(() => { vi.useRealTimers(); visibility('visible'); });

test('polls the game every interval while visible and keeps polling between games', async () => {
  (api.get as Mock).mockImplementation(() => reply(makeProtocol({ timer: null })));
  renderWithApp(<Poll active />, { me: player });
  await act(async () => { await vi.advanceTimersByTimeAsync(9_999); });
  expect(calls()).toBe(0);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(api.get).toHaveBeenCalledWith('/api/events/7/games');
  await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
  expect(calls()).toBe(3);
});

test('skips while hidden and asks again on return', async () => {
  (api.get as Mock).mockImplementation(() => reply(makeProtocol()));
  renderWithApp(<Poll active />, { me: player });
  visibility('hidden');
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(calls()).toBe(0);
  visibility('visible');
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(calls()).toBe(1);
});

test('does not overlap a slow reply and does nothing while inactive', async () => {
  let release = () => {};
  (api.get as Mock).mockImplementation(() => new Promise(resolve => { release = () => resolve({ protocol: makeProtocol(), serverNow: 1 }); }));
  const { unmount } = renderWithApp(<Poll active />, { me: player });
  await act(async () => { await vi.advanceTimersByTimeAsync(35_000); });
  expect(calls()).toBe(1);
  await act(async () => { release(); await vi.advanceTimersByTimeAsync(10_000); });
  expect(calls()).toBe(2);
  unmount();
  (api.get as Mock).mockClear();
  renderWithApp(<Poll active={false} />, { me: player });
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(calls()).toBe(0);
});

test('loads the whole match card once the game is no longer played', async () => {
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  (api.get as Mock).mockImplementation(() => reply(makeProtocol({ state: 'completed', currentPair: null })));
  renderWithApp(<Poll active />, { me: player });
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['api', '/api/events/7'] });
  invalidate.mockRestore();
});
