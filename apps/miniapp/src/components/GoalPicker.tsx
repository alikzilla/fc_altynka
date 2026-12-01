import { assistAt, authorAt, teamAppearance, type EventDetailDto, type GameProtocolDto, type GoalRun } from '@altynka/core';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { gamePlayerName } from '../lib/gamePlayerName';

export type GoalPickerOpen = 'author' | 'pass' | null;

type Props = {
  ev: EventDetailDto; protocol: GameProtocolDto; team: number;
  /** The runs of this goal's side, in card order. */
  runs: readonly GoalRun[]; index: number; editable: boolean;
  open: GoalPickerOpen; onOpen: (open: GoalPickerOpen) => void;
  onAuthor: (signupId: number | null) => void; onAssist: (signupId: number | null) => void;
  /** What stands before the name: «1.» by default. */
  order?: ReactNode; className?: string;
};

/**
 * One goal card: «Кто забил?» with the team's players and «Оставить без автора», then «↳ Пас» with the team mates
 * and «Без паса». A player who scored the previous goal is offered again in one tap. Choosing closes the list and
 * returns focus to the row that opened it.
 */
export function GoalPicker({ ev, protocol, team, runs, index, editable, open, onOpen, onAuthor, onAssist, order, className = '' }: Props) {
  const pickerId = useId();
  const picker = useRef<HTMLDivElement>(null);
  const authorButton = useRef<HTMLButtonElement>(null);
  const passButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (open) picker.current?.querySelector<HTMLButtonElement>('button')?.focus(); }, [open]);
  const teamName = teamAppearance(team, ev.teams?.colors).name;
  const nameOf = (signupId: number | null) => {
    const person = signupId === null ? undefined : protocol.roster.find(p => p.signupId === signupId && p.teamIndex === team);
    return person ? gamePlayerName(person, protocol.roster, ev.main) : null;
  };
  const signupId = authorAt(runs, index);
  const name = nameOf(signupId);
  const assistId = assistAt(runs, index);
  const passerName = nameOf(assistId);
  const previousId = index > 0 ? authorAt(runs, index - 1) : null;
  const previous = signupId === null && previousId !== null ? protocol.roster.find(p => p.signupId === previousId && p.teamIndex === team) : undefined;
  const players = protocol.roster.filter(p => p.teamIndex === team);

  function chooseAuthor(id: number | null) { onAuthor(id); onOpen(null); authorButton.current?.focus(); }
  function choosePass(id: number | null) { onAssist(id); onOpen(null); passButton.current?.focus(); }
  const closeOnEscape = (back: () => void) => (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault(); event.stopPropagation(); onOpen(null); back();
  };
  const option = (player: typeof players[number], pressed: boolean, choose: (id: number) => void) => {
    const playerName = gamePlayerName(player, protocol.roster, ev.main);
    return <button type="button" className="game-player-option" key={player.signupId} aria-label={playerName} aria-pressed={pressed} disabled={!editable} onClick={() => choose(player.signupId)}>
      <span className="game-player-initial" aria-hidden="true">{player.name[0]}</span><span>{playerName}{player.userId === null && <small className="muted">Гость</small>}</span><span aria-hidden="true">{pressed ? '✓' : ''}</span>
    </button>;
  };

  return <div className={`game-goal-row${previous && open !== 'author' ? ' with-repeat' : ''}${className ? ` ${className}` : ''}`}>
    <button type="button" ref={authorButton} className={`game-goal-slot ${name ? 'assigned has-pass' : ''} ${open === 'author' ? 'active' : ''}`} aria-label={`Гол ${index + 1} команды ${teamName}: ${name ?? 'выбрать автора'}`} aria-expanded={open === 'author'} aria-controls={open === 'author' ? pickerId : undefined} disabled={!editable} onClick={() => onOpen(open === 'author' ? null : 'author')}>
      <span className="game-goal-order">{order ?? `${index + 1}.`}</span><span className="game-goal-identity">{name ?? 'Кто забил?'}<small>{name ? 'Нажми, чтобы изменить' : 'Выбрать игрока'}</small></span><span aria-hidden="true">{name ? '✓' : '+'}</span>
    </button>
    {name && <button type="button" ref={passButton} className={`game-goal-pass ${passerName ? 'assigned' : ''} ${open === 'pass' ? 'active' : ''}`} aria-label={`Пас к голу ${index + 1} команды ${teamName}: ${passerName ?? 'выбрать'}`} aria-expanded={open === 'pass'} aria-controls={open === 'pass' ? pickerId : undefined} disabled={!editable} onClick={() => onOpen(open === 'pass' ? null : 'pass')}>
      <span className="game-goal-order" aria-hidden="true">↳</span><span className="game-goal-identity">Пас: {passerName ? <b>{passerName}</b> : 'выбрать'}</span><span aria-hidden="true">{passerName ? 'Изменить' : '+'}</span>
    </button>}
    {open === 'pass' && <div className="game-player-picker" id={pickerId} ref={picker} role="group" aria-label={`Выбрать пас к голу ${index + 1} команды ${teamName}`} onKeyDown={closeOnEscape(() => passButton.current?.focus())}>
      {players.filter(p => p.signupId !== signupId).map(p => option(p, assistId === p.signupId, choosePass))}
      <button type="button" className="game-player-option" aria-pressed={assistId === null} disabled={!editable} onClick={() => choosePass(null)}>Без паса<span aria-hidden="true">{assistId === null ? '✓' : ''}</span></button>
    </div>}
    {previous && open !== 'author' && <button type="button" className="game-goal-repeat" disabled={!editable} onClick={() => chooseAuthor(previous.signupId)}>{gamePlayerName(previous, protocol.roster, ev.main)} ещё раз</button>}
    {open === 'author' && <div className="game-player-picker" id={pickerId} ref={picker} role="group" aria-label={`Выбрать автора гола команды ${teamName}`} onKeyDown={closeOnEscape(() => authorButton.current?.focus())}>
      {players.map(p => option(p, signupId === p.signupId, chooseAuthor))}
      <button type="button" className="game-player-option" aria-pressed={signupId === null} disabled={!editable} onClick={() => chooseAuthor(null)}>Оставить без автора<span aria-hidden="true">{signupId === null ? '✓' : ''}</span></button>
    </div>}
  </div>;
}
