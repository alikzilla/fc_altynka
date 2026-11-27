import { calculateAssists, plural, runsScore, teamAppearance, type EventDetailDto, type GameProtocolDto, type GameResult } from '@altynka/core';
import { Fragment, useMemo, useState } from 'react';
import { Link } from 'wouter';
import { ActionSheet } from '../components/ActionSheet';
import { CurrentPair } from '../components/CurrentPair';
import { MatchPodium } from '../components/MatchPodium';
import { PointsHint } from '../components/PointsHint';
import { GameTeamName } from '../components/GameTeamName';
import { MatchAction } from '../components/MatchAction';
import { ConfirmButton, EmptyState } from '../components/ui';
import { Icon } from '../components/Icon';
import { GameResultSheet } from './GameResultSheet';
import { gamePlayerName } from '../lib/gamePlayerName';
import { FinishMatchSheet, undoLabel, useGameProtocolActions } from './gameProtocolActions';
import { clockText } from '../components/GameTimer';
import { useGamePoll } from '../hooks/useGamePoll';
import { useTimerClock, type TimerClock } from '../hooks/useTimerClock';
import { useMe } from '../state/me';
import { useHeroMaterial } from '../lib/heroMaterial';

/** One line per run of goals with the same author and pass: «Али ×2 (Дамир)». */
type GoalLine = { author: string; pass: string | null };
function goalLines(protocol: GameProtocolDto, game: GameResult, team: number, ev: EventDetailDto): GoalLine[] {
  const lines:GoalLine[]=[];
  const name=(signupId:number)=>{const person=protocol.roster.find(p=>p.signupId===signupId);return person?gamePlayerName(person,protocol.roster,ev.main):null;};
  const times=(n:number)=>n>1?` ×${n}`:'';
  let known=0;
  for(const g of game.scorers) {
    const person=protocol.roster.find(p=>p.signupId===g.signupId && p.teamIndex===team);
    if(!person) continue;
    const scorer=gamePlayerName(person,protocol.roster,ev.main);
    let left=g.goals;known+=g.goals;
    for(const a of game.assists ?? []) {
      if(a.scorerSignupId!==g.signupId || !left) continue;
      const n=Math.min(left,a.goals);left-=n;
      const passer=name(a.assistSignupId);
      lines.push({author:`${scorer}${times(n)}`,pass:passer});
    }
    if(left) lines.push({author:`${scorer}${times(left)}`,pass:null});
  }
  const missing=game.score[game.pair.indexOf(team)]-known;
  if(missing>0) lines.push({author:`${missing} ${plural(missing,'гол','гола','голов')} без автора`,pass:null});
  return lines;
}

function GameResults({games,protocol,ev,onEdit}:{games:readonly GameResult[];protocol:GameProtocolDto;ev:EventDetailDto;onEdit:(game:GameResult)=>void}) {
  return <ol className="game-results">{games.map(game=>{
    const [a,b]=game.score;
    const tone=(side:0|1)=>a===b?'':(side===0?a>b:b>a)?'game-winner':'game-loser';
    const goals=game.pair.map(team=>goalLines(protocol,game,team,ev));
    const scoreless=!goals[0].length && !goals[1].length;
    // Score first; under it one line with each side's scorers at the edges and «Игра N» between them. Whoever may
    // edit taps the game itself: a transparent button over the row carries the edit command.
    return <li key={game.id} className={`game-result${protocol.canEdit?' editable':''}`}>
      {protocol.canEdit && <button className="game-result-open" aria-label={`Изменить результат игры ${game.sequence}`} onClick={event=>{event.currentTarget.focus();onEdit(game);}}/>}
      <div className="game-result-pair"><span className={tone(0)}><GameTeamName colors={ev.teams?.colors} index={game.pair[0]}/></span><strong className="game-score-pill">{a}:{b}</strong><span className={tone(1)}><GameTeamName colors={ev.teams?.colors} index={game.pair[1]}/></span></div>
      <div className="game-goal-columns">
        {game.pair.map((team,side)=><ul key={team} aria-label={`Голы: ${teamAppearance(team, ev.teams?.colors).name}`} style={{order:side*2}}>{goals[side].length?goals[side].map((line,k)=><li key={k}>{line.author}{line.pass && <small> ({line.pass})</small>}</li>):!scoreless && <li className="game-goal-none">—</li>}</ul>)}
        <span className="game-result-number">Игра {game.sequence}</span>
      </div>
    </li>;
  })}</ol>;
}

