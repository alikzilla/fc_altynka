import { formatDayMonthRu, todayAlmaty, type FeedReaction, type FeedReactionsDto } from '@altynka/core';

export function dayLabel(createdAt: number, now: number): string {
  const day = todayAlmaty(new Date(createdAt));
  if (day === todayAlmaty(new Date(now))) return 'Сегодня';
  if (day === todayAlmaty(new Date(now - 86_400_000))) return 'Вчера';
  return formatDayMonthRu(day);
}

/** «5 мин», «2 ч», дальше — день. Для своих постов и комментариев, где важна свежесть. */
export function ago(createdAt: number, now: number): string {
  const min = Math.floor((now - createdAt) / 60_000);
  if (min < 1) return 'только что';
  if (min < 60) return `${min} мин`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} ч`;
  return dayLabel(createdAt, now);
}

const NONE: Record<FeedReaction, number> = { fire: 0, good: 0, bad: 0 };

/** The same reaction again takes it back; another one replaces it. Counts never go below zero. */
export function toggled(post: FeedReactionsDto, reaction: FeedReaction): FeedReactionsDto {
  const reactions = { ...NONE, ...post.reactions };
  const mine = post.myReaction ?? null;
  if (mine) reactions[mine] = Math.max(0, reactions[mine] - 1);
  if (mine === reaction) return { reactions, myReaction: null };
  reactions[reaction]++;
  return { reactions, myReaction: reaction };
}
