import { assistAt, authorAt, changeGoalCount, runsScore, setGoalAssist, setGoalAuthor, teamAppearance, type EventDetailDto, type GameProtocolDto, type GoalRuns } from '@altynka/core';
import { useState } from 'react';
import { ActionSheet } from '../components/ActionSheet';
import { GoalPicker, type GoalPickerOpen } from '../components/GoalPicker';

/** «Гол Красных»: team names are plural adjectives; anything else falls back to «Гол команды «…»». */
export function goalTitle(teamName: string): string {
  const genitive = teamName.replace(/ые$/, 'ых').replace(/ие$/, 'их');
  return genitive === teamName ? `Гол команды «${teamName}»` : `Гол ${genitive}`;
}

/**
 * Puts one goal of `side` into the runs: a new goal (`index === null`) goes after the side's last one, an existing
 * goal keeps its place. A goal without an author has no pass.
 */
export function placeGoal(runs: GoalRuns, side: number, index: number | null, author: number | null, assist: number | null): GoalRuns {
  const at = index ?? runsScore(runs)[side];
  const withGoal = index === null ? changeGoalCount(runs, side, 1) : runs;
  return setGoalAssist(setGoalAuthor(withGoal, side, at, author), side, at, author === null ? null : assist);
}

type Props = {
  ev: EventDetailDto; protocol: GameProtocolDto; side: number; runs: GoalRuns;
  /** null: a new goal behind «+»; a number: an existing goal opened from the goals card. */
  index: number | null;
  onClose: () => void;
  /** Gets an update of the latest runs: the live score may have moved while the sheet was open. */
  onConfirm: (update: (current: GoalRuns) => GoalRuns) => void;
};

/**
 * Only the goal being entered: who scored and, once known, who passed. Nothing changes until «Засчитать гол»
 * (or «Сохранить» for an existing goal); closing the sheet leaves the score as it was.
 */
export function GoalSheet({ ev, protocol, side, runs, index, onClose, onConfirm }: Props) {
  const team = protocol.currentPair![side];
  const at = index ?? runsScore(runs)[side];
  const [author, setAuthor] = useState<number | null>(() => index === null ? null : authorAt(runs[side], index));
  const [assist, setAssist] = useState<number | null>(() => index === null ? null : assistAt(runs[side], index));
  const [open, setOpen] = useState<GoalPickerOpen>(index === null ? 'author' : null);
  const preview = placeGoal(runs, side, index, author, assist);
  const score = runsScore(index === null ? preview : runs);
  const fresh = index === null;
  const footer = <>
    <button type="button" className="btn primary wide" onClick={() => onConfirm(current => placeGoal(current, side, index, author, assist))}>{fresh ? 'Засчитать гол' : 'Сохранить'}</button>
    <p className="game-result-caption">Автора и пас можно указать позже</p>
  </>;
  return <ActionSheet title={goalTitle(teamAppearance(team, ev.teams?.colors).name)} description={fresh ? `Счёт станет ${score[0]} : ${score[1]}` : `Гол ${at + 1}`} onClose={onClose} footer={footer} className="goal-sheet">
    <GoalPicker ev={ev} protocol={protocol} team={team} runs={preview[side]} index={at} editable open={open} onOpen={setOpen}
      order={<span className={`team-${teamAppearance(team, ev.teams?.colors).key}`}><span className="team-dot" /></span>}
      onAuthor={setAuthor} onAssist={setAssist} />
  </ActionSheet>;
}