/** Match leaders: goals by default, passes on demand; ties share a place. */
function GameLeaders({protocol,ev}:{protocol:GameProtocolDto;ev:EventDetailDto}) {
  const [board,setBoard]=useState<'goals'|'assists'>('goals');
  const assists=useMemo(()=>calculateAssists(protocol.roster,protocol.games),[protocol.roster,protocol.games]);
  const rows=board==='goals'?protocol.scorers.map(p=>({...p,value:p.goals})):assists.map(p=>({...p,value:p.assists}));
  return <section className="card material-graphite game-bombardiers" aria-labelledby="game-scorers-heading">
    <div className="game-leaders-heading"><h2 id="game-scorers-heading">{board==='goals'?'Бомбардиры':'Ассистенты'}</h2>
      <div className="tabs game-leaders-switch" role="group" aria-label="Показатель">{([['goals','Голы'],['assists','Пасы']] as const).map(([key,text])=><button type="button" key={key} className={board===key?'on':''} aria-pressed={board===key} onClick={()=>setBoard(key)}>{text}</button>)}</div>
    </div>
    {rows.length?<ol className="game-scorers-list">{rows.map(p=><li key={p.signupId}><span className={`game-medal ${p.rank===1?'gold':''}`}>{p.rank}</span><span className="game-scorer-identity">{gamePlayerName(p,protocol.roster,ev.main)}<small className={`muted team-${teamAppearance(p.teamIndex, ev.teams?.colors).key}`}><span className="team-dot" aria-hidden="true"/>{teamAppearance(p.teamIndex, ev.teams?.colors).name}{p.userId===null?' · гость':''}</small></span><b>{p.value}</b></li>)}</ol>
      :<p className="muted">{board==='goals'?'Авторы голов пока не указаны.':'Пасы пока не указаны.'}</p>}
  </section>;
}

/** «Открыть игру», or while the game has a timer its time: ▶ 4:37 running, ❚❚ 2:05 paused, «Время +0:23» after the whistle. */
function OpenGame({ ev, clock, primary }: { ev: EventDetailDto; clock: TimerClock | null; primary: boolean }) {
  const className=`btn wide${primary?' primary':''}`;
  if(!clock) return <Link className={className} href={`/event/${ev.id}/game`}>Открыть игру</Link>;
  const over=clock.status==='running' && clock.remainingSec<=0;
  const left=clockText(Math.ceil(Math.max(clock.remainingSec,0)));
  const added=clockText(Math.floor(Math.max(-clock.remainingSec,0)));
  const label=over?`Открыть игру, добавленное время ${added}`:clock.status==='paused'?`Открыть игру, пауза, ${left}`:`Открыть игру, осталось ${left}`;
  return <Link className={`${className} game-open-clock`} href={`/event/${ev.id}/game`} aria-label={label}>
    {over?<span>Время +{added}</span>:<><Icon name={clock.status==='paused'?'pause':'play'}/><span>{left}</span></>}
  </Link>;
}

