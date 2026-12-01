import type { GameLive } from '@altynka/core';

const liveKey = (eventId: number) => `altynka:game-live:${eventId}`;

const isTwoSides = (runs: unknown) => Array.isArray(runs) && runs.length === 2 && runs.every(side => Array.isArray(side));

/** A live score this device changed and the server has not confirmed yet; it survives a reload. */
export function readPendingLive(eventId: number): GameLive | null {
  try {
    const value = JSON.parse(localStorage.getItem(liveKey(eventId)) ?? 'null');
    return value && typeof value === 'object' && typeof value.gameSequence === 'number' && typeof value.updatedAt === 'number' && isTwoSides(value.runs)
      ? value as GameLive : null;
  } catch { return null; }
}
export function writePendingLive(eventId: number, live: GameLive): void {
  try { localStorage.setItem(liveKey(eventId), JSON.stringify(live)); } catch { /* Storage may be unavailable in a WebView. */ }
}
export function clearPendingLive(eventId: number): void {
  try { localStorage.removeItem(liveKey(eventId)); } catch { /* Nothing to clear without storage. */ }
}
