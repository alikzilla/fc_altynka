import { CHEMISTRY_MIN_GAMES, CHEMISTRY_MIN_LINK_GOALS, CHEMISTRY_MIN_MEETINGS, plural, type ChemistryBoardsDto, type ChemistryDto, type ChemistryPersonDto } from '@altynka/core';
import { useState } from 'react';
import { useResource } from '../hooks/useResource';
import { useMe } from '../state/me';
import { StatisticsSkeleton } from './skeletons';
import { EmptyState, ErrorNote, useReveal } from './ui';
import { Avatar } from './Icon';

export type ChemistryBoard = 'links' | 'trios' | 'duels';
export const CHEMISTRY_BOARDS: [ChemistryBoard, string][] = [['links', 'Связки'], ['trios', 'Тройки'], ['duels', 'Дуэли']];

const EMPTY: Record<ChemistryBoard, [string, string]> = {
  links: ['Связок пока нет', `Связка появляется, когда игроки забили друг другу с паса хотя бы ${CHEMISTRY_MIN_LINK_GOALS} раза.`],
  trios: ['Троек пока нет', `Тройка появляется, когда трое сыграли в одной команде ${CHEMISTRY_MIN_MEETINGS} матча и от ${CHEMISTRY_MIN_GAMES} коротких игр.`],
  duels: ['Дуэлей пока нет', `Дуэль появляется, когда двое сыграли друг против друга ${CHEMISTRY_MIN_MEETINGS} матча и от ${CHEMISTRY_MIN_GAMES} коротких игр.`],
};
const NOTES: Record<ChemistryBoard, string> = {
  links: 'Связка — двое, которые забивают друг другу с паса. Стрелка показывает, кто чаще отдаёт. Считаются только игры, где записывали пасы.',
  trios: `Тройки в одной команде по проценту побед в коротких играх. В таблице те, кто сыграл вместе от ${CHEMISTRY_MIN_MEETINGS} матчей и от ${CHEMISTRY_MIN_GAMES} игр: за один вечер сильной может оказаться просто вся команда.`,
  duels: `Кто кого чаще обыгрывает, когда играют в разных командах: победы, ничьи и сколько матчей. Нужно от ${CHEMISTRY_MIN_MEETINGS} матчей и ${CHEMISTRY_MIN_GAMES} игр друг против друга.`,
};

// Неразрывный пробел: число не отрывается от слова при переносе.
const games = (n: number) => `${n}\u00a0${plural(n, 'игра', 'игры', 'игр')}`;
const matches = (n: number) => `${n}\u00a0${plural(n, 'матч', 'матча', 'матчей')}`;

/** Связки, тройки и дуэли для выбранной группы (`null` — все группы смотрящего). */
export function Chemistry({ communityId }: { communityId: number | null }) {
  const me = useMe();
  const { data, error, loading, reload } = useResource<ChemistryDto>('/api/statistics/chemistry');
  const [board, setBoard] = useState<ChemistryBoard>('links');
  const reveal = useReveal(loading && !data);
  const boards: ChemistryBoardsDto | undefined = data && (data.groups.find(g => g.community.id === communityId)?.boards ?? data.all);
  const people = new Map((data?.people ?? []).map(p => [p.userId, p]));
  const person = (id: number): ChemistryPersonDto => people.get(id) ?? { userId: id, displayName: 'Игрок', photoUrl: null };
  const name = (id: number) => person(id).displayName;
  const mine = (ids: readonly number[]) => ids.includes(me.userId) ? 'is-me' : '';
  const label = CHEMISTRY_BOARDS.find(([key]) => key === board)![1];
  const count = boards ? boards[board].length : 0;
  return <>
    <div className="tabs stat-chemistry-boards" role="group" aria-label="Химия">
      {CHEMISTRY_BOARDS.map(([key, text]) => <button type="button" key={key} className={board === key ? 'on' : ''} aria-pressed={board === key} onClick={() => setBoard(key)}>{text}</button>)}
    </div>
    {loading && !data && <StatisticsSkeleton />}
    {error && <ErrorNote text="Не получилось загрузить химию" retry={reload} />}
    {boards && !count && <EmptyState className={reveal} title={EMPTY[board][0]} text={EMPTY[board][1]} />}
    {boards && count > 0 && <ol className={`card list stat-list ${reveal}`} aria-label={`Химия: ${label}`}>
      {board === 'links' && boards.links.map((row, index) => <li key={row.players.join(':')} className={`chem-row ${mine(row.players)}`}>
        <span className="stat-rank">{index + 1}</span>
        <Faces ids={row.players} person={person} />
        <span className="stat-name">
          <b>{name(row.players[0])} <span aria-hidden="true">→</span><span className="sr-only">отдаёт</span> {name(row.players[1])}</b>
          <small className="muted">{row.passes[0]} + {row.passes[1]} в ответ{row.together.games > 0 ? ` · ${Math.round(row.together.wins / row.together.games * 100)}% побед вместе` : ''}</small>
        </span>
        <span className="stat-value">{row.passes[0] + row.passes[1]}<span className="sr-only"> {plural(row.passes[0] + row.passes[1], 'гол', 'гола', 'голов')} вместе</span></span>
      </li>)}
      {board === 'trios' && boards.trios.map((row, index) => <li key={row.players.join(':')} className={`chem-row ${mine(row.players)}`}>
        <span className="stat-rank">{index + 1}</span>
        <Faces ids={row.players} person={person} />
        <span className="stat-name">
          <b>{row.players.map(name).join(', ')}</b>
          <small className="muted">{`${row.record.wins}\u00a0из\u00a0${games(row.record.games)} · ${matches(row.record.meetings)}`}</small>
        </span>
        <span className="stat-value">{row.winPercentage}%</span>
      </li>)}
      {board === 'duels' && boards.duels.map((row, index) => <li key={row.players.join(':')} className={`chem-row ${mine(row.players)}`}>
        <span className="stat-rank">{index + 1}</span>
        <Faces ids={row.players} person={person} />
        <span className="stat-name">
          <b>{name(row.players[0])} — {name(row.players[1])}</b>
          <small className="muted">{row.draws ? `ничьих ${row.draws} · ` : ''}{matches(row.meetings)}</small>
        </span>
        <span className="stat-value">{row.wins[0]}:{row.wins[1]}<span className="sr-only"> по победам</span></span>
      </li>)}
    </ol>}
    {boards && <p className="muted stat-note">{NOTES[board]}</p>}
  </>;
}

function Faces({ ids, person }: { ids: readonly number[]; person: (id: number) => ChemistryPersonDto }) {
  return <span className="chem-faces" data-count={ids.length} aria-hidden="true">
    {ids.map(id => <Avatar key={id} name={person(id).displayName} photoUrl={person(id).photoUrl} />)}
  </span>;
}
