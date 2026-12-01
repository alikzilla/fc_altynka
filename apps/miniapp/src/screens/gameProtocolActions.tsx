import { runsScore, type EventDetailDto, type GameProtocolDto, type GameScore } from '@altynka/core';
import { useEffect, useRef, useState } from 'react';
import { ActionSheet } from '../components/ActionSheet';
import { api, ApiError } from '../lib/api';
import { applyGameProtocol } from '../lib/gameLive';
import { clearGameFinish, readGameFinish, writeGameFinish, type GameFinishDraft } from '../lib/gameDraft';
import { useMe } from '../state/me';

/**
 * Undo of the last result and finishing the match, shared by the games tab and the game screen.
 * `closeMenu` closes the host's «Протокол матча» sheet after a successful undo, when finishing opens and once
 * the match is completed.
 */
export function useGameProtocolActions(ev: EventDetailDto, reload: () => void, closeMenu: () => void) {
  const me=useMe();
  const protocol=ev.gameProtocol;
  const [finishing,setFinishing]=useState(false);
  const [selected,setSelected]=useState<number[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const locked=useRef(false);
  const [pendingFinish,setPendingFinish]=useState<GameFinishDraft|null>(()=>readGameFinish(ev.id,me.userId));
  const finishRequest=useRef<GameFinishDraft|null>(pendingFinish);
  const undoRequest=useRef<{requestId:string;expectedRevision:number}|null>(null);
  const close=useRef(closeMenu);
  close.current=closeMenu;
  useEffect(()=>{
    if(protocol?.state==='completed'){
      clearGameFinish(ev.id,me.userId);finishRequest.current=null;setPendingFinish(null);setFinishing(false);close.current();setError(null);
    }
  },[protocol?.state,ev.id,me.userId]);
  async function finish() {
    if(locked.current) return;
    locked.current=true; setBusy(true); setError(null);
    finishRequest.current ??= {version:1,requestId:crypto.randomUUID(),expectedRevision:protocol!.revision,participantSignupIds:[...selected]};
    const command=finishRequest.current;setPendingFinish(command);writeGameFinish(ev.id,me.userId,command);
    try {
      const {version:_version,...body}=command;
      await api.send('POST',`/api/events/${ev.id}/games/finish`,body);
      finishRequest.current=null;setPendingFinish(null);clearGameFinish(ev.id,me.userId);setFinishing(false);reload();
    } catch(failure) {
      setError(failure instanceof ApiError && failure.status===409?'Данные матча изменились. Проверь участников и повтори завершение.':'Не удалось подтвердить завершение. Повтори отправку с теми же участниками.');
      if(failure instanceof ApiError && failure.status>=400 && failure.status<500){finishRequest.current=null;setPendingFinish(null);clearGameFinish(ev.id,me.userId);reload();}
    } finally {locked.current=false;setBusy(false);}
  }
  async function undo() {
    if(locked.current) return;
    locked.current=true;setBusy(true);setError(null);
    undoRequest.current ??= {requestId:crypto.randomUUID(),expectedRevision:protocol!.revision};
    try {const reply=await api.send<{protocol?:GameProtocolDto}>('POST',`/api/events/${ev.id}/games/undo`,undoRequest.current);undoRequest.current=null;close.current();if(reply?.protocol) applyGameProtocol(ev.id,reply.protocol); else reload();}
    catch(failure){setError('Не получилось отменить запись. Повтори отправку.');if(failure instanceof ApiError && failure.status<500){undoRequest.current=null;reload();}}
    finally{locked.current=false;setBusy(false);}
  }
  function openFinish(){
    setError(null);close.current();
    const appeared=new Set(protocol!.games.flatMap(g=>[...g.pair]));
    setSelected(finishRequest.current?.participantSignupIds ?? protocol!.roster.filter(p=>!protocol!.games.length || appeared.has(p.teamIndex)).map(p=>p.signupId));setFinishing(true);
  }
  return {
    busy, error, pendingFinish, finishing, selected,
    clearError:()=>setError(null), setSelected, closeFinish:()=>setFinishing(false), finish, undo, openFinish,
  };
}

export type GameProtocolActions = ReturnType<typeof useGameProtocolActions>;

/** The current game's live score when it has goals: undo and finishing would drop it. */
export function unsavedGame(protocol: GameProtocolDto): { sequence: number; score: GameScore } | null {
  const live = protocol.live;
  if (!live) return null;
  const score = runsScore(live.runs);
  return score[0] + score[1] > 0 ? { sequence: live.gameSequence, score } : null;
}

/** «Отменить последнюю запись» asks this; a live score of the next game goes away with the undo and says so. */
export function undoLabel(protocol: GameProtocolDto): string {
  const last = protocol.games.at(-1)?.sequence;
  const unsaved = unsavedGame(protocol);
  return unsaved ? `Убрать результат игры ${last}? Счёт игры ${unsaved.sequence} (${unsaved.score.join(':')}) тоже пропадёт.` : `Убрать результат игры ${last}?`;
}

/** «Завершить матч»: who played gets the survey; the command survives closing and an ambiguous answer. */
export function FinishMatchSheet({ protocol, actions, unsaved = unsavedGame(protocol) }: { protocol: GameProtocolDto; actions: GameProtocolActions; unsaved?: { sequence: number; score: GameScore } | null }) {
  const { busy, pendingFinish, selected, setSelected, error } = actions;
  return <ActionSheet title="Завершить матч" onClose={actions.closeFinish} busy={busy} footer={<button className="btn primary wide" disabled={busy || protocol.games.length>0 && !selected.length} onClick={actions.finish}>{busy?'Завершаем…':pendingFinish?'Повторить завершение':'Подтвердить завершение'}</button>}>
    {unsaved && <p className="finish-unsaved" role="note">Игра {unsaved.sequence} ({unsaved.score.join(':')}) не записана — она не попадёт в таблицу.</p>}
    <p className="muted">Отметь тех, кто играл. Им откроется опрос. Составы и оплата сохранятся.</p>
    <fieldset className="form-fields finish-roster" disabled={busy || pendingFinish!==null}>{protocol.roster.map(person=><label className="finish-person" key={person.signupId}><input type="checkbox" checked={selected.includes(person.signupId)} onChange={e=>setSelected(ids=>e.target.checked?[...ids,person.signupId]:ids.filter(id=>id!==person.signupId))}/><span>{person.name}{person.userId===null && <small className="muted"> · гость</small>}</span></label>)}</fieldset>
    {!protocol.games.length && <p className="muted">Если никто не играл, убери все отметки — матч завершится без опроса.</p>}
    {error && <p className="field-error" role="alert">{error}</p>}
  </ActionSheet>;
}
