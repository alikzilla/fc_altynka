import type { EventDetailDto } from '@altynka/core';
import { applyGameProtocol } from '../src/lib/gameLive';
import { queryClient, resourceKey, resourceReceivedAt } from '../src/lib/queryClient';
import { makeProtocol } from './gameFixtures';

const key = resourceKey('/api/events/7');
const cached = { id: 7, main: [{ id: 1 }], serverNow: 1000, gameProtocol: makeProtocol({ revision: 3 }) } as unknown as EventDetailDto;
const read = () => queryClient.getQueryData<EventDetailDto>(key);
afterEach(() => queryClient.clear());

test('a newer protocol replaces the cached one and keeps the rest of the match card', () => {
  queryClient.setQueryData(key, cached);
  const next = makeProtocol({ revision: 4, currentPair: [0, 2] });
  applyGameProtocol(7, next, 5000);
  expect(read()).toEqual({ ...cached, gameProtocol: next, serverNow: 5000 });
  // The game timer anchors the server time to the moment the reply arrived.
  expect(resourceReceivedAt(read()!)).toBeTypeOf('number');
});

test('the same revision still brings the timer; an older one is dropped', () => {
  queryClient.setQueryData(key, cached);
  const timer = { gameSequence: 1, durationSec: 360, startedAt: 10, pausedAt: null, pausedMs: 0, updatedAt: 10 };
  applyGameProtocol(7, makeProtocol({ revision: 3, timer }), 2000);
  expect(read()?.gameProtocol?.timer).toEqual(timer);
  applyGameProtocol(7, makeProtocol({ revision: 2 }), 3000);
  expect(read()?.gameProtocol?.timer).toEqual(timer);
  expect(read()?.serverNow).toBe(2000);
});

test('nothing is cached: nothing to patch', () => {
  applyGameProtocol(7, makeProtocol(), 1);
  expect(read()).toBeUndefined();
});

test('a write reply without server time keeps the timer anchored to the snapshot it patched', async () => {
  queryClient.setQueryData(key, cached);
  await new Promise(resolve => setTimeout(resolve, 5));
  const anchored = resourceReceivedAt(read()!);
  expect(anchored).toBeTypeOf('number');
  await new Promise(resolve => setTimeout(resolve, 20));
  applyGameProtocol(7, makeProtocol({ revision: 4 }));
  await new Promise(resolve => setTimeout(resolve, 5));
  expect(read()?.serverNow).toBe(1000);
  expect(resourceReceivedAt(read()!)).toBe(anchored);
});
