import { goalRunsFromInput, nextGamePair, resolveFirstRest, type GameAssist, type GameLive, type GameMutationMeta, type GameResultInput } from '@altynka/core';
import { getEvent, type Deps } from './events';
import { commitGameCommand, parseGameState, previousGameCommand } from './gameStore';
import { gameCommandResponse, type GameCommandResult } from './gameStart';
import { getBillByEvent } from './bills';
import { recoverGameReview } from './gameRecovery';
import { feedSafely, publishMatchFeed } from './feed';
import { validResult } from './gameResultRules';

const sortAssists = (assists: readonly GameAssist[] = []): GameAssist[] => [...assists].sort((a, b) => a.scorerSignupId - b.scorerSignupId || a.assistSignupId - b.assistSignupId);

function resultFingerprint(action: string, input?: GameResultInput, gameId?: string): string {
  return JSON.stringify({ action, gameId: gameId ?? null, ...(input ? { score: input.score, scorers: [...input.scorers].sort((a, b) => a.signupId - b.signupId), assists: sortAssists(input.assists), firstRestTeamIndex: input.firstRestTeamIndex ?? null } : {}) });
}

type Action = { kind: 'record'; input: GameResultInput } | { kind: 'edit'; gameId: string; input: GameResultInput } | { kind: 'undo' };

async function mutateGames(d: Deps, eventId: number, actorId: number, meta: GameMutationMeta, action: Action): Promise<GameCommandResult> {
  const ev = await getEvent(d.db, eventId);
  if (!ev) return { kind: 'not_found' };
  const fingerprint = resultFingerprint(action.kind, action.kind === 'undo' ? undefined : action.input, action.kind === 'edit' ? action.gameId : undefined);
  const previous = previousGameCommand(ev, meta, fingerprint);
  if (previous) {
    if (previous.kind === 'ok') await d.sync.request(eventId, { parts: ['event'] });
    return gameCommandResponse(d, eventId, previous);
  }
  if (ev.protocolVersion !== 1 || ev.status === 'cancelled') return { kind: 'closed' };
  const state = parseGameState(ev);
  if (!state || ev.startedAt === null) return { kind: 'not_started' };
  if (ev.completedAt !== null && action.kind !== 'edit') return { kind: 'completed' };
  if (meta.expectedRevision !== ev.gameRevision) return { kind: 'conflict' };
  const games = [...state.games];
  let currentPair = state.currentPair;
  // The live score follows the game being played: a recorded game clears it, an undone game becomes it again.
  let gameLiveJson: string | null | undefined;
  if (action.kind === 'undo') {
    const removed = games.pop();
    if (!removed) return { kind: 'invalid' };
    currentPair = removed.pair;
    const live: GameLive = { gameSequence: removed.sequence, updatedAt: d.now, runs: goalRunsFromInput({ score: removed.score, scorers: removed.scorers, assists: removed.assists }, removed.pair, state.roster) };
    gameLiveJson = JSON.stringify(live);
  } else {
    const index = action.kind === 'record' ? games.length : games.findIndex(g => g.id === action.gameId);
    if (index < 0) return { kind: 'not_found' };
    const pair = action.kind === 'record' ? currentPair : games[index].pair;
    if (!validResult(state, pair, action.input)) return { kind: 'invalid' };
    let firstRestTeamIndex: number | null = null;
    if (state.teamCount === 3 && index === 0) {
      if (action.kind === 'edit' && games.length > 1) {
        firstRestTeamIndex = games[0].firstRestTeamIndex;
        if (action.input.firstRestTeamIndex !== undefined && action.input.firstRestTeamIndex !== firstRestTeamIndex) return { kind: 'invalid', reason: 'rotation_locked' };
      } else {
        try { firstRestTeamIndex = resolveFirstRest(pair, action.input.score, action.input.firstRestTeamIndex); }
        catch { return { kind: 'invalid', reason: 'first_rest_required' }; }
      }
    } else if (action.input.firstRestTeamIndex !== undefined) return { kind: 'invalid' };
    const record = {
      ...(action.kind === 'record' ? { id: crypto.randomUUID(), sequence: games.length + 1, recordedAt: d.now, recordedBy: actorId } : games[index]),
      pair, score: action.input.score, scorers: [...action.input.scorers].sort((a, b) => a.signupId - b.signupId), assists: sortAssists(action.input.assists), firstRestTeamIndex,
      updatedAt: d.now, updatedBy: actorId,
    };
    if (action.kind === 'record') games.push(record); else games[index] = record;
    if (action.kind === 'record' || index === 0 && games.length === 1) currentPair = nextGamePair(state.teamCount, games);
    // A correction that changes who plays next makes the live score belong to other teams.
    if (action.kind === 'record' || currentPair.some((team, side) => team !== state.currentPair[side])) gameLiveJson = null;
  }
  const result = await commitGameCommand(d, ev, meta, { fingerprint, state: { ...state, games, currentPair }, startedAt: ev.startedAt, completedAt: ev.completedAt, gameLiveJson });
  if (result.kind === 'ok') await d.sync.request(eventId, { parts: ['event'] });
  // A result corrected after the final whistle rewrites the stories told about that match.
  if (result.kind === 'ok' && ev.completedAt !== null) await feedSafely(() => publishMatchFeed(d, eventId));
  return gameCommandResponse(d, eventId, result);
}

