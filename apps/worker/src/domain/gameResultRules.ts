import type { GamePair, GameResultInput, GameState } from '@altynka/core';

/** Who may score and assist in a game: shared by recorded results and the live score. */
export function validResult(state: GameState, pair: GamePair, input: GameResultInput): boolean {
  if (input.score.length !== 2 || !input.score.every(n => Number.isSafeInteger(n) && n >= 0)) return false;
  if (new Set(input.scorers.map(p => p.signupId)).size !== input.scorers.length) return false;
  const totals = [0, 0];
  for (const goal of input.scorers) {
    if (!Number.isSafeInteger(goal.goals) || goal.goals <= 0) return false;
    const player = state.roster.find(p => p.signupId === goal.signupId);
    const side = player ? pair.indexOf(player.teamIndex) : -1;
    if (side < 0) return false;
    totals[side] += goal.goals;
    if (!Number.isSafeInteger(totals[side]) || totals[side] > input.score[side]) return false;
  }
  return validAssists(state, input);
}

/** An assist belongs to an attributed goal: a different player of the scorer's team, never more than the scorer's goals. */
function validAssists(state: GameState, input: GameResultInput): boolean {
  const assisted = new Map<number, number>();
  const pairs = new Set<string>();
  for (const a of input.assists ?? []) {
    if (!Number.isSafeInteger(a.goals) || a.goals <= 0 || a.scorerSignupId === a.assistSignupId) return false;
    const key = `${a.scorerSignupId}:${a.assistSignupId}`;
    if (pairs.has(key)) return false;
    pairs.add(key);
    const scored = input.scorers.find(s => s.signupId === a.scorerSignupId)?.goals ?? 0;
    const scorer = state.roster.find(p => p.signupId === a.scorerSignupId);
    const passer = state.roster.find(p => p.signupId === a.assistSignupId);
    if (!scorer || !passer || scorer.teamIndex !== passer.teamIndex) return false;
    const total = (assisted.get(a.scorerSignupId) ?? 0) + a.goals;
    if (total > scored) return false;
    assisted.set(a.scorerSignupId, total);
  }
  return true;
}
