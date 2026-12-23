import type { City } from './find';

/** Матчи команд: вызовы, результаты, рейтинг Эло и таблица города (openspec/changes/team-matches). */
export const TEAM_MATCH_STATUSES = ['pending', 'accepted', 'declined', 'cancelled', 'reported', 'disputed', 'confirmed'] as const;
export type TeamMatchStatus = typeof TEAM_MATCH_STATUSES[number];
export const CHALLENGE_MESSAGE_MAX = 300;
export const CHALLENGES_PENDING_MAX = 5;
export const CHALLENGE_DAYS_AHEAD = 60;
export const RESULT_CONFIRM_HOURS = 72;
export const ELO_START = 1000;
export const ELO_K = 32;
export const SCORE_MAX = 99;

export interface TeamRefDto { id: number; title: string; city: City | null }

export interface TeamMatchDto {
  id: number;
  home: TeamRefDto;
  away: TeamRefDto;
  status: TeamMatchStatus;
  date: string;
  startTime: string | null;
  place: string | null;
  message: string;
  /** Счёт, который ввела каждая сторона (в порядке «хозяева : гости»). */
  homeReport: [number, number] | null;
  awayReport: [number, number] | null;
  /** Итоговый счёт подтверждённого матча. */
  score: [number, number] | null;
  /** Какую сторону представляет смотрящий (организатор), иначе null. */
  side: 'home' | 'away' | null;
  /** Матч своей группы для записи. */
  myEventId: number | null;
  /** Можно вводить счёт: матч начался и ещё не подтверждён. */
  canReport: boolean;
  createdAt: number;
}

export interface TeamMatchesDto { incoming: TeamMatchDto[]; outgoing: TeamMatchDto[]; upcoming: TeamMatchDto[]; played: TeamMatchDto[] }

export interface NewChallengeInput { fromCommunityId: number; toCommunityId: number; date: string; startTime: string | null; place: string | null; message: string }

export interface LeagueRowDto {
  team: TeamRefDto & { players: number };
  place: number;
  rating: number;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  points: number;
}
export interface LeagueDto { city: City | null; rows: LeagueRowDto[] }

/** Рейтинг команды на её странице. */
export interface TeamLeagueDto { rating: number; place: number | null; city: City | null; played: number; won: number; drawn: number; lost: number; recent: TeamMatchDto[] }

/** Изменение рейтинга хозяев по Эло с множителем разницы мячей (как World Football Elo); у гостей — то же с обратным знаком. */
export function eloDelta(home: number, away: number, homeGoals: number, awayGoals: number, k = ELO_K): number {
  const expected = 1 / (1 + 10 ** ((away - home) / 400));
  const result = homeGoals > awayGoals ? 1 : homeGoals === awayGoals ? 0.5 : 0;
  const margin = Math.log(Math.abs(homeGoals - awayGoals) + 1) + 1;
  return Math.round(k * margin * (result - expected));
}

export interface PlayedMatch { home: number; away: number; homeGoals: number; awayGoals: number; date: string; id: number }
export interface TeamRecord { rating: number; played: number; won: number; drawn: number; lost: number; goalsFor: number; goalsAgainst: number; points: number }

/** Рейтинг и итоги команд по подтверждённым матчам в порядке даты; у команды без матчей — старт. */
export function leagueRecords(matches: PlayedMatch[]): Map<number, TeamRecord> {
  const records = new Map<number, TeamRecord>();
  const of = (id: number) => {
    let r = records.get(id);
    if (!r) records.set(id, r = { rating: ELO_START, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, points: 0 });
    return r;
  };
  for (const m of [...matches].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)) {
    const h = of(m.home), a = of(m.away);
    const delta = eloDelta(h.rating, a.rating, m.homeGoals, m.awayGoals);
    h.rating += delta; a.rating -= delta;
    for (const [r, f, g] of [[h, m.homeGoals, m.awayGoals], [a, m.awayGoals, m.homeGoals]] as const) {
      r.played++; r.goalsFor += f; r.goalsAgainst += g;
      if (f > g) { r.won++; r.points += 3; } else if (f === g) { r.drawn++; r.points += 1; } else r.lost++;
    }
  }
  return records;
}

/** Порядок таблицы: рейтинг, очки, разница мячей, название. */
export function compareLeague(a: { rating: number; points: number; goalsFor: number; goalsAgainst: number; title: string }, b: typeof a): number {
  return b.rating - a.rating || b.points - a.points || (b.goalsFor - b.goalsAgainst) - (a.goalsFor - a.goalsAgainst) || a.title.localeCompare(b.title, 'ru');
}