export const recordGameResult = (d: Deps, eventId: number, actorId: number, meta: GameMutationMeta, input: GameResultInput): Promise<GameCommandResult> => mutateGames(d, eventId, actorId, meta, { kind: 'record', input });
export const editGameResult = (d: Deps, eventId: number, gameId: string, actorId: number, meta: GameMutationMeta, input: GameResultInput): Promise<GameCommandResult> => mutateGames(d, eventId, actorId, meta, { kind: 'edit', gameId, input });
export const undoLastGame = (d: Deps, eventId: number, actorId: number, meta: GameMutationMeta): Promise<GameCommandResult> => mutateGames(d, eventId, actorId, meta, { kind: 'undo' });

export async function finishGameSession(d: Deps, eventId: number, actorId: number, meta: GameMutationMeta, participantSignupIds: number[]): Promise<GameCommandResult> {
  const ev = await getEvent(d.db, eventId);
  if (!ev) return { kind: 'not_found' };
  const ids = [...participantSignupIds].sort((a, b) => a - b);
  const fingerprint = JSON.stringify({ action: 'finish', participantSignupIds: ids });
  const previous = previousGameCommand(ev, meta, fingerprint);
  if (previous) {
    if (previous.kind === 'ok') { await recoverGameReview(d,eventId); await feedSafely(() => publishMatchFeed(d, eventId)); }
    return gameCommandResponse(d, eventId, previous);
  }
  if (ev.protocolVersion !== 1 || ev.status === 'cancelled') return { kind: 'closed' };
  const state = parseGameState(ev);
  if (!state || ev.startedAt === null) return { kind: 'not_started' };
  if (ev.completedAt !== null) return { kind: 'completed' };
  if (new Set(ids).size !== ids.length || ids.some(id => !state.roster.some(p => p.signupId === id)) || state.games.length > 0 && !ids.length) return { kind: 'invalid' };
  const bill = await getBillByEvent(d.db, eventId);
  const result = await commitGameCommand(d, ev, meta, {
    fingerprint, state: { ...state, finishParticipants: ids, finishedBy: actorId },
    startedAt: ev.startedAt, completedAt: Math.max(d.now, ev.startedAt), status: bill?.status === 'open' ? 'billing' : 'closed', reviewSyncPending:true, gameLiveJson: null,
  });
  if (result.kind === 'ok') {
    await recoverGameReview(d,eventId);
    await feedSafely(() => publishMatchFeed(d, eventId));
  }
  return gameCommandResponse(d, eventId, result);
}
