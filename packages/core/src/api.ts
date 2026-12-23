import type { Extra, LineState } from './bill';
import type { AppTheme, DominantFoot, PlayingPosition } from './profile';
import type { MatchReviewSummaryDto, PlayerRatingDto, PlayerSummaryDto } from './ratings';
import type { GameProtocolDto } from './games';
import type { TeamColor } from './teams';
import type { AchievementId } from './achievements';
import type { MySocialDto } from './social';

export type Role = 'admin' | 'organizer' | 'player';
export type EventStatus = 'collecting' | 'scheduled' | 'playing' | 'billing' | 'closed' | 'cancelled';

export interface CommunityDto { id: number; title: string; }
export interface CommunitiesDto { communities: CommunityDto[]; }
/** A group the person currently belongs to, with their role in it. */
export interface MyCommunityDto { id: number; title: string; role: Role }

/** Матч, где человек гость (пришёл по приглашению, в группе не состоит). */
export interface GuestMatchDto { eventId: number; date: string; startTime: string | null; status: EventStatus; community: CommunityDto }

/** Гость матча о вступлении в группу: есть ли заявка и принимает ли группа заявки (право бота). */
export interface GuestViewDto {
  joinRequest: 'none' | 'opened' | 'pending' | 'approved' | 'declined';
  canInvite: boolean;
}

export interface MeDto {
  rating?: PlayerRatingDto;
  userId: number;
  displayName: string;
  kaspiPhone: string | null;
  profileCompleted?: boolean;
  playingPosition?: PlayingPosition | null;
  dominantFoot?: DominantFoot | null;
  pinnedAchievement?: AchievementId | null;
  theme?: AppTheme;
  notifications?: { enabled: boolean; available: boolean };
  /** Confirmed groups, sorted by title; empty for a person without groups. */
  communities: MyCommunityDto[];
  /** Матчи чужих групп, куда человек пришёл по приглашению: предстоящие и за последние 14 дней. */
  guestMatches?: GuestMatchDto[];
  /** Настройки соцсети; нет поля — соцсеть выключена (`PUBLIC_PROFILES_ENABLED`). */
  social?: MySocialDto;
  /** Свои посты включены (`USER_POSTS_ENABLED`): непрочитанное в «Активности»; нет поля — постов нет. */
  posts?: { unreadActivity: number };
  /** Поиск игры (соцсеть включена): мой город и команды, где я организатор, с их городом. */
  find?: { city: import('./find').City | null; teams: { id: number; title: string; city: import('./find').City | null }[] };
  telegram?: {
    firstName: string;
    lastName: string | null;
    username: string | null;
    photoUrl: string | null;
  };
}

/** Площадка группы: организатор добавляет её один раз и потом выбирает при назначении матча. */
export interface VenueDto {
  id: number;
  name: string;
  address: string | null;
  mapUrl: string | null;
  /** Цена аренды за час в тенге. */
  hourlyRate: number | null;
}
export interface VenuesDto { venues: VenueDto[] }
export const VENUES_MAX = 30;

/** Ответ на «Пригласить» и «Отправить ссылку ещё раз»: ссылка, текст и подготовленное сообщение Telegram. */
export interface InviteMessageDto {
  link: string;
  /** Текст без разметки — для `t.me/share/url`, если подготовленное сообщение недоступно. */
  text: string;
  /** id для `Telegram.WebApp.shareMessage`; null — Telegram не подготовил сообщение. */
  preparedMessageId: string | null;
}

/** Ответ `POST /events/:id/invites`. */
export interface InviteCreatedDto extends InviteMessageDto {
  kind: 'main' | 'reserve';
  position: number;
  signupId: number;
  expiresAt: number;
}

/** Приглашение по ссылке глазами того, кто её открыл (`GET /invites/:token`). */
export interface InvitePreviewDto {
  eventId: number;
  date: string;
  startTime: string | null;
  place: string | null;
  communityId: number;
  communityTitle: string;
  inviterName: string;
  expiresAt: number;
  state: 'open' | 'expired';
}

/** Участник группы матча, которого ещё можно записать. */
export interface EventMemberDto { userId: number; displayName: string; photoUrl: string | null }

/** Ответ `POST /events/:id/members`. */
export interface AddMembersDto {
  added: { userId: number; kind: 'main' | 'reserve'; position: number }[];
  skipped: { userId: number; reason: 'already_signed_up' | 'not_found' | 'self' }[];
}

