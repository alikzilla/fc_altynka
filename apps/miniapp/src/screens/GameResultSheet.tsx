import { goalRunsFromInput, inputFromGoalRuns, resolveFirstRest, teamAppearance, type GoalRuns, type EventDetailDto, type GameProtocolDto, type GameResult, type GameResultInput } from '@altynka/core';
import { useEffect, useRef, useState } from 'react';
import { ActionSheet } from '../components/ActionSheet';
import { GameScoreEntry } from '../components/GameScoreEntry';
import { GameTeamName } from '../components/GameTeamName';
import { api, ApiError } from '../lib/api';
import { applyGameProtocol } from '../lib/gameLive';
import { clearGameDraft, readGameDraft, writeGameDraft, type GameResultDraft } from '../lib/gameDraft';
import { useMe } from '../state/me';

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
  const locked = useRef(false);
  const saved = useRef(false);
  // Only a draft the organizer has touched is kept: merely opening and closing the sheet leaves nothing behind.
  const dirty = useRef(restored !== null);
  useEffect(()=>{if(!saved.current && dirty.current) writeGameDraft(ev.id,me.userId,draft);},[ev.id,me.userId,draft]);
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
  const footer = <><button className="btn primary wide" disabled={busy || !draft.submitted && (!valid || !!stale)} onClick={save}>{busy?'Сохраняем…':draft.submitted?(stale?'Проверить сохранение':'Повторить сохранение'):'Сохранить результат'}</button><p className="game-result-caption">Автора и пас можно указать позже</p></>;
  return <ActionSheet title={game?`Результат игры ${game.sequence}`:'Результат игры'} onClose={onClose} busy={busy} footer={footer} className="game-result-sheet">
    {stale && <div className="game-draft-notice"><p>Данные матча изменились. {sameTarget?'Черновик этой игры остался от прежних данных':'Сохранён черновик другой игры'}: {teamAppearance(draft.pair[0], ev.teams?.colors).name} {draft.input.score.join(':')} {teamAppearance(draft.pair[1], ev.teams?.colors).name}.</p>{targetPair && <button className="btn wide" disabled={busy} onClick={()=>{clearGameDraft(ev.id,me.userId,draft.gameId);dirty.current=false;setDraft(fresh());setConflict(false);setError(null);}}>Начать новую запись</button>}</div>}
    <GameScoreEntry ev={ev} protocol={protocol} pair={draft.pair} runs={runs} editable={editable} onChange={next=>updateGoals(()=>next)}
      afterScore={<>
    {sulifa && <fieldset className="game-sulifa" disabled={!editable}><legend>Кто сел по сулифа?</legend><p className="muted">Ничья остаётся в таблице. Выбери отдыхающую команду.</p><div className="game-sulifa-options">{draft.pair.map(team=><label key={team}><input type="radio" name="sulifa" checked={draft.input.firstRestTeamIndex===team} onChange={()=>change({...draft.input,firstRestTeamIndex:team})}/><GameTeamName colors={ev.teams?.colors} index={team}/></label>)}</div></fieldset>}
      </>}
      goalsNotice={totals.some((n,side)=>n>draft.input.score[side]) && <div className="game-draft-notice"><p>В черновике указано больше авторских голов, чем в счёте. Проверь карточки и убери лишние голы.</p><button type="button" className="btn wide" disabled={!editable} onClick={()=>updateGoals(current=>current)}>Убрать лишние авторские голы</button></div>}/>
    {nextNames && <p className="muted">После исправления следующая пара: {nextNames}.</p>}
    {game?.sequence===1 && protocol.games.length>1 && <p className="muted">Пары уже сыгранных игр и исходное решение об отдыхе сохранятся.</p>}
    {draft.submitted && !stale && <p className="muted">Проверяем отправленный результат. После подтверждения откроется следующая игра.</p>}
    {error && <p className="field-error" role="alert">{error}</p>}
  </ActionSheet>;
}
