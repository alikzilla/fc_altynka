import { assistAt, authorAt, changeGoalCount, gameWonByGoals, runsScore, setGoalAssist, setGoalAuthor, teamAppearance, type EventDetailDto, type GamePair, type GameProtocolDto, type GoalRuns } from '@altynka/core';
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { SheetPlaceholder } from './SheetPlaceholder';
import { GameTeamName } from './GameTeamName';
import { useRevealAfter } from '../hooks/useRevealAfter';
import { gamePlayerName } from '../lib/gamePlayerName';

type Props = {
  ev: EventDetailDto; protocol: GameProtocolDto; pair: GamePair; runs: GoalRuns; editable: boolean;
  /** With a limit the «+» of both sides is unavailable once a side has reached it. */
  maxGoals?: number;
  onChange: (runs: GoalRuns) => void;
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
  const pickerId=useId();
  const picker=useRef<HTMLDivElement>(null);
  const goalButtons=useRef(new Map<string,HTMLButtonElement>());
  useEffect(()=>{if(activeGoal || activePass) picker.current?.querySelector<HTMLButtonElement>('button')?.focus();},[activeGoal,activePass]);
  const atLimit=maxGoals!==undefined && gameWonByGoals(goals,maxGoals);
  const totalGoals=goals[0]+goals[1];
  const assigned=pair.reduce((sum,team,side)=>sum+runs[side].reduce((n,run)=>n+(protocol.roster.some(p=>p.signupId===run.signupId && p.teamIndex===team)?run.goals:0),0),0);

  function score(side:number,delta:1|-1) {
    if(!editable) return;
    onChange(changeGoalCount(runs,side,delta));setActiveGoal(null);setActivePass(null);
  }
  function chooseAuthor(side:number,index:number,signupId:number|null) {
    if(!editable) return;
    onChange(setGoalAuthor(runs,side,index,signupId));
    setActiveGoal(null);
    goalButtons.current.get(`${side}:${index}`)?.focus();
  }
  function choosePass(side:number,index:number,signupId:number|null) {
    if(!editable) return;
    onChange(setGoalAssist(runs,side,index,signupId));
    setActivePass(null);
    goalButtons.current.get(`pass:${side}:${index}`)?.focus();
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
          const signupId=authorAt(runs[side],index);
          const person=protocol.roster.find(p=>p.signupId===signupId && p.teamIndex===team);
          const name=person?gamePlayerName(person,protocol.roster,ev.main):null;
          const expanded=activeGoal?.side===side && activeGoal.index===index;
          const passOpen=activePass?.side===side && activePass.index===index;
          const assistId=assistAt(runs[side],index);
          const passer=assistId===null?undefined:protocol.roster.find(p=>p.signupId===assistId && p.teamIndex===team);
          const passerName=passer?gamePlayerName(passer,protocol.roster,ev.main):null;
          const teamName=teamAppearance(team, ev.teams?.colors).name;
          // A player who scores twice in a row is common: offer the previous author in one tap.
          const previousId=index>0?authorAt(runs[side],index-1):null;
          const previous=signupId===null && previousId!==null && previousId!==undefined ? protocol.roster.find(p=>p.signupId===previousId && p.teamIndex===team) : undefined;
          return <div key={index} className={`game-goal-row${previous && !expanded ? ' with-repeat' : ''}${index===0 && fade[side] ? ` ${fade[side]}` : ''}`}>
            <button type="button" className={`game-goal-slot ${name?'assigned has-pass':''} ${expanded?'active':''}`} aria-label={`Гол ${index+1} команды ${teamAppearance(team, ev.teams?.colors).name}: ${name ?? 'выбрать автора'}`} aria-expanded={expanded} aria-controls={expanded?pickerId:undefined} disabled={!editable} ref={node=>{const key=`${side}:${index}`;if(node)goalButtons.current.set(key,node);else goalButtons.current.delete(key);}} onClick={()=>{setActivePass(null);setActiveGoal(expanded?null:{side,index});}}>
              <span className="game-goal-order">{index+1}.</span><span className="game-goal-identity">{name ?? 'Кто забил?'}<small>{name?'Нажми, чтобы изменить':'Выбрать игрока'}</small></span><span aria-hidden="true">{name?'✓':'+'}</span>
            </button>
            {name && <button type="button" className={`game-goal-pass ${passerName?'assigned':''} ${passOpen?'active':''}`} aria-label={`Пас к голу ${index+1} команды ${teamName}: ${passerName ?? 'выбрать'}`} aria-expanded={passOpen} aria-controls={passOpen?pickerId:undefined} disabled={!editable} ref={node=>{const key=`pass:${side}:${index}`;if(node)goalButtons.current.set(key,node);else goalButtons.current.delete(key);}} onClick={()=>{setActiveGoal(null);setActivePass(passOpen?null:{side,index});}}>
              <span className="game-goal-order" aria-hidden="true">↳</span><span className="game-goal-identity">Пас: {passerName ? <b>{passerName}</b> : 'выбрать'}</span><span aria-hidden="true">{passerName?'Изменить':'+'}</span>
            </button>}
            {passOpen && <div className="game-player-picker" id={pickerId} ref={picker} role="group" aria-label={`Выбрать пас к голу ${index+1} команды ${teamName}`} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setActivePass(null);goalButtons.current.get(`pass:${side}:${index}`)?.focus();}}}>
              {protocol.roster.filter(p=>p.teamIndex===team && p.signupId!==signupId).map(player=>{const playerName=gamePlayerName(player,protocol.roster,ev.main);return <button type="button" className="game-player-option" key={player.signupId} aria-label={playerName} aria-pressed={assistId===player.signupId} disabled={!editable} onClick={()=>choosePass(side,index,player.signupId)}><span className="game-player-initial" aria-hidden="true">{player.name[0]}</span><span>{playerName}{player.userId===null && <small className="muted">Гость</small>}</span><span aria-hidden="true">{assistId===player.signupId?'✓':''}</span></button>;})}
              <button type="button" className="game-player-option" aria-pressed={assistId===null} disabled={!editable} onClick={()=>choosePass(side,index,null)}>Без паса<span aria-hidden="true">{assistId===null?'✓':''}</span></button>
            </div>}
            {previous && !expanded && <button type="button" className="game-goal-repeat" disabled={!editable} onClick={()=>chooseAuthor(side,index,previous.signupId)}>{gamePlayerName(previous,protocol.roster,ev.main)} ещё раз</button>}
            {expanded && <div className="game-player-picker" id={pickerId} ref={picker} role="group" aria-label={`Выбрать автора гола команды ${teamAppearance(team, ev.teams?.colors).name}`} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setActiveGoal(null);goalButtons.current.get(`${side}:${index}`)?.focus();}}}>
              {protocol.roster.filter(p=>p.teamIndex===team).map(player=>{const playerName=gamePlayerName(player,protocol.roster,ev.main);return <button type="button" className="game-player-option" key={player.signupId} aria-label={playerName} aria-pressed={signupId===player.signupId} disabled={!editable} onClick={()=>chooseAuthor(side,index,player.signupId)}><span className="game-player-initial" aria-hidden="true">{player.name[0]}</span><span>{playerName}{player.userId===null && <small className="muted">Гость</small>}</span><span aria-hidden="true">{signupId===player.signupId?'✓':''}</span></button>;})}
              <button type="button" className="game-player-option" aria-pressed={signupId===null} disabled={!editable} onClick={()=>chooseAuthor(side,index,null)}>Оставить без автора<span aria-hidden="true">{signupId===null?'✓':''}</span></button>
            </div>}
          </div>;
        })}
        {goals[side]>visibleGoals[side] && <button type="button" className="btn-text game-more-goals" disabled={!editable} onClick={()=>setVisibleGoals(current=>current.map((n,i)=>i===side?n+20:n))}>Показать ещё голы</button>}
      </section>)}
    </fieldset>
  </>;
}
