import { ACHIEVEMENT_IDS, ACTIVITY_KINDS, MATCH_REQUEST_STATUSES, TEAM_MATCH_STATUSES, WANTED_KINDS, APP_THEMES, FEED_REACTIONS, FOLLOW_KINDS, POST_AUDIENCES, PROFILE_VISIBILITIES, REPORT_REASONS, REPORT_TARGETS } from '@altynka/core';
import { sql } from 'drizzle-orm';
import { check, foreignKey, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const communities = sqliteTable('communities', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  tgChatId: integer('tg_chat_id').notNull().unique(),
  title: text('title').notNull(),
  active: integer('active', { mode: 'boolean' }).notNull().default(true),
  /** Срок закрытия последнего голосования группы, уже учтённого в короне MVP; null — корону ещё не считали. */
  crownClosesAt: integer('crown_closes_at'),
  /** Ссылка группы с одобрением для заявок гостей; создаёт бот при первой заявке. */
  joinLink: text('join_link'),
  /** Есть ли у бота право «Добавлять участников» (обновляют /bind и my_chat_member). */
  canInvite: integer('can_invite', { mode: 'boolean' }).notNull().default(false),
  /** Открытая команда: видна в поиске и по ссылке постороннему. Меняет только администратор Telegram-группы. */
  public: integer('public', { mode: 'boolean' }).notNull().default(false),
  /** Скрыта модерацией по жалобе: для посторонних закрыта, даже если `public`. */
  moderationHidden: integer('moderation_hidden', { mode: 'boolean' }).notNull().default(false),
  /** Город команды для поиска (`CITIES`); null — не указан. */
  city: text('city'),
});

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  tgId: integer('tg_id').notNull().unique(),
  firstName: text('first_name').notNull(),
  lastName: text('last_name'),
  username: text('username'),
  displayName: text('display_name').notNull(),
  kaspiPhone: text('kaspi_phone'),
  profileCompletedAt: integer('profile_completed_at'),
  playingPosition: text('playing_position', { enum: ['goalkeeper', 'defender', 'midfielder', 'forward', 'universal'] }),
  dominantFoot: text('dominant_foot', { enum: ['right', 'left', 'both'] }),
  theme: text('theme', { enum: APP_THEMES }).notNull().default('dark'),
  pinnedAchievement: text('pinned_achievement', { enum: ACHIEVEMENT_IDS }),
  notificationsEnabled: integer('notifications_enabled', { mode: 'boolean' }).notNull().default(false),
  pmAvailable: integer('pm_available', { mode: 'boolean' }).notNull().default(false),
  /** Последнее фото из Telegram initData; обновляется при входе в мини-апп. */
  photoUrl: text('photo_url'),
  /** Понедельник, когда бот последний раз просил отметить дни на неделю. */
  availabilityAskedOn: text('availability_asked_on'),
  createdAt: integer('created_at').notNull(),
  /** Человек удалил свои данные: профиль обезличен, `tg_id = -id`, повторный вход создаёт новый профиль. */
  deletedAt: integer('deleted_at'),
  /** Кто видит профиль: только общие группы или все. */
  profileVisibility: text('profile_visibility', { enum: PROFILE_VISIBILITIES }).notNull().default('groups'),
  /** Скрыт модерацией по жалобе: для посторонних закрыт, даже если `profile_visibility = 'public'`. */
  moderationHidden: integer('moderation_hidden', { mode: 'boolean' }).notNull().default(false),
  /** Город игрока для поиска (`CITIES`). */
  city: text('city'),
});

