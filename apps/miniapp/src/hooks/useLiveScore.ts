import type { EventDetailDto, GameLive, GoalRuns } from '@altynka/core';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { effectiveLive, type LocalLive } from '../lib/gameLiveState';
import { clearPendingLive, readPendingLive, writePendingLive } from '../lib/gameLiveStore';
import { isFinalRejection } from '../lib/gameTimerState';
import { resourceReceivedAt } from '../lib/queryClient';
import { noteServerTime, toServerTime } from '../lib/serverClock';

/** Quiet time after the last tap before the score goes to the server. */
const SAVE_DELAY_MS = 1000;
const NO_RUNS: GoalRuns = [[], []];
const REJECTED = 'Счёт не сохранился: данные игры изменились.';

export interface LiveScoreView {
  live: GameLive | null;
  runs: GoalRuns;                                                  // live?.runs ?? [[], []]
  /** Applies at once; an updater gets the latest local value, so taps batched together all land. */
  change(next: GoalRuns | ((current: GoalRuns) => GoalRuns)): void;
  /** saving: waits for the pause or is in flight; offline: the last send failed and will be retried on the next poll. */
  saveState: 'saved' | 'saving' | 'offline';
  pending: boolean;                                                // this device's change is not confirmed yet
  error: string | null;                                            // set when the server refused the change for good
  discard(): void;                                                 // drops the local value (after the game is recorded)
}

export function useLiveScore(ev: EventDetailDto): LiveScoreView {
  const noted = useRef<EventDetailDto | null>(null);
  if (noted.current !== ev) {
    noted.current = ev;
    if (typeof ev.serverNow === 'number') noteServerTime(ev.serverNow, resourceReceivedAt(ev) ?? performance.now());
  }
  const evRef = useRef(ev);
  evRef.current = ev;

  const stored = (eventId: number): LocalLive | null => {
    const pending = readPendingLive(eventId);
    return pending ? { live: pending, confirmedAt: null } : null;
  };
  const [local, setLocal] = useState<LocalLive | null>(() => stored(ev.id));
  const localRef = useRef(local);
  const applyLocal = (next: LocalLive | null) => { localRef.current = next; setLocal(next); };
  const current = () => effectiveLive(evRef.current, localRef.current);

  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false); // the last send of the pending value failed and may succeed later
  const inFlight = useRef<GameLive | null>(null);
  const scheduled = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelSchedule = () => {
    if (scheduled.current !== null) clearTimeout(scheduled.current);
    scheduled.current = null;
  };

  // Another event on the same mounted screen: its own stored value replaces this one before anything renders or sends.
  // The previous event's waiting change is not sent; it stays stored under that event and goes out on its next visit.
  const [localFor, setLocalFor] = useState(ev.id);
  if (localFor !== ev.id) {
    setLocalFor(ev.id);
    cancelSchedule();
    applyLocal(stored(ev.id));
    setFailed(false);
    setError(null);
  }

  const live = effectiveLive(ev, local);
  const pending = !!local && local.confirmedAt === null && live === local.live;

  const drop = () => {
    cancelSchedule();
    clearPendingLive(evRef.current.id);
    applyLocal(null);
    setFailed(false);
  };

  const send = (next: GameLive): Promise<void> => {
    inFlight.current = next;
    setFailed(false);
    // The game screen polls on its own; a score tap must not refetch every cached screen.
    return api.send<{ live: GameLive }>('PUT', `/api/events/${evRef.current.id}/games/live`, next, { refresh: false }).then(
      res => {
        if (localRef.current?.live !== next) return; // a newer tap superseded this write
        clearPendingLive(evRef.current.id);
        applyLocal({ live: res.live, confirmedAt: toServerTime(performance.now()) });
      },
      err => {
        if (localRef.current?.live !== next) return;
        if (!isFinalRejection(err)) { setFailed(true); return; } // offline: stays pending, re-sent on the next poll
        drop();
        setError(REJECTED);
      },
    ).finally(() => { if (inFlight.current === next) inFlight.current = null; });
  };

  const change = (next: GoalRuns | ((current: GoalRuns) => GoalRuns)) => {
    const protocol = evRef.current.gameProtocol;
    if (protocol?.state !== 'playing' || !protocol.canRecord) return;
    const base = current();
    const runs = typeof next === 'function' ? next(base?.runs ?? NO_RUNS) : next;
    // Server time of the tap, never before what this device last saw (an undo stamps the server's own clock).
    const updatedAt = Math.max(toServerTime(performance.now()), (base?.updatedAt ?? 0) + 1);
    const value: GameLive = { gameSequence: protocol.games.length + 1, updatedAt, runs };
    applyLocal({ live: value, confirmedAt: null });
    writePendingLive(evRef.current.id, value);
    setError(null);
    setFailed(false);
    cancelSchedule();
    scheduled.current = setTimeout(() => {
      scheduled.current = null;
      const latest = localRef.current;
      if (latest && latest.confirmedAt === null) void send(latest.live);
    }, SAVE_DELAY_MS);
  };

  const discard = () => { drop(); setError(null); };
  /** Sends a change still waiting for the pause right away: the screen is closing or the app goes to the background. */
  const flush = () => {
    if (scheduled.current === null) return;
    cancelSchedule();
    const latest = localRef.current;
    if (latest && latest.confirmedAt === null) void send(latest.live);
  };
  const actions = useRef({ flush });
  actions.current = { flush };

  // Every snapshot: drop a pending value the server already has or that belongs to another game; re-send the rest,
  // unless it is in flight or still waiting for the pause after the last tap.
  useEffect(() => {
    const value = localRef.current;
    if (!value || value.confirmedAt !== null || !ev.gameProtocol) return;
    const server = ev.gameProtocol.live ?? null;
    const stale = ev.gameProtocol.state !== 'playing' || value.live.gameSequence !== ev.gameProtocol.games.length + 1;
    if (stale || (server && server.updatedAt >= value.live.updatedAt)) drop();
    else if (inFlight.current !== value.live && scheduled.current === null) void send(value.live);
  }, [ev]);

  useEffect(() => {
    const onVisibility = () => { if (document.visibilityState === 'hidden') actions.current.flush(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      actions.current.flush();
    };
  }, []);

  return {
    live, runs: live?.runs ?? NO_RUNS, change,
    saveState: !pending ? 'saved' : failed ? 'offline' : 'saving',
    pending, error, discard,
  };
}
