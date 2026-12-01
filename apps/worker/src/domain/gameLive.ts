import { GAME_GOAL_LIMIT, inputFromGoalRuns, runsScore, type GameLive, type GameState, type GoalRuns } from '@altynka/core';
import { and, eq, isNull } from 'drizzle-orm';
import { events } from '../db/schema';
import { getEvent, type Deps } from './events';
import { parseGameState } from './gameStore';
import { validResult } from './gameResultRules';

export type SetGameLiveResult = { kind: 'ok'; live: GameLive } | { kind: 'not_found' | 'conflict' | 'invalid' };

const SKEW_MS = 6 * 3600_000;

const positiveId = (n: unknown) => Number.isSafeInteger(n) && (n as number) > 0;
const idOrNull = (n: unknown) => n === null || positiveId(n);

/** Two sides of goal runs: each run has a positive goal count and a known or unknown author and pass. */
function wellFormedRuns(value: unknown): value is GoalRuns {
  return Array.isArray(value) && value.length === 2 && value.every(side => Array.isArray(side) && side.every(run =>
    run !== null && typeof run === 'object' && idOrNull(run.signupId) && (run.assist === undefined || idOrNull(run.assist)) && positiveId(run.goals)));
}

/** Every known author plays for the team of the side the run is listed under. */
const authorsOnTheirSide = (state: GameState, runs: GoalRuns) => runs.every((side, index) => side.every(run =>
  run.signupId === null || state.roster.some(p => p.signupId === run.signupId && p.teamIndex === state.currentPair[index])));

/** A goal with an unknown author has no pass either. */
/** Only the known fields are stored, and a goal without an author has no pass. */
const withoutOrphanPasses = (runs: GoalRuns): GoalRuns => runs.map(side => side.map(run => ({ signupId: run.signupId, assist: run.signupId === null ? null : run.assist ?? null, goals: run.goals }))) as GoalRuns;

/** The stored live score, or null when there is none or the stored value is corrupt: a bad value must not fail the match page. */
export function parseStoredLive(json: string | null): GameLive | null {
  if (!json) return null;
  try {
    const value = JSON.parse(json) as Partial<GameLive> | null;
    return value && typeof value === 'object' && typeof value.gameSequence === 'number' && typeof value.updatedAt === 'number' && wellFormedRuns(value.runs) ? value as GameLive : null;
  } catch {
    return null;
  }
}

/** Only the live score of the game being played now (`played + 1`); a value left from a recorded game is hidden. */
export function currentLive(stored: GameLive | null, played: number): GameLive | null {
  return stored && stored.gameSequence === played + 1 ? stored : null;
}

/**
 * The live score is a last-writer-wins value keyed by `updatedAt`, stored next to the timer. Like the timer it never
 * bumps `gameRevision` and never asks Telegram for an update: it is a draft of the result until the result is recorded.
 * A side may not pass the goal limit, unless the stored value of the same game is already past it (a restored draft).
 */
export async function setGameLive(d: Deps, eventId: number, input: GameLive): Promise<SetGameLiveResult> {
  if (Math.abs(input.updatedAt - d.now) > SKEW_MS || !wellFormedRuns(input.runs)) return { kind: 'invalid' };
  const live: GameLive = { gameSequence: input.gameSequence, updatedAt: input.updatedAt, runs: withoutOrphanPasses(input.runs) };
  const score = runsScore(live.runs);
  for (let attempt = 0; attempt < 2; attempt++) {
    const ev = await getEvent(d.db, eventId);
    if (!ev) return { kind: 'not_found' };
    if (ev.protocolVersion !== 1 || ev.startedAt === null || ev.completedAt !== null || ev.status === 'cancelled') return { kind: 'conflict' };
    const state = parseGameState(ev);
    if (!state) return { kind: 'conflict' };
    if (live.gameSequence !== state.games.length + 1) return { kind: 'conflict' };
    if (!authorsOnTheirSide(state, live.runs) || !validResult(state, state.currentPair, inputFromGoalRuns({ score: [0, 0], scorers: [] }, live.runs))) return { kind: 'invalid' };
    const stored = currentLive(parseStoredLive(ev.gameLiveJson), state.games.length);
    const storedScore = stored ? runsScore(stored.runs) : [0, 0];
    if (score.some((n, side) => n > Math.max(GAME_GOAL_LIMIT, storedScore[side]))) return { kind: 'invalid' };
    if (stored && stored.updatedAt > live.updatedAt) return { kind: 'ok', live: stored };
    const saved = await d.db.update(events).set({ gameLiveJson: JSON.stringify(live) })
      .where(and(eq(events.id, eventId), ev.gameLiveJson === null ? isNull(events.gameLiveJson) : eq(events.gameLiveJson, ev.gameLiveJson)))
      .returning({ id: events.id });
    if (saved.length) return { kind: 'ok', live };
  }
  return { kind: 'conflict' };
}