export const memberships = sqliteTable(
  'memberships',
  {
    communityId: integer('community_id').notNull().references(() => communities.id),
    userId: integer('user_id').notNull().references(() => users.id),
    role: text('role', { enum: ['organizer', 'player'] }).notNull().default('player'),
    level: integer('level').notNull().default(5),
    /** Когда членство в группе последний раз подтвердил Telegram; 0 — ни разу. */
    checkedAt: integer('checked_at').notNull().default(0),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    telegramAdmin: integer('telegram_admin', { mode: 'boolean' }).notNull().default(false),
    legacy: integer('legacy', { mode: 'boolean' }).notNull().default(false),
    /** Травму отмечает администратор группы; видна только в этой группе. */
    injured: integer('injured', { mode: 'boolean' }).notNull().default(false),
    /** Действующий MVP группы; пересчитывает refreshCrowns, когда закрывается голосование. */
    reigningMvp: integer('reigning_mvp', { mode: 'boolean' }).notNull().default(false),
  },
  t => [primaryKey({ columns: [t.communityId, t.userId] }), index('memberships_user').on(t.userId, t.communityId)],
);

export const events = sqliteTable('events', {
  protocolVersion: integer('protocol_version').$type<0 | 1>().notNull().default(0),
  startedAt: integer('started_at'),
  completedAt: integer('completed_at'),
  gameRevision: integer('game_revision').notNull().default(0),
  rosterRevision: integer('roster_revision').notNull().default(0),
  gameStateJson: text('game_state_json'),
  gameTimerJson: text('game_timer_json'),
  gameLiveJson: text('game_live_json'),
  reviewSyncPending: integer('review_sync_pending', { mode: 'boolean' }).notNull().default(false),
  ratingEnabled: integer('rating_enabled', { mode: 'boolean' }).notNull().default(false),
  ratingSnapshot: text('rating_snapshot'),
  id: integer('id').primaryKey({ autoIncrement: true }),
  communityId: integer('community_id').notNull().references(() => communities.id),
  telegramChatId: integer('telegram_chat_id'),
  date: text('date').notNull(),
  comment: text('comment'),
  startTime: text('start_time'),
  durationHours: integer('duration_hours').$type<1 | 2>(),
  place: text('place'),
  status: text('status', { enum: ['collecting', 'scheduled', 'billing', 'closed', 'cancelled'] })
    .notNull()
    .default('collecting'),
  baseLimit: integer('base_limit').notNull().default(10),
  teamCount: integer('team_count').$type<2 | 3>(),
  teamColors: text('team_colors'),
  teamColorsRevision: integer('team_colors_revision').notNull().default(0),
  teamsPublishedAt: integer('teams_published_at'),
  /** Снимок основы на момент сохранения составов: отличие = составы устарели. */
  teamsRoster: text('teams_roster'),
  eventMessageId: integer('event_message_id'),
  teamsMessageId: integer('teams_message_id'),
  createdBy: integer('created_by').notNull().references(() => users.id),
  createdAt: integer('created_at').notNull(),
  /** Открытый матч: сколько мест отдано посторонним; null — матч не в поиске. */
  openSpots: integer('open_spots'),
  /** Матч своей группы в матче команд (openspec/changes/team-matches). */
  teamMatchId: integer('team_match_id'),
}, t => [index('events_game_review_recovery').on(t.reviewSyncPending,t.completedAt)]);

export const signups = sqliteTable(
  'signups',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    eventId: integer('event_id').notNull().references(() => events.id),
    userId: integer('user_id').references(() => users.id),
    guestName: text('guest_name'),
    invitedBy: integer('invited_by').references(() => users.id),
    /** Кто записал участника на матч; null — записался сам. */
    addedBy: integer('added_by').references(() => users.id),
    seq: integer('seq').notNull(),
    /** Не используется: очередь строгая, ручного перевода в основу нет. Колонка осталась от первой версии. */
    manual: integer('manual', { mode: 'boolean' }).notNull().default(false),
    leftAt: integer('left_at'),
    guestLevel: integer('guest_level'),
    createdAt: integer('created_at').notNull(),
    /** Ждущее приглашение по ссылке: токен из `startapp=i<token>`; после принятия — null. */
    inviteToken: text('invite_token'),
    inviteExpiresAt: integer('invite_expires_at'),
  },
  t => [
    uniqueIndex('signups_event_seq').on(t.eventId, t.seq),
    uniqueIndex('signups_event_user').on(t.eventId, t.userId).where(sql`user_id is not null`),
    uniqueIndex('signups_invite_token').on(t.inviteToken).where(sql`invite_token is not null`),
  ],
);

