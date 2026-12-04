import { calculateStandings, type GamePair, type GameScore, type GameState } from './games';
import type { TeamColor, TeamCount } from './teams';
import { emptyAwardCounts, type AwardKey } from './awards';

export interface PlayerShortGame {
  id: string; sequence: number; pair: GamePair; score: GameScore;
  goals: number; assists: number; outcome: 'win' | 'draw' | 'loss';
}
export interface PlayerProtocolSummary {
  games: number; goals: number; assists: number; wins: number; draws: number; losses: number;
  /** At least one of these games was recorded after assists existed. */
  assistsTracked: boolean;
  results: PlayerShortGame[];
}
export interface PlayerStatistics {
  meetings: number; games: number; goals: number; assists: number; assistsTracked: boolean;
  wins: number; draws: number; losses: number; winPercentage: number | null;
  bestGoalsInMeeting: number;
  /** Встречи, где игрок забил три и больше. */
  hatTricks: number;
  /** Награды матча по итогам закрытых голосований; считаются и в матчах без статистики игр. */
  awards: Record<AwardKey, number>;
  /** Награды «MVP матча». */
  mvps: number;
  /** Награды лучшему нападающему, полузащитнику, защитнику и вратарю вместе. */
  positionAwards: number;
}
export interface PlayerMeetingStatistics extends PlayerProtocolSummary {
  eventId: number; date: string; place: string | null;
  community: { id: number; title: string }; colors: TeamColor[];
  score: number | null;
}

/** Participation follows the frozen team roster; unknown authors stay unassigned. */
export function summarizePlayerProtocol(state: GameState, userId: number): PlayerProtocolSummary {
  const player = state.roster.find(p => p.userId === userId);
  const results: PlayerShortGame[] = [];
  let assistsTracked = false;
  if (player) for (const game of state.games) {
    const side = game.pair.indexOf(player.teamIndex);
    if (side < 0) continue;
    if (game.assists) assistsTracked = true;
    const difference = game.score[side] - game.score[1 - side];
    results.push({ id: game.id, sequence: game.sequence, pair: game.pair, score: game.score,
      goals: game.scorers.find(s => s.signupId === player.signupId)?.goals ?? 0,
      assists: (game.assists ?? []).reduce((n, a) => n + (a.assistSignupId === player.signupId ? a.goals : 0), 0),
      outcome: difference > 0 ? 'win' : difference < 0 ? 'loss' : 'draw' });
  }
  return { games: results.length, goals: results.reduce((n, g) => n + g.goals, 0),
    assists: results.reduce((n, g) => n + g.assists, 0), assistsTracked,
    wins: results.filter(g => g.outcome === 'win').length,
    draws: results.filter(g => g.outcome === 'draw').length,
    losses: results.filter(g => g.outcome === 'loss').length, results };
}

/** The viewer's own outcome of a finished match, for the result card that closes the night. */
export interface MyMatchResult extends Omit<PlayerProtocolSummary, 'results'> {
  teamIndex: number; teamCount: TeamCount; teamRank: number; colors: TeamColor[];
}

export function myMatchResult(state: GameState, userId: number, colors: TeamColor[]): MyMatchResult | null {
  const player = state.roster.find(p => p.userId === userId);
  if (!player || !state.games.length) return null;
  const { results: _results, ...summary } = summarizePlayerProtocol(state, userId);
  const teamRank = calculateStandings(state.teamCount, state.games).find(row => row.teamIndex === player.teamIndex)?.rank ?? 1;
  return { ...summary, teamIndex: player.teamIndex, teamCount: state.teamCount, teamRank, colors };
}

export function aggregatePlayerStatistics(rows: readonly PlayerProtocolSummary[], awards: Record<AwardKey, number> = emptyAwardCounts()): PlayerStatistics {
  const result: PlayerStatistics = { meetings: 0, games: 0, goals: 0, assists: 0, assistsTracked: false,
    wins: 0, draws: 0, losses: 0, winPercentage: null, bestGoalsInMeeting: 0, hatTricks: 0,
    awards: { ...awards }, mvps: awards.mvp, positionAwards: awards.forward + awards.midfielder + awards.defender + awards.goalkeeper };
  for (const row of rows) {
    if (!row.games) continue;
    result.meetings++;
    for (const key of ['games', 'goals', 'assists', 'wins', 'draws', 'losses'] as const) result[key] += row[key];
    result.assistsTracked ||= row.assistsTracked;
    result.bestGoalsInMeeting = Math.max(result.bestGoalsInMeeting, row.goals);
    if (row.goals >= 3) result.hatTricks++;
  }
  result.winPercentage = result.games ? Math.round(result.wins / result.games * 100) : null;
  return result;
}

