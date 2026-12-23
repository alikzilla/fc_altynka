import type { CommunityDto } from './api';
import type { PollDto } from './engage';
import type { FeedPostDto, FeedReactionsDto } from './feed';

/** Свои посты, комментарии и активность (openspec/changes/user-posts). */
export const POST_AUDIENCES = ['groups', 'public'] as const;
export type PostAudience = typeof POST_AUDIENCES[number];
export const POST_TEXT_MAX = 1000;
export const POST_MEDIA_MAX = 4;
export const COMMENT_TEXT_MAX = 500;
/** Лимиты в сутки на человека. */
export const POSTS_PER_DAY = 10;
export const COMMENTS_PER_DAY = 100;
export const MEDIA_PER_DAY = 30;
/** Фото: длинная сторона и размер JPEG после уменьшения в мини-аппе. */
export const MEDIA_MAX_SIDE = 1600;
export const MEDIA_MAX_BYTES = 1_200_000;
export const COMMENTS_PAGE = 50;

export interface PostAuthorDto { userId: number; name: string; photoUrl: string | null }
export interface PostMediaDto { id: number; url: string; width: number; height: number }

export interface UserPostDto extends FeedReactionsDto {
  id: number;
  /** Автор-человек; у поста команды виден только участникам группы, иначе null. */
  author: PostAuthorDto | null;
  /** Пост от имени команды. */
  team: CommunityDto | null;
  audience: PostAudience;
  text: string;
  media: PostMediaDto[];
  createdAt: number;
  editedAt: number | null;
  comments: number;
  /** Смотрящий может править (автор) и удалять (автор или организатор команды). */
  canEdit: boolean;
  canDelete: boolean;
  /** Скрыт модерацией: такой пост видит только автор. */
  hidden: boolean;
  /** Опрос в посте (openspec/changes/social-mechanics). */
  poll?: PollDto | null;
  /** В «Сохранённом» у смотрящего. */
  saved?: boolean;
  /** Закреплён на странице команды; закреплять может организатор команды. */
  pinned?: boolean;
  canPin?: boolean;
}

/** Что можно комментировать: свой пост или пост о матче (по `id` строки ленты). */
export type CommentTargetKind = 'user_post' | 'feed';
export interface CommentDto {
  id: number;
  author: PostAuthorDto | null;
  text: string;
  createdAt: number;
  deleted: boolean;
  canDelete: boolean;
}
export interface CommentsDto { comments: CommentDto[]; /** Есть ли комментарии раньше первого в списке. */ more: boolean }

/** Экран поста: сам пост и первые комментарии. */
export interface PostPageDto {
  post: { source: 'user'; item: UserPostDto } | { source: 'match'; item: FeedPostDto };
  comments: CommentsDto;
  canComment: boolean;
}

export interface NewPostInput { text: string; mediaIds: number[]; audience: PostAudience; communityId?: number; /** История на сутки. */ story?: boolean; /** Варианты опроса; текст поста — вопрос. */ poll?: string[] }

export const ACTIVITY_KINDS = ['comment', 'reply', 'reaction', 'follow', 'response', 'request', 'challenge'] as const;
export type ActivityKind = typeof ACTIVITY_KINDS[number];
export interface ActivityItemDto {
  id: number;
  kind: ActivityKind;
  actor: PostAuthorDto | null;
  /** Для реакций: сколько ещё людей, кроме `actor`. */
  others: number;
  /** Куда ведёт строка: пост (свой или о матче) или профиль. */
  target: { kind: 'user_post' | 'feed'; id: number } | { kind: 'user'; id: number } | { kind: 'event'; id: number } | { kind: 'team_match'; id: number };
  /** Начало комментария или текста поста. */
  preview: string;
  createdAt: number;
  unread: boolean;
}
export interface ActivityDto { items: ActivityItemDto[]; unread: number }

/** Параметр ссылки на пост: `s<id>` — свой пост, `m<id>` — пост о матче. */
export const postPath = (source: 'user' | 'match', id: number) => source === 'user' ? `/post/${id}` : `/post/m${id}`;