export const JOIN_REQUEST_STATUSES = ['opened', 'pending', 'approved', 'declined', 'cancelled'] as const;
/** Заявка гостя в группу: opened — открыл ссылку группы, pending — Telegram прислал заявку. */
export const joinRequests = sqliteTable(
  'join_requests',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    communityId: integer('community_id').notNull().references(() => communities.id),
    userId: integer('user_id').notNull().references(() => users.id),
    eventId: integer('event_id').references(() => events.id),
    status: text('status', { enum: JOIN_REQUEST_STATUSES }).notNull(),
    createdAt: integer('created_at').notNull(),
    requestedAt: integer('requested_at'),
    decidedBy: integer('decided_by').references(() => users.id),
    decidedAt: integer('decided_at'),
  },
  t => [uniqueIndex('join_requests_open').on(t.communityId, t.userId).where(sql`status in ('opened', 'pending')`)],
);

export const teamAssignments = sqliteTable('team_assignments', {
  signupId: integer('signup_id').primaryKey().references(() => signups.id, { onDelete: 'cascade' }),
  eventId: integer('event_id').notNull().references(() => events.id),
  teamIndex: integer('team_index').notNull(),
});

export const bills = sqliteTable('bills', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  eventId: integer('event_id').notNull().unique().references(() => events.id),
  receiverUserId: integer('receiver_user_id').notNull().references(() => users.id),
  fieldAmount: integer('field_amount').notNull(),
  extrasJson: text('extras_json').notNull().default('[]'),
  participantsJson: text('participants_json').notNull().default('[]'),
  share: integer('share').notNull(),
  status: text('status', { enum: ['open', 'closed'] }).notNull().default('open'),
  messageId: integer('message_id'),
  createdAt: integer('created_at').notNull(),
});

export const billLines = sqliteTable(
  'bill_lines',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    billId: integer('bill_id').notNull().references(() => bills.id),
    userId: integer('user_id').notNull().references(() => users.id),
    units: integer('units').notNull(),
    amount: integer('amount').notNull(),
    paidAmount: integer('paid_amount'),
    markedBy: integer('marked_by').references(() => users.id),
    paidAt: integer('paid_at'),
  },
  t => [uniqueIndex('bill_lines_bill_user').on(t.billId, t.userId)],
);

export type CommunityRow = typeof communities.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type MembershipRow = typeof memberships.$inferSelect;
export type EventRow = typeof events.$inferSelect;
export type SignupRow = typeof signups.$inferSelect;
export type JoinRequestRow = typeof joinRequests.$inferSelect;
export type BillRow = typeof bills.$inferSelect;
export type BillLineRow = typeof billLines.$inferSelect;

export const skillAssessments = sqliteTable('skill_assessments', {
  userId: integer('user_id').primaryKey().references(() => users.id),
  version: integer('version').notNull().default(1),
  teamwork: integer('teamwork').notNull(), dribbling: integer('dribbling').notNull(),
  technique: integer('technique').notNull(), shooting: integer('shooting').notNull(),
  stamina: integer('stamina').notNull(), physical: integer('physical').notNull(),
  passing: integer('passing').notNull(), defending: integer('defending').notNull(),
  createdAt: integer('created_at').notNull(),
}, t => [...[
  t.teamwork, t.dribbling, t.technique, t.shooting, t.stamina, t.physical, t.passing, t.defending,
].map(column => check(`skill_${column.name}_range`, sql`typeof(${column}) = 'integer' and ${column} between 1 and 10`))]);

export const matchReviews = sqliteTable('match_reviews', {
  eventId: integer('event_id').primaryKey().references(() => events.id),
  completedAt: integer('completed_at').notNull(),
  completedBy: integer('completed_by').notNull().references(() => users.id),
  closesAt: integer('closes_at').notNull(),
  rosterJson: text('roster_json').notNull(),
}, t => [check('review_deadline', sql`${t.closesAt} > ${t.completedAt}`),
  check('review_roster_json', sql`json_valid(${t.rosterJson}) and json_array_length(${t.rosterJson}) > 0`), index('match_reviews_deadline').on(t.closesAt)]);
