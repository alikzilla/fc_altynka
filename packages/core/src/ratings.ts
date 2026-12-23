import type { DominantFoot, PlayingPosition } from './profile';
import type { Role } from './api';
import type { PlayerMeetingStatistics, PlayerStatistics } from './playerStatistics';
import type { AchievementId } from './achievements';
import type { AwardPicks, MatchAwardsDto } from './awards';
import type { PlayerSocialDto } from './social';

export const SKILLS = [
  { key: 'teamwork', label: 'Игра в команде', hint: 'Открывания, помощь партнёрам и взаимодействие' },
  { key: 'dribbling', label: 'Дриблинг', hint: 'Обводка соперника с мячом' },
  { key: 'technique', label: 'Техника', hint: 'Первое касание, приём и контроль мяча' },
  { key: 'shooting', label: 'Удары', hint: 'Точность и качество завершения атак' },
  { key: 'stamina', label: 'Выносливость', hint: 'Сохранение темпа до конца игры' },
  { key: 'physical', label: 'Физика', hint: 'Сила, устойчивость и единоборства' },
  { key: 'passing', label: 'Пас', hint: 'Точность и своевременность передач' },
  { key: 'defending', label: 'Защита / отбор', hint: 'Позиция без мяча, перехваты и отбор' },
] as const;
export type SkillKey = typeof SKILLS[number]['key'];
export type SkillAnswers = Record<SkillKey, number>;
export const REVIEW_WINDOW_MS = 72 * 60 * 60 * 1000;
export const MIN_REVIEW_VOTES = 3;
export interface RatedMatch { eventId: number; completedAt: number; score: number; votes: number }
/**
 * Оценка игрока за матч: среднее оценок без одной самой низкой и одной самой высокой.
 * Если одинаковых минимумов или максимумов несколько, отбрасывается только по одному.
 * Пока оценок меньше трёх, отбрасывать нечего: тогда это обычное среднее (такая оценка
 * всё равно не публикуется, но нужна тай-брейку наград).
 */
export function trimmedMatchScore(total: number, votes: number, min: number, max: number): number {
  return votes >= 3 ? (total - min - max) / (votes - 2) : total / votes;
}
export function matchScoreOf(scores: readonly number[]): number {
  return trimmedMatchScore(scores.reduce((sum, s) => sum + s, 0), scores.length, Math.min(...scores), Math.max(...scores));
}

export function selfAssessmentRating(answers: SkillAnswers): number {
  return SKILLS.reduce((sum, skill) => sum + answers[skill.key], 0) / SKILLS.length;
}

export function calculatePlayerRating(initial: number, matches: readonly RatedMatch[]): number {
  const recent = matches.filter(m => m.votes >= MIN_REVIEW_VOTES)
    .sort((a, b) => b.completedAt - a.completedAt || b.eventId - a.eventId).slice(0, 10);
  const value = (3 * initial + recent.reduce((sum, m) => sum + m.score, 0)) / (3 + recent.length);
  return Math.min(10, Math.max(1, Math.round((value + Number.EPSILON) * 10) / 10));
}

export const formatRating = (value: number): string => value.toFixed(1).replace('.', ',');

export interface PlayerRatingDto {
  value: number;
  initial: number;
  selfAssessment: SkillAnswers | null;
  matchesCount: number;
}
export interface PlayerSummaryDto {
  userId: number;
  displayName: string;
  /** Последнее фото из Telegram; нет, пока человек не открывал мини-апп или скрыл фото. */
  photoUrl?: string | null;
  playingPosition: PlayingPosition | null;
  dominantFoot: DominantFoot | null;
  rating: PlayerRatingDto;
  /** Травма: в списке игроков — в этой группе, в профиле — хотя бы в одной общей с вами группе. */
  injured?: boolean;
  /** Действующий MVP (корона): в списке игроков — этой группы, в профиле — хотя бы одной общей с вами группы. */
  reigningMvp?: boolean;
}
export interface PlayerProfileDto extends PlayerSummaryDto {
  telegramUsername: string | null;
  role: Role;
  statistics: PlayerStatistics;
  gameHistory: PlayerMeetingStatistics[];
  pinnedAchievement: AchievementId | null;
  history: { eventId: number; date: string; place: string | null; score: number | null; community: { id: number; title: string }; protocolVersion?: 0 | 1 }[];
  /** Подписка и открытые команды; нет поля — соцсеть выключена или это свой профиль. */
  social?: PlayerSocialDto;
  /** Сколько недель подряд играл (openspec/changes/social-mechanics). */
  streakWeeks?: number;
}
export interface ReviewInput {
  scores: { userId: number; score: number }[];
  gameScore: number | null;
  skipped: boolean;
  /** Нет поля — награды не выбраны; так же шлёт мини-апп до появления наград. */
  awards?: AwardPicks;
  /** Участник прошёл шаг наград, ничего не выбрав. Без `awards` и без этого поля награды ещё можно добавить. */
  awardsSkipped?: true;
}
/** Поздний выбор наград к уже отправленному ответу: либо выбор, либо `skipped`. */
export interface ReviewAwardsInput { awards?: AwardPicks; skipped?: boolean }
/** Что игрок сделал за матч по записанным играм; показывается в опросе рядом с оценкой. */
export interface ReviewPlayerStats { games: number; goals: number; assists: number; wins: number; draws: number; losses: number; assistsTracked: boolean }
export interface MatchReviewSummaryDto {
  state: 'legacy' | 'pending' | 'open' | 'submitted' | 'skipped' | 'ineligible' | 'closed';
  canFinish: boolean;
  completedAt: number | null;
  closesAt: number | null;
  gameScore: number | null;
}
export interface MatchReviewDto extends MatchReviewSummaryDto {
  serverNow: number;
  /** Организатор может закрыть открытый опрос досрочно; тогда у участников заполнено `voted`. */
  canClose?: boolean;
  /** Ответ отправлен без шага наград (оценки до появления наград), и опрос ещё открыт: награды можно выбрать отдельно. */
  canAddAwards?: boolean;
  /**
   * `voted` — ответил ли участник (оценил или пропустил); `awardsPending` — оценил, но ещё не прошёл шаг наград.
   * Оба приходят только организатору, пока опрос открыт. `stats` — результативность по записанным играм.
   */
  participants: { userId: number; name: string; photoUrl?: string | null; score: number | null; voted?: boolean; awardsPending?: boolean; stats?: ReviewPlayerStats }[];
  ownSubmission: ReviewInput | null;
  /** Победители после закрытия голосования; null до закрытия и когда ни одна награда не присуждена. */
  awards: MatchAwardsDto | null;
}
