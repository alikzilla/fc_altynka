import type { CommunityDto } from './api';
import type { FeedPostDto } from './feed';
import type { DominantFoot, PlayingPosition } from './profile';
import type { PlayerRatingDto } from './ratings';

/** Кто видит профиль: только общие группы (по умолчанию) или все. */
export const PROFILE_VISIBILITIES = ['groups', 'public'] as const;
export type ProfileVisibility = typeof PROFILE_VISIBILITIES[number];

export const FOLLOW_KINDS = ['user', 'community'] as const;
export type FollowKind = typeof FOLLOW_KINDS[number];

export const REPORT_TARGETS = ['user', 'community', 'post', 'user_post', 'comment'] as const;
export type ReportTarget = typeof REPORT_TARGETS[number];

export const REPORT_REASONS = ['abuse', 'spam', 'impersonation', 'other'] as const;
export type ReportReason = typeof REPORT_REASONS[number];
export const REPORT_REASON_LABEL: Record<ReportReason, string> = {
  abuse: 'Оскорбления', spam: 'Спам', impersonation: 'Чужие фото или имя', other: 'Другое',
};
/** Не больше стольких жалоб от одного человека за сутки. */
export const REPORTS_PER_DAY = 10;
export const REPORT_COMMENT_MAX = 500;
/** Поиск: от двух символов, не больше стольких результатов на тип. */
export const DISCOVER_MIN_QUERY = 2;
export const DISCOVER_LIMIT = 20;
/** Подсказки на экране «Поиск» до ввода: столько команд и столько игроков. */
export const SUGGEST_LIMIT = 10;

/** Настройки соцсети в `/api/me`; нет поля — соцсеть выключена флагом. */
export interface MySocialDto {
  profileVisibility: ProfileVisibility;
  /** Профиль скрыт модерацией: для посторонних закрыт, сам человек открыть не может. */
  moderationHidden: boolean;
  /** Группы, где человек — администратор Telegram-группы, с настройкой «Открытая команда». */
  teams: { id: number; title: string; public: boolean; moderationHidden: boolean }[];
}

/** Подписка и открытые команды в профиле игрока; нет поля — соцсеть выключена или это свой профиль. */
export interface PlayerSocialDto {
  followers: number;
  following: boolean;
  /** Можно подписаться: профиль открыт и это не сам человек. */
  canFollow: boolean;
  /** Смотрящий не состоит с игроком ни в одной группе. */
  stranger: boolean;
  /** Открытые команды игрока. */
  openTeams: CommunityDto[];
}

export interface TeamPlayerDto { userId: number; name: string; photoUrl: string | null; playingPosition: PlayingPosition | null; dominantFoot: DominantFoot | null; rating: PlayerRatingDto | null }
export interface TeamPageDto {
  community: CommunityDto;
  /** Смотрящий состоит в этой группе. */
  member: boolean;
  players: TeamPlayerDto[];
  /** Игроки с закрытым профилем: только число. */
  hiddenPlayers: number;
  matches: number;
  followers: number;
  following: boolean;
  results: { eventId: number; date: string; teamCount: number; games: number }[];
  posts: FeedPostDto[];
  /** Посты команды от организаторов (`USER_POSTS_ENABLED`). */
  userPosts?: import('./posts').UserPostDto[];
}

export interface DiscoverDto {
  players: (TeamPlayerDto & { following: boolean })[];
  teams: (CommunityDto & { players: number; following: boolean })[];
}

/** Подсказки до ввода и список «Мои подписки» — в той же форме, что и результаты поиска. */
export type SuggestionsDto = DiscoverDto;
export type FollowingDto = DiscoverDto;

export interface BlockedUserDto { userId: number; name: string; photoUrl: string | null }
export interface BlocksDto { blocked: BlockedUserDto[] }

export interface ReportInput { target: ReportTarget; id: number; reason: ReportReason; comment?: string; block?: boolean }