export const matchParticipants = sqliteTable('match_participants', {
  eventId: integer('event_id').notNull().references(() => matchReviews.eventId),
  signupId: integer('signup_id').notNull().references(() => signups.id),
  userId: integer('user_id').references(() => users.id),
  name: text('name').notNull(),
}, t => [primaryKey({ columns: [t.eventId, t.signupId] }), uniqueIndex('match_participants_user').on(t.eventId, t.userId)]);
export const reviewSubmissions = sqliteTable('review_submissions', {
  eventId: integer('event_id').notNull().references(() => matchReviews.eventId),
  userId: integer('user_id').notNull().references(() => users.id),
  payloadJson: text('payload_json').notNull(),
  skipped: integer('skipped', { mode: 'boolean' }).notNull(),
  gameScore: integer('game_score'),
  createdAt: integer('created_at').notNull(),
}, t => [primaryKey({ columns: [t.eventId, t.userId] }),
  foreignKey({ columns: [t.eventId, t.userId], foreignColumns: [matchParticipants.eventId, matchParticipants.userId] }),
  check('submission_payload_json', sql`json_valid(${t.payloadJson})`),
  check('submission_game_score', sql`${t.gameScore} is null or (typeof(${t.gameScore}) = 'integer' and ${t.gameScore} between 1 and 10)`),
  check('submission_skipped', sql`${t.skipped} in (0, 1)`),
  check('submission_answers', sql`(${t.skipped} = 1 and ${t.gameScore} is null and json_array_length(${t.payloadJson}, '$.scores') = 0) or (${t.skipped} = 0 and (${t.gameScore} is not null or json_array_length(${t.payloadJson}, '$.scores') > 0))`)]);
export const playerVotes = sqliteTable('player_votes', {
  eventId: integer('event_id').notNull().references(() => matchReviews.eventId),
  authorId: integer('author_id').notNull().references(() => users.id),
  recipientId: integer('recipient_id').notNull().references(() => users.id),
  score: integer('score').notNull(),
}, t => [primaryKey({ columns: [t.eventId, t.authorId, t.recipientId] }),
  foreignKey({ columns: [t.eventId, t.authorId], foreignColumns: [reviewSubmissions.eventId, reviewSubmissions.userId] }),
  foreignKey({ columns: [t.eventId, t.recipientId], foreignColumns: [matchParticipants.eventId, matchParticipants.userId] }),
  check('player_vote_score', sql`typeof(${t.score}) = 'integer' and ${t.score} between 1 and 10`),
  check('player_vote_other', sql`${t.authorId} <> ${t.recipientId}`), index('player_votes_recipient').on(t.recipientId, t.eventId)]);
/**
 * Итоги оценок игрока в матче, которые ведёт триггер на player_votes. Оценка за матч — среднее
 * без одной самой низкой и одной самой высокой (`matchScoreSql` в domain/matchScore.ts).
 */
