import { addDays, weekStart } from './availability';
import type { PostAuthorDto, PostMediaDto } from './posts';

/** Приёмы крупных соцсетей в нашем виде (openspec/changes/social-mechanics): истории, опросы, «Популярное», закладки, серия недель. */
export const STORY_TTL_HOURS = 24;
export const POLL_OPTIONS_MIN = 2;
export const POLL_OPTIONS_MAX = 6;
export const POLL_OPTION_MAX = 60;
/** «Популярное» берёт посты за последние дни. */
export const POPULAR_DAYS = 7;

export interface PollDto {
  options: { text: string; votes: number }[];
  total: number;
  myVote: number | null;
  /** Результаты видны после своего голоса и автору поста. */
  showResults: boolean;
}

export interface StoryDto {
  id: number;
  text: string;
  media: PostMediaDto | null;
  createdAt: number;
  expiresAt: number;
  viewed: boolean;
  /** Число просмотров — только автору и организаторам команды. */
  views: number | null;
  canDelete: boolean;
  myReaction: 'fire' | 'good' | 'bad' | null;
}

/** Кружок над лентой: человек или команда и их истории за сутки, от старой к новой. */
export interface StoryAuthorDto {
  key: string;
  name: string;
  photoUrl: string | null;
  team: { id: number } | null;
  userId: number | null;
  mine: boolean;
  /** Все истории просмотрены. */
  seen: boolean;
  stories: StoryDto[];
}
export interface StoriesDto { authors: StoryAuthorDto[] }
export interface StoryViewersDto { viewers: (PostAuthorDto & { viewedAt: number })[] }

/**
 * Серия: сколько недель подряд человек играл. Текущая неделя без игры серию не обрывает,
 * пока не закончилась: считаем от неё или от прошлой.
 */
export function weekStreak(dates: readonly string[], today: string): number {
  const weeks = new Set(dates.filter(d => d <= today).map(weekStart));
  const step = (w: string) => addDays(w, -7);
  let w = weekStart(today);
  if (!weeks.has(w)) w = step(w);
  let n = 0;
  while (weeks.has(w)) { n++; w = step(w); }
  return n;
}

/** Вес поста в «Популярном»: реакции и вдвое — комментарии, со скидкой на возраст (как «горячее» на Reddit и Hacker News). */
export function popularScore(reactions: number, comments: number, ageHours: number): number {
  return (reactions + 2 * comments + 1) / Math.pow(Math.max(0, ageHours) + 2, 1.5);
}