export interface SignupDto {
  id: number;
  seq: number;
  name: string;
  userId: number | null;
  /** Фото игрока из Telegram; у гостей и тех, кто не открывал мини-апп, его нет. */
  photoUrl?: string | null;
  guestOfName: string | null;
  invitedByUserId: number | null;
  /** Кто записал участника («Добавить» → «Участника группы»); null — записался сам. */
  addedByName?: string | null;
  addedByUserId?: number | null;
  /** Ждущее приглашение по ссылке: место держится до `expiresAt`. */
  invite?: { expiresAt: number };
  /** Гость, принявший приглашение: кто его позвал. */
  invitedByName?: string | null;
  /** Только для организатора и админа: уровень игрока или гостя (guestLevel ?? 5). */
  level?: number;
  /** Только для организатора и админа, только у игроков: сохранённый номер Kaspi (получатель счёта). */
  kaspiPhone?: string | null;
  /** Игрок отмечен травмированным в группе этого матча. */
  injured?: boolean;
  /** Действующий MVP группы этого матча. */
  reigningMvp?: boolean;
}

export interface EventSummaryDto {
  protocolVersion?: 0 | 1;
  startedAt?: number | null;
  completedAt?: number | null;
  /** Server snapshot used to keep kickoff behavior independent of the phone's clock. */
  serverNow?: number;
  id: number;
  date: string;
  status: EventStatus;
  startTime: string | null;
  durationHours: 1 | 2 | null;
  place: string | null;
  limit: number;
  mainCount: number;
  reserveCount: number;
  my: 'main' | 'reserve' | null;
  /** The viewer's place in the reserve queue (1-based); null outside the reserve. Optional for older responses. */
  myReservePosition?: number | null;
  community: CommunityDto;
  /** Only on finished matches in the home feed: the viewer's own result. */
  myResult?: import('./playerStatistics').MyMatchResult | null;
}

export interface TeamsDto {
  colors?: TeamColor[];
  colorsRevision?: number;
  ratingSnapshot?: Record<number, number>;
  teamCount: 2 | 3;
  teams: number[][];
  publishedAt: number | null;
  stale: boolean;
}

export interface BillLineDto {
  id: number;
  userId: number;
  name: string;
  units: number;
  amount: number;
  paidAmount: number | null;
  state: LineState;
  due: number;
}

export interface BillDto {
  id: number;
  receiver: { userId: number; name: string; kaspiPhone: string };
  fieldAmount: number;
  extras: Extra[];
  total: number;
  share: number;
  status: 'open' | 'closed';
  lines: BillLineDto[];
  /** Записи, между которыми поделен счёт: при правке галочки ставятся по ним. */
  participantSignupIds: number[];
}

export interface EventDetailDto extends EventSummaryDto {
  gameProtocol?: GameProtocolDto;
  review?: MatchReviewSummaryDto;
  comment: string | null;
  /** Матч команд, частью которого стал этот матч (openspec/changes/team-matches). */
  teamMatchId?: number | null;
  main: SignupDto[];
  reserve: SignupDto[];
  teams: TeamsDto | null;
  bill: BillDto | null;
  /** The viewer's role in this event's group. */
  viewerRole: Role;
  /** Только у гостя матча (пришёл по приглашению, в группе не состоит). */
  guest?: GuestViewDto;
  /** Map link (2GIS or another map) of the group's venue named like `place`; null for a venue without a link or a hand-typed place. */
  placeMapUrl?: string | null;
}

export interface MemberDto {
  userId: number;
  displayName: string;
  role: Role;
  level: number;
  /** Травма в этой группе; меняет только администратор группы. */
  injured: boolean;
}

export interface EventsListDto {
  active: EventSummaryDto[];
  past: EventSummaryDto[];
}

export interface MatchArchiveDto {
  events: EventSummaryDto[];
  nextCursor: string | null;
}

export type NotificationTaskDto =
  | { kind: 'skills'; id: string }
  | { kind: 'review'; id: string; eventId: number; date: string; place: string | null; closesAt: number; community: CommunityDto }
  | { kind: 'payment'; id: string; eventId: number; billId: number; date: string; place: string | null; due: number; receiverName: string; receiverKaspiPhone: string; community: CommunityDto }
  | { kind: 'schedule'; id: string; eventId: number; date: string; place: string | null; community: CommunityDto }
  /** Гость матча просится в группу: решает организатор или администратор. */
  | { kind: 'join_request'; id: string; requestId: number; userId: number; name: string; photoUrl: string | null; community: CommunityDto };

export interface NotificationsDto {
  tasks: NotificationTaskDto[];
}

/** Players of each of the viewer's groups; one person may appear in several groups with the same rating. */
export interface PlayersDto { groups: { community: CommunityDto; role: Role; players: PlayerSummaryDto[] }[] }