export const matchScores = sqliteTable('match_scores', {
  eventId: integer('event_id').notNull().references(() => matchReviews.eventId),
  userId: integer('user_id').notNull().references(() => users.id),
  total: integer('total').notNull(),
  votes: integer('votes').notNull(),
  minScore: integer('min_score').notNull().default(0),
  maxScore: integer('max_score').notNull().default(0),
}, t => [primaryKey({ columns: [t.eventId, t.userId] }), index('match_scores_user').on(t.userId, t.eventId)]);
export const awardVotes = sqliteTable('award_votes', {
  eventId: integer('event_id').notNull().references(() => matchReviews.eventId),
  authorId: integer('author_id').notNull().references(() => users.id),
  award: text('award').$type<import('@altynka/core').AwardKey>().notNull(),
  /** Место в бюллетене MVP (1–3, `0027_mvp_ballot`); у наград по позициям всегда 1. */
  place: integer('place').notNull().default(1),
  recipientId: integer('recipient_id').notNull().references(() => users.id),
}, t => [primaryKey({ columns: [t.eventId, t.authorId, t.award, t.place] }),
  foreignKey({ columns: [t.eventId, t.authorId], foreignColumns: [reviewSubmissions.eventId, reviewSubmissions.userId] }),
  foreignKey({ columns: [t.eventId, t.recipientId], foreignColumns: [matchParticipants.eventId, matchParticipants.userId] }),
  check('award_vote_kind', sql`${t.award} in ('mvp', 'forward', 'midfielder', 'defender', 'goalkeeper')`),
  check('award_vote_other', sql`${t.authorId} <> ${t.recipientId}`),
  check('award_vote_place', sql`typeof(${t.place}) = 'integer' and ${t.place} between 1 and 3 and (${t.award} = 'mvp' or ${t.place} = 1)`),
  index('award_votes_recipient').on(t.recipientId, t.eventId), uniqueIndex('award_votes_ballot').on(t.eventId, t.authorId, t.award, t.recipientId)]);

/** Лента группы: текст готов при записи, `variant` помнит использованную формулировку. */
export const feedPosts = sqliteTable('feed_posts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  communityId: integer('community_id').notNull().references(() => communities.id),
  eventId: integer('event_id').notNull().references(() => events.id),
  kind: text('kind').$type<import('@altynka/core').FeedKind>().notNull(),
  slot: text('slot').notNull(),
  variant: integer('variant').notNull(),
  position: integer('position').notNull().default(0),
  text: text('text').notNull(),
  highlightsJson: text('highlights_json').notNull().default('[]'),
  userId: integer('user_id').references(() => users.id),
  teamColor: text('team_color').$type<import('@altynka/core').TeamColor>(),
  createdAt: integer('created_at').notNull(),
  /** Карточки поста «Церемония» (`CeremonyCard[]`); у остальных постов null. */
  payloadJson: text('payload_json'),
  /** Кого называет пост: JSON-массив id людей, 0 — гость без профиля; null — пост старше миграции 0031. */
  peopleJson: text('people_json'),
}, t => [uniqueIndex('feed_posts_event_slot').on(t.eventId, t.slot), index('feed_posts_community_time').on(t.communityId, t.createdAt)]);

export const feedReactions = sqliteTable('feed_reactions', {
  eventId: integer('event_id').notNull().references(() => events.id),
  slot: text('slot').notNull(),
  userId: integer('user_id').notNull().references(() => users.id),
  reaction: text('reaction').$type<import('@altynka/core').FeedReaction>().notNull(),
  createdAt: integer('created_at').notNull(),
}, t => [primaryKey({ columns: [t.eventId, t.slot, t.userId] })]);

/** Посты, убранные администратором; ключ «матч + слот» переживает переписывание поста. */
export const feedHidden = sqliteTable('feed_hidden', {
  eventId: integer('event_id').notNull().references(() => events.id),
  slot: text('slot').notNull(),
  hiddenBy: integer('hidden_by').notNull().references(() => users.id),
  createdAt: integer('created_at').notNull(),
}, t => [primaryKey({ columns: [t.eventId, t.slot] })]);

/**
 * Отметка доступности на конкретную дату; общая для всех групп человека. Нет строки — «не указано».
 * Таблица `availability_weekly` из миграции 0016 осталась в базе, но больше не используется: обычный график убран.
 */
export const availabilityDays = sqliteTable('availability_days', {
  userId: integer('user_id').notNull().references(() => users.id),
  date: text('date').notNull(),
  status: text('status', { enum: ['yes', 'no'] }).notNull(),
  /** Окна времени через запятую; пусто — любое время. */
  parts: text('parts').notNull().default(''),
  updatedAt: integer('updated_at').notNull(),
}, t => [primaryKey({ columns: [t.userId, t.date] })]);