export function MatchGames({ ev, reload }: { ev: EventDetailDto; reload: () => void }) {
  const protocol=ev.gameProtocol;
  const me=useMe();
  // The tab follows the game every 10 s while it is played and visible; the time ticks on the phone between polls.
  useGamePoll(ev.id,protocol?.state==='playing',10_000);
  const clock=useTimerClock(ev);
  const hero=useHeroMaterial('material-blue');
  const [result,setResult]=useState<GameResult|null|undefined>(undefined);
  const [menu,setMenu]=useState(false);
  const [history,setHistory]=useState(false);
  const actions=useGameProtocolActions(ev,reload,()=>setMenu(false));
  const {busy,error,pendingFinish}=actions;
  if(!protocol || protocol.state==='legacy') return <EmptyState icon="ball" title="Протокол не велся" text="В этом матче результаты коротких игр не записывались."/>;
  if(protocol.state==='not_started') return <EmptyState icon="ball" title="Матч ещё не начался" text="После подтверждения составов организатор начнёт матч. Здесь появятся пары, результаты и таблица." action={<Link className="btn" href={`/event/${ev.id}?tab=teams`}>К составам</Link>}/>;
  const active=protocol.state==='playing';
  // The time itself lives on the game screen; here a blinking mark only says the clock is running right now.
  const live=!!protocol.timer && protocol.timer.pausedAt===null;
  const openMenu=()=>{actions.clearError();setMenu(true);};
  const score=protocol.live?runsScore(protocol.live.runs):null;
  const liveScore=score && score[0]+score[1]>0 ? <span className="game-live-score" role="img" aria-label={`Счёт ${score[0]}:${score[1]}`}>{score[0]}<span aria-hidden="true">:</span>{score[1]}</span> : undefined;
  return <div className="match-games">
    {active && protocol.currentPair ? <section className={`card ${hero.className} game-current game-current-compact`} style={hero.style} aria-label="Текущая игра">
      <CurrentPair protocol={protocol} colors={ev.teams?.colors} center={liveScore} lead={<p className="game-current-meta">Игра {protocol.games.length+1}{live && <span className="game-live" role="img" aria-label="Игра идёт"/>}</p>}/>
      {!protocol.canRecord && (protocol.canFinish
        ? <div className="match-action-pair"><OpenGame ev={ev} clock={clock} primary={false}/><button className="btn match-action-more" aria-label="Действия" onClick={openMenu}><Icon name="more" /></button></div>
        : <OpenGame ev={ev} clock={clock} primary={false}/>)}
      {protocol.canRecord && <MatchAction><div className="match-action-pair"><OpenGame ev={ev} clock={clock} primary/>{protocol.canFinish && <button className="btn match-action-more" aria-label="Действия" onClick={openMenu}><Icon name="more" /></button>}</div></MatchAction>}
    </section> : protocol.games.length ? <MatchPodium protocol={protocol} colors={ev.teams?.colors} userId={me.userId}/>
      : <div className="game-completed"><h2>Итоги матча</h2><p className="muted">Результаты не записывались</p></div>}
    <section className="card material-graphite game-standings-section" aria-labelledby="game-table-heading"><div className="game-standings-head"><h2 id="game-table-heading">Таблица</h2><PointsHint/></div><div className="game-table-scroll" role="region" aria-label="Статистика команд" tabIndex={0}><table className="game-standings" aria-label="Таблица команд">
      <thead><tr><th scope="col">Команда</th><th scope="col"><abbr title="Игры">И</abbr></th><th scope="col"><abbr title="Победы, ничьи, поражения">В–Н–П</abbr></th><th scope="col"><abbr title="Забито, пропущено и разница голов">Мячи</abbr></th><th scope="col">Очки</th></tr></thead>
      <tbody>{protocol.standings.map(t=><tr key={t.teamIndex}><th scope="row"><span className="game-rank">{t.rank}</span><GameTeamName colors={ev.teams?.colors} index={t.teamIndex}/></th><td>{t.played}</td><td>{t.wins}–{t.draws}–{t.losses}</td><td>{t.goalsFor}:{t.goalsAgainst}<small>{t.goalDifference>0?'+':''}{t.goalDifference}</small></td><td className="game-points">{t.points}</td></tr>)}</tbody>
    </table></div></section>

    <section className="card material-graphite game-history" aria-labelledby="game-history-heading"><div className="game-history-heading"><h2 id="game-history-heading">Последние игры</h2>{/* The card already shows the latest three: «Все» only when there is more to see. */}{protocol.games.length>3 && <button className="btn-text" aria-label={`Все игры (${protocol.games.length})`} onClick={event=>{event.currentTarget.focus();setHistory(true);}}>Все {protocol.games.length} <span aria-hidden="true">→</span></button>}</div>
      {protocol.games.length?<GameResults games={protocol.games.slice(-3).reverse()} protocol={protocol} ev={ev} onEdit={setResult}/>:<p className="muted">После первой игры здесь появятся результат и забившие.</p>}
    </section>

    <GameLeaders protocol={protocol} ev={ev}/>

    {history && <ActionSheet title="Все игры" onClose={()=>setHistory(false)} className="game-history-sheet"><p className="game-history-intro">Сыграно {protocol.games.length} · сначала последние</p><GameResults games={[...protocol.games].reverse()} protocol={protocol} ev={ev} onEdit={setResult}/></ActionSheet>}
    {result!==undefined && <GameResultSheet ev={ev} protocol={protocol} game={result} onClose={()=>setResult(undefined)} onSaved={()=>{setResult(undefined);reload();}} reload={reload}/>}
    {menu && <ActionSheet title="Протокол матча" onClose={()=>setMenu(false)} busy={busy}>
      {protocol.canFinish && <button className="sheet-action" onClick={actions.openFinish}>{pendingFinish?'Проверить завершение':'Завершить матч'}</button>}
      {protocol.canUndo && !pendingFinish && <ConfirmButton className="sheet-action danger-text" label="Отменить последнюю запись" confirmLabel={undoLabel(protocol)} disabled={busy} onConfirm={actions.undo}/>}
      {error && <p className="field-error" role="alert">{error}</p>}
    </ActionSheet>}
    {actions.finishing && <FinishMatchSheet protocol={protocol} actions={actions}/>}
  </div>;
}
