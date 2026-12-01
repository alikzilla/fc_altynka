import { changeGoalCount, gameWonByGoals, runsScore, type EventDetailDto, type GameLiveDto, type GameProtocolDto } from '@altynka/core';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useParams } from 'wouter';
import { ActionSheet } from '../components/ActionSheet';
import { GameTeamName } from '../components/GameTeamName';
import { GameTimer } from '../components/GameTimer';
import { LiveGoalsCard } from '../components/LiveGoalsCard';
import { LiveScoreBoard } from '../components/LiveScoreBoard';
import { Icon } from '../components/Icon';
import { MatchAction } from '../components/MatchAction';
import { ConfirmButton, ErrorNote, Screen } from '../components/ui';
import { GameScreenSkeleton } from '../components/skeletons';
import { useGameTimer } from '../hooks/useGameTimer';
import { useLiveScore } from '../hooks/useLiveScore';
import { useResource } from '../hooks/useResource';
import { api } from '../lib/api';
import { applyGameProtocol } from '../lib/gameLive';
import { queryClient, resourceKey } from '../lib/queryClient';
import { GoalSheet } from './GoalSheet';
import { NextGameSheet } from './NextGameSheet';
import { FinishMatchSheet, undoLabel, useGameProtocolActions } from './gameProtocolActions';

const POLL_MS = 3000;
const HINT_KEY = 'altynka:game-screen-hint';

function hintSeen(): boolean {
  try { return localStorage.getItem(HINT_KEY) === '1'; } catch { return true; }
}

/** The current game on the sideline: pair, shared timer, result entry and a compact table. */
export function GameScreen() {
  const { id } = useParams<{ id: string }>();
  const [, navigate] = useLocation();
  const back = `/event/${id}?tab=games`;
  const path = `/api/events/${id}`;
  const { data: ev, error, loading, reload } = useResource<EventDetailDto>(path);
  const playing = ev?.gameProtocol?.state === 'playing';
  // A cached copy from before the coin toss must not bounce the screen back while its refresh is on the way.
  const leave = !!ev && !playing && !loading;
  // Seen playing here and then not: another phone finished or undid the start; the match page needs the whole card.
  const seenPlaying = useRef(false);
  if (playing) seenPlaying.current = true;
  useEffect(() => {
    if (!leave) return;
    if (seenPlaying.current) void queryClient.invalidateQueries({ queryKey: resourceKey(path) });
    navigate(back, { replace: true });
  }, [leave, back, navigate, path]);
  // Everyone sees the next pair and the timer within a few seconds; nothing is fetched while hidden.
  // The poll asks for the game alone (one row on the server); the match card was loaded once on opening.
  // On a slow pitch-side network a poll waits for the response still in flight instead of sending another.
  useEffect(() => {
    if (!playing) return;
    let inFlight = false;
    let alive = true;
    const poll = () => {
      if (inFlight || document.visibilityState !== 'visible') return;
      inFlight = true;
      api.get<GameLiveDto>(`/api/events/${id}/games`)
        .then(live => { if (alive) applyGameProtocol(id, live.protocol, live.serverNow); })
        .catch(() => { /* the next poll tries again */ })
        .finally(() => { inFlight = false; });
    };
    const timer = setInterval(poll, POLL_MS);
    document.addEventListener('visibilitychange', poll);
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', poll); };
  }, [playing, id]);
  if (ev && playing) return <GameView ev={ev} protocol={ev.gameProtocol!} reload={reload} back={back} />;
  return <Screen title="Игра" back={back} className="match-screen game-screen">
    {error ? <ErrorNote text={error.status === 404 ? 'Матч не найден' : 'Не получилось загрузить матч'} retry={reload} /> : (loading || !ev) && <GameScreenSkeleton />}
  </Screen>;
}