/** Площадка группы. Матч хранит название (`events.place`), а не ссылку: удаление площадки не трогает историю. */
export const venues = sqliteTable('venues', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  communityId: integer('community_id').notNull().references(() => communities.id),
  name: text('name').notNull(),
  address: text('address'),
  mapUrl: text('map_url'),
  /** Цена аренды за час в тенге. */
  hourlyRate: integer('hourly_rate'),
  createdBy: integer('created_by').references(() => users.id),
  createdAt: integer('created_at').notNull(),
}, t => [uniqueIndex('venues_community_name').on(t.communityId, t.name)]);

/** Сбой продакшена (ошибка API, бота, крона или мини-аппа). Крон присылает администратору сводку новых записей. */
export const opsIncidents = sqliteTable('ops_incidents', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  at: integer('at').notNull(),
  kind: text('kind').notNull(),
  detail: text('detail').notNull(),
}, t => [index('ops_incidents_at').on(t.at)]);

/** Служебные отметки эксплуатации: ключ → значение. */
export const opsState = sqliteTable('ops_state', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/** Подписка на игрока (`user`) или команду (`community`). */
export const follows = sqliteTable('follows', {
  followerId: integer('follower_id').notNull().references(() => users.id),
  targetKind: text('target_kind', { enum: FOLLOW_KINDS }).notNull(),
  targetId: integer('target_id').notNull(),
  createdAt: integer('created_at').notNull(),
}, t => [primaryKey({ columns: [t.followerId, t.targetKind, t.targetId] }), index('follows_target').on(t.targetKind, t.targetId)]);

/** Блокировка: заблокированный не видит открытый профиль заблокировавшего вне общих групп. */
export const blocks = sqliteTable('blocks', {
  blockerId: integer('blocker_id').notNull().references(() => users.id),
  blockedId: integer('blocked_id').notNull().references(() => users.id),
  createdAt: integer('created_at').notNull(),
}, t => [primaryKey({ columns: [t.blockerId, t.blockedId] }), index('blocks_blocked').on(t.blockedId)]);

/** Жалоба администратору приложения. Для поста `target_id` — матч, `target_slot` — слот поста. */
export const reports = sqliteTable('reports', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  reporterId: integer('reporter_id').notNull().references(() => users.id),
  targetKind: text('target_kind', { enum: REPORT_TARGETS }).notNull(),
  targetId: integer('target_id').notNull(),
  targetSlot: text('target_slot').notNull().default(''),
  reason: text('reason', { enum: REPORT_REASONS }).notNull(),
  comment: text('comment'),
  status: text('status', { enum: ['open', 'hidden', 'dismissed'] }).notNull().default('open'),
  createdAt: integer('created_at').notNull(),
  resolvedAt: integer('resolved_at'),
}, t => [
  uniqueIndex('reports_open').on(t.reporterId, t.targetKind, t.targetId, t.targetSlot).where(sql`status = 'open'`),
  index('reports_reporter_time').on(t.reporterId, t.createdAt),
  index('reports_target').on(t.targetKind, t.targetId, t.targetSlot),
]);
export type ReportRow = typeof reports.$inferSelect;

/** Свой пост игрока или команды (`community_id`). Автор пуст, если он удалил свои данные, а пост команды остался. */
export const userPosts = sqliteTable('user_posts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  authorUserId: integer('author_user_id').references(() => users.id),
  communityId: integer('community_id').references(() => communities.id),
  audience: text('audience', { enum: POST_AUDIENCES }).notNull().default('groups'),
  text: text('text').notNull().default(''),
  createdAt: integer('created_at').notNull(),
  editedAt: integer('edited_at'),
  deletedAt: integer('deleted_at'),
  moderationHidden: integer('moderation_hidden', { mode: 'boolean' }).notNull().default(false),
  /** История: пропадает в это время; у обычного поста — null (openspec/changes/social-mechanics). */
  expiresAt: integer('expires_at'),
  /** Закреплён на странице команды. */
  pinnedAt: integer('pinned_at'),
}, t => [index('user_posts_expires').on(t.expiresAt), index('user_posts_author_time').on(t.authorUserId, t.createdAt), index('user_posts_community_time').on(t.communityId, t.createdAt)]);
export type UserPostRow = typeof userPosts.$inferSelect;

