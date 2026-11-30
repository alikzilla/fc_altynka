import { resolveFirstRest, teamAppearance, type EventDetailDto, type GameProtocolDto, type GameResult, type GameResultInput } from '@altynka/core';
import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { ActionSheet } from '../components/ActionSheet';
import { SheetPlaceholder } from '../components/SheetPlaceholder';
import { GameTeamName } from '../components/GameTeamName';
import { api, ApiError } from '../lib/api';
import { applyGameProtocol } from '../lib/gameLive';
import { clearGameDraft, readGameDraft, writeGameDraft, type GameResultDraft } from '../lib/gameDraft';
import { useMe } from '../state/me';
import { useRevealAfter } from '../hooks/useRevealAfter';
import { gamePlayerName } from '../lib/gamePlayerName';
import { assistAt, authorAt, changeGoalCount, goalRunsFromInput, inputFromGoalRuns, setGoalAssist, setGoalAuthor, type GoalRuns } from '../lib/gameGoalRuns';

type Props = { ev: EventDetailDto; protocol: GameProtocolDto; game: GameResult | null; onClose: () => void; onSaved: () => void; reload: () => void };

export function GameResultSheet({ ev, protocol, game, onClose, onSaved, reload }: Props) {
  const me = useMe();
  function fresh(): GameResultDraft {
    return { version:1,gameId:game?.id ?? null,pair:game?.pair ?? protocol.currentPair!,revision:protocol.revision,requestId:crypto.randomUUID(),submitted:false,
      input:{score:game?.score ?? [0,0],scorers:game?.scorers ?? [],...(game?.sequence===1 && protocol.games.length===1 && game.firstRestTeamIndex!==null ? {firstRestTeamIndex:game.firstRestTeamIndex} : {})},
    };
  }
  const [restored] = useState(()=>readGameDraft(ev.id,me.userId,game?.id ?? null));
  const [draft,setDraft] = useState<GameResultDraft>(()=>restored ?? fresh());
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState<string|null>(null);
  const [conflict,setConflict] = useState(false);
  const [activeGoal,setActiveGoal] = useState<{side:number;index:number}|null>(null);
  const [activePass,setActivePass] = useState<{side:number;index:number}|null>(null);
  const [visibleGoals,setVisibleGoals] = useState([20,20]);
  // The first goal row fades in where its placeholder stood; rows already there when the sheet opens do not.
  const fade=[useRevealAfter(draft.input.score[0]>0),useRevealAfter(draft.input.score[1]>0)];
  const pickerId=useId();
  const picker=useRef<HTMLDivElement>(null);
  const goalButtons=useRef(new Map<string,HTMLButtonElement>());
  const locked = useRef(false);
  const saved = useRef(false);
  // Only a draft the organizer has touched is kept: merely opening and closing the sheet leaves nothing behind.
  const dirty = useRef(restored !== null);
  useEffect(()=>{if(!saved.current && dirty.current) writeGameDraft(ev.id,me.userId,draft);},[ev.id,me.userId,draft]);
  useEffect(()=>{if(activeGoal || activePass) picker.current?.querySelector<HTMLButtonElement>('button')?.focus();},[activeGoal,activePass]);
  const targetPair = game?.pair ?? protocol.currentPair;
  const stale = conflict || draft.gameId !== (game?.id ?? null) || draft.revision !== protocol.revision || !targetPair || draft.pair.some((n,i)=>n!==targetPair[i]);
  const sameTarget = draft.gameId === (game?.id ?? null) && !!targetPair && draft.pair.every((n,i)=>n===targetPair[i]);
  const editable = !busy && !stale && !draft.submitted;
  const runs=draft.goalRuns ?? goalRunsFromInput(draft.input,draft.pair,protocol.roster);
  const first = game ? game.sequence===1 : protocol.games.length===0;
  const sulifa = protocol.teamCount===3 && first && (!game || protocol.games.length===1) && draft.input.score[0]===draft.input.score[1];
  const totals = draft.pair.map(team=>draft.input.scorers.reduce((sum,g)=>sum+(protocol.roster.find(p=>p.signupId===g.signupId)?.teamIndex===team?g.goals:0),0));
  const valid = draft.input.score.every(n=>Number.isSafeInteger(n)&&n>=0) && totals.every((n,i)=>n<=draft.input.score[i]) && (!sulifa || draft.input.firstRestTeamIndex!==undefined && draft.pair.includes(draft.input.firstRestTeamIndex));

  function change(input: GameResultInput) {
    if (!editable) return;
    dirty.current=true; setError(null); setDraft(current=>({...current,input}));
  }
  function updateGoals(update:(current:GoalRuns)=>GoalRuns) {
    if(!editable) return;
    dirty.current=true; setError(null);
    setDraft(current=>{
      const goalRuns=update(current.goalRuns ?? goalRunsFromInput(current.input,current.pair,protocol.roster));
      return {...current,goalRuns,input:inputFromGoalRuns(current.input,goalRuns)};
    });
  }
  function score(side:number,delta:1|-1) {
    updateGoals(current=>changeGoalCount(current,side,delta));setActiveGoal(null);setActivePass(null);
  }
  function chooseAuthor(side:number,index:number,signupId:number|null) {
    updateGoals(current=>setGoalAuthor(current,side,index,signupId));
    setActiveGoal(null);
    goalButtons.current.get(`${side}:${index}`)?.focus();
  }
  function choosePass(side:number,index:number,signupId:number|null) {
    updateGoals(current=>setGoalAssist(current,side,index,signupId));
    setActivePass(null);
    goalButtons.current.get(`pass:${side}:${index}`)?.focus();
  }
  async function save() {
    if (locked.current || !draft.submitted && (stale || !valid)) return;
    locked.current=true; dirty.current=true; setBusy(true); setError(null);
    const input:GameResultInput = {...draft.input};
    if (!draft.submitted && !sulifa) delete input.firstRestTeamIndex;
    const sent = {...draft,input,submitted:true};
    setDraft(sent); writeGameDraft(ev.id,me.userId,sent);
    try {
      const path=sent.gameId ? `/api/events/${ev.id}/games/results/${encodeURIComponent(sent.gameId)}` : `/api/events/${ev.id}/games/results`;
      const reply=await api.send<{protocol?:GameProtocolDto}>(sent.gameId?'PATCH':'POST',path,{requestId:sent.requestId,expectedRevision:sent.revision,...sent.input});
      // The reply carries the new protocol: the screen shows it without reading the whole match card again.
      if(reply?.protocol) applyGameProtocol(ev.id,reply.protocol);
      saved.current=true; clearGameDraft(ev.id,me.userId,sent.gameId); onSaved();
    } catch (failure) {
      if (failure instanceof ApiError && failure.status>=400 && failure.status<500) {
        setDraft(current=>({...current,submitted:false,requestId:crypto.randomUUID()}));
        if (failure.status===409) { setConflict(true); reload(); setError('Данные матча изменились. Обнови запись перед сохранением.'); }
        else setError(failure.status===403?'Изменять результаты может организатор этой группы.':'Проверь результат, забивших и выбор по сулифа.');
      } else setError('Не удалось подтвердить сохранение. Повтори отправку — игра не продублируется.');
    } finally { locked.current=false; setBusy(false); }
  }

  let nextNames:string|null = null;
  if (game?.sequence===1 && protocol.games.length===1 && protocol.teamCount===3 && valid) {
    const rest=resolveFirstRest(draft.pair,draft.input.score,sulifa?draft.input.firstRestTeamIndex:undefined);
    nextNames=[0,1,2].filter(t=>t!==rest).map(t=>teamAppearance(t, ev.teams?.colors).name).join(' — ');
  }
  const totalGoals=draft.input.score[0]+draft.input.score[1];
  const assigned=totals[0]+totals[1];
  const footer = <><button className="btn primary wide" disabled={busy || !draft.submitted && (!valid || !!stale)} onClick={save}>{busy?'Сохраняем…':draft.submitted?(stale?'Проверить сохранение':'Повторить сохранение'):'Сохранить результат'}</button><p className="game-result-caption">Автора и пас можно указать позже</p></>;
  return <ActionSheet title={game?`Результат игры ${game.sequence}`:'Результат игры'} onClose={onClose} busy={busy} footer={footer} className="game-result-sheet">
    {stale && <div className="game-draft-notice"><p>Данные матча изменились. {sameTarget?'Черновик этой игры остался от прежних данных':'Сохранён черновик другой игры'}: {teamAppearance(draft.pair[0], ev.teams?.colors).name} {draft.input.score.join(':')} {teamAppearance(draft.pair[1], ev.teams?.colors).name}.</p>{targetPair && <button className="btn wide" disabled={busy} onClick={()=>{clearGameDraft(ev.id,me.userId,draft.gameId);dirty.current=false;setDraft(fresh());setConflict(false);setError(null);}}>Начать новую запись</button>}</div>}
    <fieldset className="game-score-fields" aria-label="Счёт матча" disabled={!editable}>
      {draft.pair.map((team,side)=><Fragment key={team}>{side===1 && <span className="game-score-colon" aria-hidden="true">:</span>}<div className="game-score-side"><GameTeamName colors={ev.teams?.colors} index={team}/><div className={`game-score-buttons ${draft.input.score[side]>99?'game-score-long':''}`}><button type="button" aria-label={`Убрать гол команды ${teamAppearance(team, ev.teams?.colors).name}`} disabled={!editable || !draft.input.score[side]} onClick={()=>score(side,-1)}>−</button><output aria-label={`Голы команды ${teamAppearance(team, ev.teams?.colors).name}`} aria-live="polite" title={String(draft.input.score[side])}>{draft.input.score[side]}</output><button type="button" aria-label={`Добавить гол команды ${teamAppearance(team, ev.teams?.colors).name}`} disabled={!editable || draft.input.score[side]===Number.MAX_SAFE_INTEGER} onClick={()=>score(side,1)}>+</button></div></div></Fragment>)}
    </fieldset>
    {draft.input.score.some(n=>n>99) && <p className="game-score-full">Счёт: {draft.input.score.join(':')}</p>}
    {sulifa && <fieldset className="game-sulifa" disabled={!editable}><legend>Кто сел по сулифа?</legend><p className="muted">Ничья остаётся в таблице. Выбери отдыхающую команду.</p><div className="game-sulifa-options">{draft.pair.map(team=><label key={team}><input type="radio" name="sulifa" checked={draft.input.firstRestTeamIndex===team} onChange={()=>change({...draft.input,firstRestTeamIndex:team})}/><GameTeamName colors={ev.teams?.colors} index={team}/></label>)}</div></fieldset>}
    <fieldset className="game-scorer-fields" disabled={!editable}>
      <legend><span>Голы и пасы</span>{totalGoals>0 && <span className="game-goals-total">{assigned} из {totalGoals} указано</span>}</legend>
      <p className="game-goal-help">Добавь гол кнопкой «+», затем выбери автора. Пас необязателен — его можно указать позже.</p>
      {totals.some((n,side)=>n>draft.input.score[side]) && <div className="game-draft-notice"><p>В черновике указано больше авторских голов, чем в счёте. Проверь карточки и убери лишние голы.</p><button type="button" className="btn wide" disabled={!editable} onClick={()=>updateGoals(current=>current)}>Убрать лишние авторские голы</button></div>}
      {draft.pair.map((team,side)=><section key={team} aria-label={`Авторы голов: ${teamAppearance(team, ev.teams?.colors).name}`} className="game-scorer-team">
        <h3><GameTeamName colors={ev.teams?.colors} index={team}/></h3>
        {draft.input.score[side]===0 && <SheetPlaceholder className="game-goal-placeholder" hint="Нажми «+» — появится строка гола"><div className="game-goal-row"><button type="button" className="game-goal-slot"><span className="game-goal-order">1.</span><span className="game-goal-identity">Кто забил?<small>Выбрать игрока</small></span><span aria-hidden="true">+</span></button></div></SheetPlaceholder>}
        {Array.from({length:Math.min(draft.input.score[side],visibleGoals[side])},(_,index)=>{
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
        {draft.input.score[side]>visibleGoals[side] && <button type="button" className="btn-text game-more-goals" disabled={!editable} onClick={()=>setVisibleGoals(current=>current.map((n,i)=>i===side?n+20:n))}>Показать ещё голы</button>}
      </section>)}
    </fieldset>
    {nextNames && <p className="muted">После исправления следующая пара: {nextNames}.</p>}
    {game?.sequence===1 && protocol.games.length>1 && <p className="muted">Пары уже сыгранных игр и исходное решение об отдыхе сохранятся.</p>}
    {draft.submitted && !stale && <p className="muted">Проверяем отправленный результат. После подтверждения откроется следующая игра.</p>}
    {error && <p className="field-error" role="alert">{error}</p>}
  </ActionSheet>;
}
