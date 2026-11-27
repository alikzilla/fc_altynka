import { GAME_GOAL_LIMIT, gameWonByGoals, runsScore, teamAppearance, type EventDetailDto, type GameProtocolDto, type GoalRuns } from '@altynka/core';
import { Fragment } from 'react';
import { gamePlayerName } from '../lib/gamePlayerName';
import { GameTeamName } from './GameTeamName';
import { useHeroMaterial } from '../lib/heroMaterial';

export type LiveSaveState = 'saved' | 'saving' | 'offline';

type Props = {
  ev: EventDetailDto; protocol: GameProtocolDto; runs: GoalRuns;
  /** The organizer's board: a frame per team with «+», the goals and «−». Without it the score is read-only. */
  editable: boolean;
  /** The game clock is running: a blinking mark beside «Счёт». */
  running: boolean;
  saveState: LiveSaveState;
  /** The live value exists on this device or the server: only then is the save state worth a line. */
  saved: boolean;
  onPlus?: (side: number) => void; onMinus?: (side: number) => void;
};

const SAVE_TEXT: Record<LiveSaveState, string> = { saved: 'Сохранено · видят все', saving: 'Сохраняем…', offline: 'Нет сети — отправим позже' };
const limitWord = (n: number) => n === 2 ? 'два' : String(n);

/** «Алихан (Дамир)» per goal, in card order; a scorer of several goals in a row reads «Алихан ×2». */
export function liveGoalLines(ev: EventDetailDto, protocol: GameProtocolDto, runs: GoalRuns, side: number, team: number): string[] {
  const name = (id: number | null | undefined) => {
    const person = id == null ? undefined : protocol.roster.find(p => p.signupId === id && p.teamIndex === team);
    return person ? gamePlayerName(person, protocol.roster, ev.main) : null;
  };
  return runs[side].flatMap(run => {
    const author = name(run.signupId);
    if (!author) return [];
    const pass = name(run.assist);
    return [`${author}${run.goals > 1 ? ` ×${run.goals}` : ''}${pass ? ` (${pass})` : ''}`];
  });
}

/**
 * The current pair as a scoreboard inside its blue card. The organizer gets a rounded frame per team: «+» on top
 * (opens the goal sheet), the goals, «−» below (takes the last goal back). At the goal limit both «+» rest and the
 * winner is named instead of the save state. Participants see the digits and who scored.
 */
export function LiveScoreBoard({ ev, protocol, runs, editable, running, saveState, saved, onPlus, onMinus }: Props) {
  const hero = useHeroMaterial('material-blue');
  const pair = protocol.currentPair!;
  const colors = ev.teams?.colors;
  const goals = runsScore(runs);
  const over = gameWonByGoals(goals);
  const winner = over ? teamAppearance(pair[goals[0] >= GAME_GOAL_LIMIT ? 0 : 1], colors).name : null;
  const kickoff = protocol.teamCount === 2 && !protocol.games.length ? protocol.kickoffTeamIndex ?? null : null;
  const chip = protocol.restingTeamIndex !== null ? { team: protocol.restingTeamIndex, text: 'Отдыхают' } : kickoff !== null ? { team: kickoff, text: 'С мячом начинают' } : null;
  const lines = editable ? null : pair.map((team, side) => liveGoalLines(ev, protocol, runs, side, team));
  const label = pair.map((team, side) => `${teamAppearance(team, colors).name} ${goals[side]}`).join(', ');
  return <section className={`card ${hero.className} game-current game-current-compact live-board`} style={hero.style} aria-label="Текущая игра">
    <div className="game-current-top">
      <p className="game-current-meta">Счёт{running && <span className="game-live" role="img" aria-label="Игра идёт" />}</p>
      {chip && <p className={`game-rest team-${teamAppearance(chip.team, colors).key}`}><span className="team-dot" aria-hidden="true" />{chip.text} {teamAppearance(chip.team, colors).name}</p>}
    </div>
    <div className={`live-score${editable ? '' : ' live-score-readonly'}`} role="group" aria-label={`Счёт игры: ${label}`}>
      {pair.map((team, side) => <Fragment key={team}>
        {side === 1 && <span className="live-score-colon" aria-hidden="true">:</span>}
        <div className="live-score-side">
          <GameTeamName colors={colors} index={team} />
          {editable
            ? <div className="live-score-frame">
              <button type="button" className="live-score-plus" aria-label={`Гол команды ${teamAppearance(team, colors).name}`} disabled={over} onClick={() => onPlus?.(side)}>+</button>
              <output aria-label={`Голы команды ${teamAppearance(team, colors).name}`} aria-live="polite">{goals[side]}</output>
              <button type="button" className="live-score-minus" aria-label={`Убрать последний гол команды ${teamAppearance(team, colors).name}`} disabled={!goals[side]} onClick={() => onMinus?.(side)}>−</button>
            </div>
            : <output className="live-score-digit" aria-label={`Голы команды ${teamAppearance(team, colors).name}`}>{goals[side]}</output>}
        </div>
      </Fragment>)}
    </div>
    {lines && lines.some(l => l.length) && <div className="live-score-goals">{lines.map((list, side) => <ul key={side} aria-label={`Голы: ${teamAppearance(pair[side], colors).name}`}>{list.map((line, k) => <li key={k}>{line}</li>)}</ul>)}</div>}
    {winner
      ? <p className="live-score-note live-score-winner" role="status">{winner} забили {limitWord(GAME_GOAL_LIMIT)} — игра окончена</p>
      : editable && saved && <p className={`live-score-note live-score-${saveState}`} role="status"><span className="live-score-dot" aria-hidden="true" />{SAVE_TEXT[saveState]}</p>}
  </section>;
}
