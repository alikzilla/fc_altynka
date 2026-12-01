import type { GameLiveDto } from '@altynka/core';
import { useEffect } from 'react';
import { api } from '../lib/api';
import { applyGameProtocol } from '../lib/gameLive';
import { queryClient, resourceKey } from '../lib/queryClient';

/**
 * While `active`, asks for the game alone (one row on the server) every `intervalMs` and on return to the app,
 * only while the page is visible; a slow reply is waited for instead of being overlapped by the next poll.
 * Once the game is no longer being played (finished or undone elsewhere) the whole match card is loaded afresh.
 */
export function useGamePoll(eventId: number | string, active: boolean, intervalMs: number): void {
  useEffect(() => {
    if (!active) return;
    let inFlight = false;
    let alive = true;
    const poll = () => {
      if (inFlight || document.visibilityState !== 'visible') return;
      inFlight = true;
      api.get<GameLiveDto>(`/api/events/${eventId}/games`)
        .then(live => {
          if (!alive) return;
          applyGameProtocol(eventId, live.protocol, live.serverNow);
          if (live.protocol.state !== 'playing') void queryClient.invalidateQueries({ queryKey: resourceKey(`/api/events/${eventId}`) });
        })
        .catch(() => { /* the next poll tries again */ })
        .finally(() => { inFlight = false; });
    };
    const timer = setInterval(poll, intervalMs);
    document.addEventListener('visibilitychange', poll);
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [active, eventId, intervalMs]);
}