/** Итоги игрока в одной группе для страницы «Статистика». */
export interface LeaderboardRowDto {
  userId: number; displayName: string; photoUrl: string | null;
  /** Рейтинг общий для всех групп человека. */
  rating: number;
  meetings: number; games: number; goals: number; assists: number; assistsTracked: boolean; wins: number;
  /** Встречи, где записывали пасы: по ним считается среднее число пасов за матч. */
  assistMeetings: number;
  /** Награды «MVP матча» в этой группе по закрытым голосованиям. */
  mvps: number;
}
/** Группы смотрящего; в каждой только действующие участники, сыгравшие хотя бы одну игру. */
export interface LeaderboardDto { groups: { community: { id: number; title: string }; players: LeaderboardRowDto[] }[] }

export const LEADERBOARD_BOARDS = ['goals', 'assists', 'points', 'games', 'wins', 'mvps'] as const;
export type LeaderboardBoard = typeof LEADERBOARD_BOARDS[number];
/** `total` — сумма за всё время, `average` — в среднем за матч (встречу). */
export type LeaderboardMode = 'total' | 'average';
/** Показатели, у которых есть среднее за матч. */
export const AVERAGE_BOARDS: readonly LeaderboardBoard[] = ['goals', 'assists', 'points'];
/** Меньше матчей — слишком случайное среднее: игрок без среднего стоит в конце с «—». */
export const AVERAGE_MIN_MEETINGS = 3;

/** `communityId === null` складывает человека по всем группам: он остаётся одной строкой. */
export function mergeLeaderboard(groups: LeaderboardDto['groups'], communityId: number | null): LeaderboardRowDto[] {
  const rows = new Map<number, LeaderboardRowDto>();
  for (const group of groups) {
    if (communityId !== null && group.community.id !== communityId) continue;
    for (const player of group.players) {
      const row = rows.get(player.userId);
      if (!row) { rows.set(player.userId, { ...player }); continue; }
      for (const key of ['meetings', 'games', 'goals', 'assists', 'assistMeetings', 'wins', 'mvps'] as const) row[key] += player[key];
      row.assistsTracked ||= player.assistsTracked;
    }
  }
  return [...rows.values()];
}

/** Пасы до появления их учёта неизвестны: такой игрок не получает выдуманный ноль. */
export function leaderboardValue(row: LeaderboardRowDto, board: LeaderboardBoard, mode: LeaderboardMode = 'total'): number | null {
  if (mode === 'average' && AVERAGE_BOARDS.includes(board)) return leaderboardAverage(row, board);
  if (board === 'points') return row.goals + (row.assistsTracked ? row.assists : 0);
  if (board === 'assists') return row.assistsTracked ? row.assists : null;
  return row[board];
}

/** Голы делятся на все матчи, пасы — только на матчи, где их записывали; гол+пас — сумма этих средних. */
function leaderboardAverage(row: LeaderboardRowDto, board: LeaderboardBoard): number | null {
  const assists = row.assistsTracked && row.assistMeetings >= AVERAGE_MIN_MEETINGS ? row.assists / row.assistMeetings : null;
  if (board === 'assists') return assists;
  if (row.meetings < AVERAGE_MIN_MEETINGS) return null;
  const goals = row.goals / row.meetings;
  return board === 'points' ? goals + (row.assistsTracked && row.assistMeetings ? row.assists / row.assistMeetings : 0) : goals;
}

/** Среднее за матч с двумя знаками и запятой: «1,33». */
export function formatLeaderboardAverage(value: number): string {
  return value.toFixed(2).replace('.', ',');
}

/** По убыванию показателя; при равенстве — больше голов, больше пасов, меньше игр, затем имя. */
export function rankLeaderboard(rows: readonly LeaderboardRowDto[], board: LeaderboardBoard, mode: LeaderboardMode = 'total'): LeaderboardRowDto[] {
  const value = (row: LeaderboardRowDto) => leaderboardValue(row, board, mode) ?? -1;
  return [...rows].sort((a, b) => value(b) - value(a) || b.goals - a.goals || b.assists - a.assists || a.games - b.games
    || a.displayName.localeCompare(b.displayName, 'ru') || a.userId - b.userId);
}
