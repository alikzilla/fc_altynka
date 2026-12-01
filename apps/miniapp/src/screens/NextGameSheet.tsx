import { inputFromGoalRuns, nextGamePair, resolveFirstRest, runsScore, teamAppearance, type EventDetailDto, type GameProtocolDto, type GamePair, type GameResult, type GameResultInput, type GoalRuns } from '@altynka/core';
import { useRef, useState } from 'react';
import { ActionSheet } from '../components/ActionSheet';
import { GameTeamName } from '../components/GameTeamName';
import { api, ApiError } from '../lib/api';
import { applyGameProtocol } from '../lib/gameLive';
import { clearGameAdvance, readGameAdvance, writeGameAdvance, type GameAdvanceDraft } from '../lib/gameDraft';
import { useMe } from '../state/me';

type Props = { ev: EventDetailDto; protocol: GameProtocolDto; runs: GoalRuns; onClose: () => void; onDone: () => void };

/** The pair after this game, or null while the first draw of three teams still waits for the sulifa choice. */
export function pairAfter(protocol: GameProtocolDto, input: GameResultInput): { pair: GamePair; rest: number | null } | null {
  const count = protocol.teamCount ?? 2;
  const pair = protocol.currentPair!;
  let firstRest: number | null = null;
  if (count === 3 && !protocol.games.length) {
    try { firstRest = resolveFirstRest(pair, input.score, input.firstRestTeamIndex); } catch { return null; }
  }
  const provisional = { pair, score: input.score, firstRestTeamIndex: firstRest } as GameResult;
  const next = nextGamePair(count, [...protocol.games, provisional]);
  return { pair: next, rest: count === 3 ? [0, 1, 2].find(t => !next.includes(t)) ?? null : null };
}

/**
 * «Записать игру N?»: the final score as it goes into the table, how many authors are known, and who plays next.
 * The request is kept on the device until the server answers, so «Повторить» never records the game twice.
 */
export function NextGameSheet({ ev, protocol: current, runs: shownRuns, onClose, onDone }: Props) {
  const me = useMe();
  // What the organizer confirms is what the sheet showed when it opened: a result recorded meanwhile by another
  // phone must not move this score onto the next pair. The server's revision check backs this up.
  const [protocol] = useState(current);
  const [runs] = useState(shownRuns);
  const changed = current.revision !== protocol.revision;
  const sequence = protocol.games.length + 1;
  const colors = ev.teams?.colors;
  const pair = protocol.currentPair!;
  const [saved] = useState(() => { const d = readGameAdvance(ev.id, me.userId); return d && d.gameSequence === sequence ? d : null; });
  const request = useRef<GameAdvanceDraft | null>(saved);
  const [retry, setRetry] = useState(saved !== null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locked = useRef(false);
  const score = saved ? saved.input.score : runsScore(runs);
  const sulifa = protocol.teamCount === 3 && !protocol.games.length && score[0] === score[1];
  const [rest, setRest] = useState<number | undefined>(saved?.input.firstRestTeamIndex);
  const input: GameResultInput = saved ? saved.input : { ...inputFromGoalRuns({ score: [0, 0], scorers: [] }, runs), ...(sulifa && rest !== undefined ? { firstRestTeamIndex: rest } : {}) };
  const total = score[0] + score[1];
  const assigned = input.scorers.reduce((n, s) => n + s.goals, 0);
  const after = pairAfter(protocol, input);

  async function record() {
    if (locked.current || sulifa && rest === undefined || changed && !retry) return;
    locked.current = true; setBusy(true); setError(null);
    request.current ??= { version: 1, requestId: crypto.randomUUID(), expectedRevision: protocol.revision, gameSequence: sequence, input };
    const sent = request.current;
    writeGameAdvance(ev.id, me.userId, sent);
    try {
      const reply = await api.send<{ protocol?: GameProtocolDto }>('POST', `/api/events/${ev.id}/games/results`, { requestId: sent.requestId, expectedRevision: sent.expectedRevision, ...sent.input });
      clearGameAdvance(ev.id, me.userId); request.current = null;
      if (reply?.protocol) applyGameProtocol(ev.id, reply.protocol);
      onDone();
    } catch (failure) {
      if (failure instanceof ApiError && failure.status >= 400 && failure.status < 500) {
        clearGameAdvance(ev.id, me.userId); request.current = null; setRetry(false);
        setError(failure.status === 409 ? 'Данные матча изменились. Проверь счёт и повтори.' : failure.status === 403 ? 'Изменять результаты может организатор этой группы.' : 'Проверь счёт и выбор по сулифа.');
      } else { setRetry(true); setError('Не удалось подтвердить запись. Повтори — игра не продублируется.'); }
    } finally { locked.current = false; setBusy(false); }
  }

  const footer = <>
    <button type="button" className="btn primary wide" disabled={busy || sulifa && rest === undefined || changed && !retry} onClick={record}>{busy ? 'Записываем…' : retry ? 'Повторить' : 'Записать и перейти'}</button>
    <p className="game-result-caption">Ошиблись — «Отменить последнюю запись» в меню «⋯»</p>
  </>;
  return <ActionSheet title={`Записать игру ${sequence}?`} onClose={onClose} busy={busy} footer={footer} className="next-game-sheet">
    <div className="next-game-score" role="group" aria-label={pair.map((team, side) => `${teamAppearance(team, colors).name} ${score[side]}`).join(', ')}>
      {pair.map((team, side) => <div key={team} className="next-game-side" style={{ order: side * 2 }}><GameTeamName colors={colors} index={team} /><b>{score[side]}</b></div>)}
      <span className="next-game-colon" aria-hidden="true">:</span>
    </div>
    {sulifa && <fieldset className="game-sulifa next-game-sulifa" disabled={busy || saved !== null}><legend>Кто сел по сулифа?</legend><p className="muted">Ничья остаётся в таблице. Выбери отдыхающую команду.</p><div className="game-sulifa-options">{pair.map(team => <label key={team}><input type="radio" name="next-sulifa" checked={rest === team} onChange={() => setRest(team)} /><GameTeamName colors={colors} index={team} /></label>)}</div></fieldset>}
    <dl className="next-game-facts">
      {total > 0 && assigned < total && <div><dt>Авторы</dt><dd>{assigned} из {total} — остальных можно указать позже</dd></div>}
      {after && <div><dt>Следующая пара</dt><dd><GameTeamName colors={colors} index={after.pair[0]} /> — <GameTeamName colors={colors} index={after.pair[1]} /></dd></div>}
      {after?.rest != null && <div><dt>Отдыхают</dt><dd><GameTeamName colors={colors} index={after.rest} /></dd></div>}
    </dl>
    {changed && !retry && !error && <p className="field-error" role="alert">Данные матча изменились — закрой шторку и проверь счёт.</p>}
    {error && <p className="field-error" role="alert">{error}</p>}
  </ActionSheet>;
}