function GameView({ ev, protocol, reload, back }: { ev: EventDetailDto; protocol: GameProtocolDto; reload: () => void; back: string }) {
  const timer = useGameTimer(ev);
  const live = useLiveScore(ev);
  const [goal, setGoal] = useState<{ side: number; index: number | null } | null>(null);
  const [advance, setAdvance] = useState(false);
  const [menu, setMenu] = useState(false);
  const actions = useGameProtocolActions(ev, reload, () => setMenu(false));
  const { busy, error, pendingFinish } = actions;
  const sequence = protocol.games.length + 1;
  const colors = ev.teams?.colors;
  const record = protocol.canRecord;
  const score = runsScore(live.runs);
  const timeUp = timer.status !== 'waiting' && timer.remainingSec <= 0;
  const canAdvance = record && (gameWonByGoals(score) || timeUp);
  const unsaved = score[0] + score[1] > 0 ? { sequence, score } : null;
  // The wake-lock hint is for phones that play the signals: shown on the first visit that does, then never again.
  const [seen] = useState(hintSeen);
  const hint = !seen && (timer.canControl || timer.sound === 'on');
  useEffect(() => { if (hint) try { localStorage.setItem(HINT_KEY, '1'); } catch { /* shown again next time */ } }, [hint]);
  const date = new Date(`${ev.date}T12:00:00Z`);
  const day = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'long', weekday: 'long' }).format(date);
  const subtitle = day.charAt(0).toUpperCase() + day.slice(1);
  const openAdvance = () => { setMenu(false); setAdvance(true); };
  // A goal sheet belongs to its game: once another phone moves the match on, it closes instead of scoring the next one.
  useEffect(() => { setGoal(null); }, [sequence]);
  return <Screen title={`Игра ${sequence}`} subtitle={subtitle} back={back} className="match-screen game-screen">
    <div className="match-games game-screen-body">
      {protocol.currentPair && <LiveScoreBoard ev={ev} protocol={protocol} runs={live.runs} editable={record} running={timer.status === 'running'}
        saveState={live.saveState} saved={live.live !== null || live.pending}
        onPlus={side => setGoal({ side, index: null })} onMinus={side => live.change(current => changeGoalCount(current, side, -1))} />}
      {live.error && <p className="field-error live-score-error" role="alert">{live.error}</p>}
      <GameTimer view={timer} />
      {hint && <p className="muted game-screen-hint">Экран не погаснет сам. Можно заблокировать телефон — сигналы прозвучат.</p>}
      {record && protocol.currentPair && <LiveGoalsCard ev={ev} protocol={protocol} runs={live.runs} onOpen={(side, index) => setGoal({ side, index })} />}
      <section className="card material-graphite game-standings-section" aria-labelledby="game-screen-table-heading"><h2 id="game-screen-table-heading">Таблица</h2>
        <table className="game-standings game-screen-standings" aria-label="Таблица команд">
          <thead><tr><th scope="col">Команда</th><th scope="col"><abbr title="Игры">И</abbr></th><th scope="col">Очки</th></tr></thead>
          <tbody>{protocol.standings.map(t => <tr key={t.teamIndex}><th scope="row"><span className="game-rank">{t.rank}</span><GameTeamName colors={colors} index={t.teamIndex} /></th><td>{t.played}</td><td className="game-points">{t.points}</td></tr>)}</tbody>
        </table>
      </section>
    </div>
    {record && <MatchAction label="Протокол игры"><div className={`match-action-pair${canAdvance ? '' : ' match-action-only-more'}`}>
      {canAdvance && <button className="btn primary wide" onClick={event => { event.currentTarget.focus(); setAdvance(true); }}>К следующей игре</button>}
      <button className="btn match-action-more" aria-label="Действия" onClick={() => { actions.clearError(); setMenu(true); }}><Icon name="more" /></button>
    </div></MatchAction>}
    {goal && <GoalSheet ev={ev} protocol={protocol} side={goal.side} index={goal.index} runs={live.runs} onClose={() => setGoal(null)}
      onConfirm={update => { live.change(update); setGoal(null); }} />}
    {advance && <NextGameSheet ev={ev} protocol={protocol} runs={live.runs} onClose={() => setAdvance(false)} onDone={() => { live.discard(); setAdvance(false); }} />}
    {menu && <ActionSheet title="Протокол матча" onClose={() => setMenu(false)} busy={busy}>
      {protocol.currentPair && <button className="sheet-action" onClick={openAdvance}>К следующей игре</button>}
      {timer.status !== 'waiting' && <ConfirmButton className="sheet-action" label="Сбросить таймер" confirmLabel={`Сбросить таймер игры ${sequence}?`} disabled={busy} onConfirm={() => { timer.reset(); setMenu(false); }} />}
      {protocol.canUndo && !pendingFinish && <ConfirmButton className="sheet-action danger-text" label="Отменить последнюю запись" confirmLabel={undoLabel({ ...protocol, live: unsaved ? { gameSequence: sequence, updatedAt: 0, runs: live.runs } : null })} disabled={busy} onConfirm={actions.undo} />}
      {protocol.canFinish && <button className="sheet-action" onClick={actions.openFinish}>{pendingFinish ? 'Проверить завершение' : 'Завершить матч'}</button>}
      {error && <p className="field-error" role="alert">{error}</p>}
    </ActionSheet>}
    {actions.finishing && <FinishMatchSheet protocol={protocol} actions={actions} unsaved={unsaved} />}
  </Screen>;
}
