import { changeGoalCount, gameWonByGoals, runsScore, setGoalAssist, setGoalAuthor, teamAppearance, type EventDetailDto, type GamePair, type GameProtocolDto, type GoalRuns } from '@altynka/core';
import { Fragment, useState, type ReactNode } from 'react';
import { GoalPicker } from './GoalPicker';
import { SheetPlaceholder } from './SheetPlaceholder';
import { GameTeamName } from './GameTeamName';
import { useRevealAfter } from '../hooks/useRevealAfter';

type Props = {
  ev: EventDetailDto; protocol: GameProtocolDto; pair: GamePair; runs: GoalRuns; editable: boolean;
  /** With a limit the «+» of both sides is unavailable once a side has reached it. */
  maxGoals?: number;
  /** Gets an update of the latest runs, so quick taps batched together all land. */
  onChange: (update: (current: GoalRuns) => GoalRuns) => void;
  /** Rendered between the score steppers and the goal cards. */
  afterScore?: ReactNode;
  /** Rendered inside the goal cards fieldset, above the team sections. */
  goalsNotice?: ReactNode;
};

/** Score steppers and per-goal author/pass cards of one game; controlled by `runs`. */
export function GameScoreEntry({ ev, protocol, pair, runs, editable, maxGoals, onChange, afterScore, goalsNotice }: Props) {
  const [activeGoal,setActiveGoal] = useState<{side:number;index:number}|null>(null);
  const [activePass,setActivePass] = useState<{side:number;index:number}|null>(null);
  const [visibleGoals,setVisibleGoals] = useState([20,20]);
  const goals=runsScore(runs);
  // The first goal row fades in where its placeholder stood; rows already there when the block opens do not.
  const fade=[useRevealAfter(goals[0]>0),useRevealAfter(goals[1]>0)];
  const atLimit=maxGoals!==undefined && gameWonByGoals(goals,maxGoals);
  const totalGoals=goals[0]+goals[1];
  const assigned=pair.reduce((sum,team,side)=>sum+runs[side].reduce((n,run)=>n+(protocol.roster.some(p=>p.signupId===run.signupId && p.teamIndex===team)?run.goals:0),0),0);

  function score(side:number,delta:1|-1) {
    if(!editable) return;
    onChange(current=>changeGoalCount(current,side,delta));setActiveGoal(null);setActivePass(null);
  }

  return <>
    <fieldset className="game-score-fields" aria-label="Счёт матча" disabled={!editable}>
      {pair.map((team,side)=><Fragment key={team}>{side===1 && <span className="game-score-colon" aria-hidden="true">:</span>}<div className="game-score-side"><GameTeamName colors={ev.teams?.colors} index={team}/><div className={`game-score-buttons ${goals[side]>99?'game-score-long':''}`}><button type="button" aria-label={`Убрать гол команды ${teamAppearance(team, ev.teams?.colors).name}`} disabled={!editable || !goals[side]} onClick={()=>score(side,-1)}>−</button><output aria-label={`Голы команды ${teamAppearance(team, ev.teams?.colors).name}`} aria-live="polite" title={String(goals[side])}>{goals[side]}</output><button type="button" aria-label={`Добавить гол команды ${teamAppearance(team, ev.teams?.colors).name}`} disabled={!editable || atLimit || goals[side]===Number.MAX_SAFE_INTEGER} onClick={()=>score(side,1)}>+</button></div></div></Fragment>)}
    </fieldset>
    {goals.some(n=>n>99) && <p className="game-score-full">Счёт: {goals.join(':')}</p>}
    {afterScore}
    <fieldset className="game-scorer-fields" disabled={!editable}>
      <legend><span>Голы и пасы</span>{totalGoals>0 && <span className="game-goals-total">{assigned} из {totalGoals} указано</span>}</legend>
      <p className="game-goal-help">Добавь гол кнопкой «+», затем выбери автора. Пас необязателен — его можно указать позже.</p>
      {goalsNotice}
      {pair.map((team,side)=><section key={team} aria-label={`Авторы голов: ${teamAppearance(team, ev.teams?.colors).name}`} className="game-scorer-team">
        <h3><GameTeamName colors={ev.teams?.colors} index={team}/></h3>
        {goals[side]===0 && <SheetPlaceholder className="game-goal-placeholder" hint="Нажми «+» — появится строка гола"><div className="game-goal-row"><button type="button" className="game-goal-slot"><span className="game-goal-order">1.</span><span className="game-goal-identity">Кто забил?<small>Выбрать игрока</small></span><span aria-hidden="true">+</span></button></div></SheetPlaceholder>}
        {Array.from({length:Math.min(goals[side],visibleGoals[side])},(_,index)=>{
          const open=activeGoal?.side===side && activeGoal.index===index?'author':activePass?.side===side && activePass.index===index?'pass':null;
          return <GoalPicker key={index} ev={ev} protocol={protocol} team={team} runs={runs[side]} index={index} editable={editable}
            className={index===0 && fade[side] ? fade[side] : ''} open={open}
            onOpen={next=>{setActiveGoal(next==='author'?{side,index}:null);setActivePass(next==='pass'?{side,index}:null);}}
            onAuthor={signupId=>editable && onChange(current=>setGoalAuthor(current,side,index,signupId))}
            onAssist={signupId=>editable && onChange(current=>setGoalAssist(current,side,index,signupId))}/>;
        })}
        {goals[side]>visibleGoals[side] && <button type="button" className="btn-text game-more-goals" disabled={!editable} onClick={()=>setVisibleGoals(current=>current.map((n,i)=>i===side?n+20:n))}>Показать ещё голы</button>}
      </section>)}
    </fieldset>
  </>;
}
