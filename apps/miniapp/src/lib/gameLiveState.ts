import type { EventDetailDto, GameLive } from '@altynka/core';

/** This device's latest live score: `confirmedAt` is null while it waits for the server (also across reloads). */
export type LocalLive = { live: GameLive; confirmedAt: number | null };

/**
 * The newer of the server live score and this device's write, like `effectiveTimer`. A null server value is ambiguous
 * (nothing scored yet or cleared by a correction), so a confirmed write stops counting once a snapshot served after
 * its confirmation arrives.
 */
export function effectiveLive(ev: EventDetailDto, local: LocalLive | null): GameLive | null {
  const protocol = ev.gameProtocol;
  if (protocol?.state !== 'playing') return null;
  const server = protocol.live ?? null;
  if (!local || local.live.gameSequence !== protocol.games.length + 1) return server;
  if (server && server.updatedAt >= local.live.updatedAt) return server;
  if (local.confirmedAt !== null && (ev.serverNow ?? 0) > local.confirmedAt) return server;
  return local.live;
}