/** Кто посмотрел историю. */
export const storyViews = sqliteTable('story_views', {
  postId: integer('post_id').notNull().references(() => userPosts.id),
  userId: integer('user_id').notNull().references(() => users.id),
  viewedAt: integer('viewed_at').notNull(),
}, t => [primaryKey({ columns: [t.postId, t.userId] })]);
/** Опрос в посте: варианты по порядку, текст поста — вопрос. */
export const postPolls = sqliteTable('post_polls', {
  postId: integer('post_id').primaryKey().references(() => userPosts.id),
  optionsJson: text('options_json').notNull(),
});
export const pollVotes = sqliteTable('poll_votes', {
  postId: integer('post_id').notNull().references(() => userPosts.id),
  userId: integer('user_id').notNull().references(() => users.id),
  option: integer('option').notNull(),
  createdAt: integer('created_at').notNull(),
}, t => [primaryKey({ columns: [t.postId, t.userId] })]);
/** «Сохранённое»: закладки человека; автор о них не знает. */
export const postSaves = sqliteTable('post_saves', {
  userId: integer('user_id').notNull().references(() => users.id),
  postId: integer('post_id').notNull().references(() => userPosts.id),
  createdAt: integer('created_at').notNull(),
}, t => [primaryKey({ columns: [t.userId, t.postId] })]);

/** Фото: JPEG в base64 (пока в D1, см. design.md «Фото»); `post_id` пуст, пока фото не прикреплено к посту. */
export const media = sqliteTable('media', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  ownerUserId: integer('owner_user_id').notNull().references(() => users.id),
  key: text('key').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  size: integer('size').notNull(),
  data: text('data').notNull(),
  postId: integer('post_id').references(() => userPosts.id),
  position: integer('position').notNull().default(0),
  createdAt: integer('created_at').notNull(),
}, t => [uniqueIndex('media_key').on(t.key), index('media_post').on(t.postId, t.position), index('media_owner_time').on(t.ownerUserId, t.createdAt)]);

/** Комментарий к своему посту (`user_post`, id поста) или к посту о матче (`feed`, матч и слот). */
export const comments = sqliteTable('comments', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  targetKind: text('target_kind', { enum: ['user_post', 'feed'] }).notNull(),
  targetId: integer('target_id').notNull(),
  targetSlot: text('target_slot').notNull().default(''),
  authorUserId: integer('author_user_id').references(() => users.id),
  text: text('text').notNull(),
  createdAt: integer('created_at').notNull(),
  deletedAt: integer('deleted_at'),
}, t => [index('comments_target').on(t.targetKind, t.targetId, t.targetSlot, t.id), index('comments_author_time').on(t.authorUserId, t.createdAt)]);
export type CommentRow = typeof comments.$inferSelect;

export const userPostReactions = sqliteTable('user_post_reactions', {
  postId: integer('post_id').notNull().references(() => userPosts.id),
  userId: integer('user_id').notNull().references(() => users.id),
  reaction: text('reaction', { enum: FEED_REACTIONS }).notNull(),
  createdAt: integer('created_at').notNull(),
}, t => [primaryKey({ columns: [t.postId, t.userId] })]);

/** «Активность»: что случилось с постами и профилем человека. Цель — пост (`user_post` или `feed` по id строки ленты) или профиль. */
export const activity = sqliteTable('activity', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id').notNull().references(() => users.id),
  kind: text('kind', { enum: ACTIVITY_KINDS }).notNull(),
  actorUserId: integer('actor_user_id').references(() => users.id),
  targetKind: text('target_kind', { enum: ['user_post', 'feed', 'user', 'event', 'team_match'] }).notNull(),
  targetId: integer('target_id').notNull(),
  preview: text('preview').notNull().default(''),
  createdAt: integer('created_at').notNull(),
  readAt: integer('read_at'),
}, t => [index('activity_user_time').on(t.userId, t.createdAt), index('activity_target').on(t.targetKind, t.targetId)]);

