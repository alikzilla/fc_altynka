import { timerPhase, timerRemainingSec, type EventDetailDto, type TimerPhase } from '@altynka/core';
import { useEffect, useRef, useState } from 'react';
import { effectiveTimer } from '../lib/gameTimerState';
import { resourceReceivedAt } from '../lib/queryClient';
import { noteServerTime, serverNow } from '../lib/serverClock';

export interface TimerClock { status: 'running' | 'paused'; remainingSec: number; phase: TimerPhase }

/** The shared game time for places that only show it: no sound, no control; ticks once a second while running. */
export function useTimerClock(ev: EventDetailDto): TimerClock | null {
  const noted = useRef<EventDetailDto | null>(null);
  if (noted.current !== ev) {
    noted.current = ev;
    if (typeof ev.serverNow === 'number') noteServerTime(ev.serverNow, resourceReceivedAt(ev) ?? performance.now());
  }
  const timer = effectiveTimer(ev, null);
  const running = !!timer && timer.pausedAt === null;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setTick(n => n + 1), 1000);
    return () => clearInterval(id);
  }, [running]);
  if (!timer) return null;
  const remainingSec = timerRemainingSec(timer, serverNow());
  return { status: running ? 'running' : 'paused', remainingSec, phase: timerPhase(remainingSec) };
}
