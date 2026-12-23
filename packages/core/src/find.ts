import type { CommunityDto } from './api';
import type { PlayingPosition } from './profile';
import type { RatingSummary } from './find-rating';

/** Поиск: города, открытые матчи, объявления «ищу» (openspec/changes/find-games). */
export const CITIES = [
  'Алматы', 'Астана', 'Шымкент', 'Караганда', 'Актобе', 'Тараз', 'Павлодар', 'Усть-Каменогорск', 'Семей', 'Атырау',
  'Костанай', 'Кызылорда', 'Уральск', 'Петропавловск', 'Актау', 'Туркестан', 'Талдыкорган', 'Кокшетау', 'Экибастуз', 'Темиртау',
] as const;
export type City = typeof CITIES[number];
export const isCity = (v: unknown): v is City => typeof v === 'string' && (CITIES as readonly string[]).includes(v);

export const OPEN_SPOTS_MAX = 10;
export const MATCH_REQUESTS_PER_DAY = 10;
export const WANTED_TEXT_MAX = 300;
export const WANTED_ACTIVE_MAX = 3;
export const WANTED_TTL_DAYS = 14;
export const WANTED_KINDS = ['player', 'team'] as const;
export type WantedKind = typeof WANTED_KINDS[number];
export const MATCH_REQUEST_STATUSES = ['pending', 'approved', 'declined', 'cancelled'] as const;
export type MatchRequestStatus = typeof MATCH_REQUEST_STATUSES[number];

/** Открытый матч в поиске: без имён игроков. */
export interface OpenGameDto {
  eventId: number;
  community: CommunityDto & { city: City | null };
  date: string;
  startTime: string | null;
  durationHours: number | null;
  place: string | null;
  /** Записано в основу и сколько всего мест. */
  signedUp: number;
  limit: number;
  /** Свободно мест для посторонних. */
  spots: number;
  /** Моя заявка на этот матч. */
  myRequest: MatchRequestStatus | null;
  /** Я и так в этой группе: записываюсь как обычно. */
  member: boolean;
}
export interface OpenGamesDto { games: OpenGameDto[]; city: City | null }

/** Заявка на странице матча у организатора. */
export interface MatchRequestDto {
  id: number;
  user: { userId: number; name: string; photoUrl: string | null; playingPosition: PlayingPosition | null; rating: RatingSummary | null; username: string | null };
  status: MatchRequestStatus;
  createdAt: number;
}
export interface MatchOpenDto { openSpots: number | null; taken: number; requests: MatchRequestDto[] }

export interface WantedAdDto {
  id: number;
  kind: WantedKind;
  author: { userId: number; name: string; photoUrl: string | null } | null;
  team: CommunityDto | null;
  city: City;
  position: PlayingPosition | null;
  text: string;
  createdAt: number;
  expiresAt: number;
  responses: number;
  mine: boolean;
  responded: boolean;
}
export interface WantedAdsDto { ads: WantedAdDto[]; city: City | null }
export interface NewWantedInput { kind: WantedKind; city: City; position: PlayingPosition | null; text: string; communityId?: number }
