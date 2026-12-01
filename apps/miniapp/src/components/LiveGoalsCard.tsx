import { assistAt, authorAt, runsScore, teamAppearance, type EventDetailDto, type GameProtocolDto, type GoalRuns } from '@altynka/core';
import { gamePlayerName } from '../lib/gamePlayerName';
import { GameTeamName } from './GameTeamName';

type Props = { ev: EventDetailDto; protocol: GameProtocolDto; runs: GoalRuns; onOpen: (side: number, index: number) => void };

/** The current game's goals by team; a tap on a goal opens its sheet to set or change the author and the pass. */
export function LiveGoalsCard({ ev, protocol, runs, onOpen }: Props) {
  const pair = protocol.currentPair!;
  const goals = runsScore(runs);
  const nameOf = (id: number | null, team: number) => {
    const person = id === null ? undefined : protocol.roster.find(p => p.signupId === id && p.teamIndex === team);
    return person ? gamePlayerName(person, protocol.roster, ev.main) : null;
  };
  return <section className="card material-graphite live-goals" aria-labelledby="live-goals-heading">
    <h2 id="live-goals-heading">Голы и пасы</h2>
    {pair.map((team, side) => <section key={team} className="game-scorer-team" aria-label={`Голы: ${teamAppearance(team, ev.teams?.colors).name}`}>
      <h3><GameTeamName colors={ev.teams?.colors} index={team} /></h3>
      {goals[side]
        ? Array.from({ length: goals[side] }, (_, index) => {
          const author = nameOf(authorAt(runs[side], index), team);
          const pass = author ? nameOf(assistAt(runs[side], index), team) : null;
          return <div key={index} className="game-goal-row">
            <button type="button" className={`game-goal-slot${author ? ' assigned' : ''}`} aria-label={`Гол ${index + 1} команды ${teamAppearance(team, ev.teams?.colors).name}: ${author ?? 'без автора'}${pass ? `, пас ${pass}` : ''}`} onClick={() => onOpen(side, index)}>
              <span className="game-goal-order">{index + 1}.</span>
              <span className="game-goal-identity">{author ?? 'Без автора'}<small>{author ? pass ? `Пас: ${pass}` : 'Без паса' : 'Нажми, чтобы указать'}</small></span>
              <span aria-hidden="true">{author ? '✓' : '+'}</span>
            </button>
          </div>;
        })
        : <p className="muted live-goals-empty">Голов пока нет</p>}
    </section>)}
  </section>;
}