/** Окно личных сообщений о комментариях: одно сообщение на пост за 30 минут, остальные копятся в `pending`. */
export const commentNotices = sqliteTable('comment_notices', {
  userId: integer('user_id').notNull().references(() => users.id),
  targetKind: text('target_kind', { enum: ['user_post', 'feed'] }).notNull(),
  targetId: integer('target_id').notNull(),
  lastSentAt: integer('last_sent_at').notNull().default(0),
  pending: integer('pending').notNull().default(0),
}, t => [primaryKey({ columns: [t.userId, t.targetKind, t.targetId] })]);

/** Матч двух команд: вызов, затем результат с подтверждением (openspec/changes/team-matches). */
export const teamMatches = sqliteTable('team_matches', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  homeCommunityId: integer('home_community_id').notNull().references(() => communities.id),
  awayCommunityId: integer('away_community_id').notNull().references(() => communities.id),
  status: text('status', { enum: TEAM_MATCH_STATUSES }).notNull().default('pending'),
  date: text('date').notNull(),
  startTime: text('start_time'),
  place: text('place'),
  message: text('message').notNull().default(''),
  createdBy: integer('created_by').references(() => users.id),
  createdAt: integer('created_at').notNull(),
  decidedBy: integer('decided_by').references(() => users.id),
  decidedAt: integer('decided_at'),
  homeEventId: integer('home_event_id').references(() => events.id),
  awayEventId: integer('away_event_id').references(() => events.id),
  homeReportHome: integer('home_report_home'),
  homeReportAway: integer('home_report_away'),
  awayReportHome: integer('away_report_home'),
  awayReportAway: integer('away_report_away'),
  reportedBy: integer('reported_by').references(() => users.id),
  reportedAt: integer('reported_at'),
  confirmedAt: integer('confirmed_at'),
}, t => [index('team_matches_home').on(t.homeCommunityId, t.status), index('team_matches_away').on(t.awayCommunityId, t.status), index('team_matches_status_time').on(t.status, t.reportedAt)]);
export type TeamMatchRow = typeof teamMatches.$inferSelect;

/** Заявка постороннего на открытый матч (openspec/changes/find-games). */
export const matchRequests = sqliteTable('match_requests', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  eventId: integer('event_id').notNull().references(() => events.id),
  userId: integer('user_id').notNull().references(() => users.id),
  status: text('status', { enum: MATCH_REQUEST_STATUSES }).notNull().default('pending'),
  createdAt: integer('created_at').notNull(),
  decidedBy: integer('decided_by').references(() => users.id),
  decidedAt: integer('decided_at'),
}, t => [uniqueIndex('match_requests_event_user').on(t.eventId, t.userId), index('match_requests_user_time').on(t.userId, t.createdAt)]);
export type MatchRequestRow = typeof matchRequests.$inferSelect;

/** Объявление «Ищу команду» / «Ищем игрока». */
export const wantedAds = sqliteTable('wanted_ads', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  kind: text('kind', { enum: WANTED_KINDS }).notNull(),
  authorUserId: integer('author_user_id').references(() => users.id),
  communityId: integer('community_id').references(() => communities.id),
  city: text('city').notNull(),
  position: text('position', { enum: ['goalkeeper', 'defender', 'midfielder', 'forward', 'universal'] }),
  text: text('text').notNull(),
  createdAt: integer('created_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
  closedAt: integer('closed_at'),
}, t => [index('wanted_ads_city_time').on(t.city, t.expiresAt), index('wanted_ads_author').on(t.authorUserId)]);
export type WantedAdRow = typeof wantedAds.$inferSelect;

export const wantedResponses = sqliteTable('wanted_responses', {
  adId: integer('ad_id').notNull().references(() => wantedAds.id),
  userId: integer('user_id').notNull().references(() => users.id),
  createdAt: integer('created_at').notNull(),
}, t => [primaryKey({ columns: [t.adId, t.userId] })]);
