import {
  addDays, escapeHtml, isCity, MATCH_REQUESTS_PER_DAY, OPEN_SPOTS_MAX, todayAlmaty, WANTED_ACTIVE_MAX, WANTED_TEXT_MAX, WANTED_TTL_DAYS,
  type City, type MatchOpenDto, type MatchRequestDto, type NewWantedInput, type OpenGameDto, type WantedAdDto,
} from '@altynka/core';
import { and, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { communities, events, matchRequests, memberships, signups, users, wantedAds, wantedResponses } from '../db/schema';
import { TgRejected, type TgClient } from '../telegram/client';
import { miniAppLink, type LinkEnv } from '../telegram/links';
import { recordActivity } from './activity';
import { getEvent, isClosed, isUniqueViolation, loadQueue, movesNotices, syncEvent, type Deps } from './events';
import { playerRatings } from './ratings';
import { guardRosterMutation } from './rosterGuard';
import { blockedEitherWay, notBlockedSql } from './visibility';

/**
 * Поиск игры (openspec/changes/find-games): город, открытые матчи с заявками, объявления «ищу».
 * Принятая заявка — та же запись гостя, что и по приглашению: `invited_by` = принявший организатор.
 */
const DAY_MS = 86_400_000;
const OPEN_STATUSES = ['collecting', 'scheduled'] as const;

export async function setUserCity(db: Db, userId: number, city: City | null): Promise<void> {
  await db.update(users).set({ city }).where(eq(users.id, userId));
}
export async function setTeamCity(db: Db, communityId: number, city: City | null): Promise<void> {
  await db.update(communities).set({ city }).where(eq(communities.id, communityId));
}

/** Личное сообщение тем, кто разрешил уведомления; заблокировавший бота просто пропускается. */
export async function tell(db: Db, tg: TgClient, userId: number, html: string, button?: { text: string; url: string }): Promise<void> {
  const [u] = await db.select({ tgId: users.tgId, pm: users.pmAvailable, on: users.notificationsEnabled, deleted: users.deletedAt }).from(users).where(eq(users.id, userId));
  if (!u || !u.pm || !u.on || u.deleted !== null) return;
  try { await tg.sendMessage(u.tgId, html, button ? { keyboard: { inline_keyboard: [[button]] } } : {}); }
  catch (e) { if (!(e instanceof TgRejected)) throw e; }
}

const approvedCount = (eventId: number) => sql<number>`(SELECT count(*) FROM match_requests r WHERE r.event_id = ${eventId} AND r.status = 'approved')`;

// ——— Открытые матчи ———

/** «Ищем игроков»: сколько мест отдать посторонним; null — убрать матч из поиска. Ждущие заявки при закрытии отклоняются. */
export async function setOpenSpots(d: Deps, eventId: number, spots: number | null): Promise<'ok' | 'not_found' | 'closed' | 'invalid'> {
  const ev = await getEvent(d.db, eventId);
  if (!ev) return 'not_found';
  if (spots !== null && (!Number.isInteger(spots) || spots < 1 || spots > OPEN_SPOTS_MAX)) return 'invalid';
  if (spots !== null && (isClosed(ev, d.now) || !(OPEN_STATUSES as readonly string[]).includes(ev.status))) return 'closed';
  await d.db.update(events).set({ openSpots: spots }).where(eq(events.id, eventId));
  if (spots === null) {
    await d.db.update(matchRequests).set({ status: 'declined', decidedAt: d.now })
      .where(and(eq(matchRequests.eventId, eventId), eq(matchRequests.status, 'pending')));
  }
  return 'ok';
}

/** Открытые матчи города (или всех городов) с сегодняшнего дня, где есть места или моя заявка. */
export async function openGames(d: Deps, viewerId: number, city: City | null): Promise<OpenGameDto[]> {
  const today = todayAlmaty(new Date(d.now));
  const rows = await d.db.all<{ eventId: number; communityId: number; title: string; city: string | null; date: string; startTime: string | null;
    durationHours: number | null; place: string | null; baseLimit: number; openSpots: number; taken: number; signed: number; myRequest: string | null; member: number }>(sql`
    SELECT e.id AS eventId, c.id AS communityId, c.title, c.city, e.date, e.start_time AS startTime, e.duration_hours AS durationHours, e.place,
      e.base_limit AS baseLimit, e.open_spots AS openSpots,
      (SELECT count(*) FROM match_requests r WHERE r.event_id = e.id AND r.status = 'approved') AS taken,
      (SELECT count(*) FROM signups s WHERE s.event_id = e.id AND s.left_at IS NULL AND (s.invite_expires_at IS NULL OR s.invite_expires_at > ${d.now})) AS signed,
      (SELECT r.status FROM match_requests r WHERE r.event_id = e.id AND r.user_id = ${viewerId}) AS myRequest,
      EXISTS (SELECT 1 FROM memberships m WHERE m.community_id = c.id AND m.user_id = ${viewerId} AND m.active = 1) AS member
    FROM events e JOIN communities c ON c.id = e.community_id
    WHERE e.open_spots IS NOT NULL AND e.status IN ('collecting', 'scheduled') AND e.date >= ${today} AND e.date <= ${addDays(today, 30)}
      AND c.active = 1 AND c.moderation_hidden = 0 ${city ? sql`AND c.city = ${city}` : sql``}
      AND ${notBlockedSql(viewerId, sql`e.created_by`)}
    ORDER BY e.date, coalesce(e.start_time, '99:99'), e.id LIMIT 50`);
  return rows.map(r => ({
    eventId: Number(r.eventId), community: { id: Number(r.communityId), title: r.title, city: isCity(r.city) ? r.city : null },
    date: r.date, startTime: r.startTime, durationHours: r.durationHours === null ? null : Number(r.durationHours), place: r.place,
    signedUp: Math.min(Number(r.signed), Number(r.baseLimit)), limit: Number(r.baseLimit),
    spots: Math.max(0, Number(r.openSpots) - Number(r.taken)), myRequest: (r.myRequest as OpenGameDto['myRequest']) ?? null, member: !!Number(r.member),
  })).filter(g => g.spots > 0 || g.myRequest !== null);
}

export type RequestResult = 'ok' | 'not_found' | 'member' | 'full' | 'too_many' | 'exists';

/** «Хочу сыграть»: заявка постороннего; организаторам — личное сообщение и строка «Активности». */
export async function requestToPlay(d: Deps, tg: TgClient, env: LinkEnv, eventId: number, userId: number): Promise<RequestResult> {
  const [game] = (await openGames(d, userId, null)).filter(g => g.eventId === eventId);
  if (!game) return 'not_found';
  if (game.member) return 'member';
  if (game.myRequest === 'pending' || game.myRequest === 'approved') return 'exists';
  if (game.spots <= 0) return 'full';
  const [today] = await d.db.select({ n: sql<number>`count(*)` }).from(matchRequests)
    .where(and(eq(matchRequests.userId, userId), gt(matchRequests.createdAt, d.now - DAY_MS)));
  if (Number(today?.n ?? 0) >= MATCH_REQUESTS_PER_DAY) return 'too_many';
  await d.db.insert(matchRequests).values({ eventId, userId, status: 'pending', createdAt: d.now })
    .onConflictDoUpdate({ target: [matchRequests.eventId, matchRequests.userId], set: { status: 'pending', createdAt: d.now, decidedBy: null, decidedAt: null } });
  const [me] = await d.db.select({ name: users.displayName }).from(users).where(eq(users.id, userId));
  const ev = await getEvent(d.db, eventId);
  const organizers = [...new Set([...(ev ? [ev.createdBy] : []), ...await managersOf(d.db, game.community.id)])];
  for (const id of organizers) {
    await recordActivity(d, { userId: id, kind: 'request', actorUserId: userId, targetKind: 'event', targetId: eventId, preview: `${game.date}${game.place ? `, ${game.place}` : ''}` });
    await tell(d.db, tg, id, `🙋 <b>${escapeHtml(me?.name ?? 'Игрок')}</b> хочет сыграть в вашем матче ${escapeHtml(game.date)}${game.startTime ? ` в ${escapeHtml(game.startTime)}` : ''}. Свободных мест: ${game.spots}.`,
      { text: 'Посмотреть заявку', url: miniAppLink(env, `e${eventId}`) });
  }
  return 'ok';
}

export async function cancelRequest(db: Db, eventId: number, userId: number): Promise<void> {
  await db.update(matchRequests).set({ status: 'cancelled' })
    .where(and(eq(matchRequests.eventId, eventId), eq(matchRequests.userId, userId), eq(matchRequests.status, 'pending')));
}

/** Организаторы и администраторы группы по ролям в членстве (без проверки Telegram: это только уведомление). */
/** Организаторы группы и её администраторы в Telegram (по последней сохранённой отметке). */
export async function managersOf(db: Db, communityId: number): Promise<number[]> {
  const rows = await db.select({ id: memberships.userId }).from(memberships)
    .where(and(eq(memberships.communityId, communityId), eq(memberships.active, true), or(eq(memberships.role, 'organizer'), eq(memberships.telegramAdmin, true))));
  return rows.map(r => r.id);
}

/** Блок «Ищем игроков» на странице матча у организатора. */
export async function matchOpen(d: Deps, eventId: number): Promise<MatchOpenDto> {
  const ev = await getEvent(d.db, eventId);
  const rows = await d.db.select({ r: matchRequests, name: users.displayName, photo: users.photoUrl, position: users.playingPosition, username: users.username })
    .from(matchRequests).innerJoin(users, eq(users.id, matchRequests.userId))
    .where(and(eq(matchRequests.eventId, eventId), inArray(matchRequests.status, ['pending', 'approved']), isNull(users.deletedAt)))
    .orderBy(matchRequests.createdAt);
  const ratings = await playerRatings(d.db, rows.map(r => r.r.userId), d.now);
  const requests: MatchRequestDto[] = rows.map(({ r, name, photo, position, username }) => {
    const rating = ratings.get(r.userId)?.rating;
    return { id: r.id, status: r.status, createdAt: r.createdAt,
      user: { userId: r.userId, name, photoUrl: photo, playingPosition: position, username, rating: rating ? { value: rating.value, matchesCount: rating.matchesCount } : null } };
  });
  return { openSpots: ev?.openSpots ?? null, taken: requests.filter(r => r.status === 'approved').length, requests };
}

export type DecideResult = 'ok' | 'not_found' | 'full' | 'closed';

/** Принять или отклонить заявку. Принятый записывается на матч гостем, приглашённым организатором. */
export async function decideRequest(d: Deps, tg: TgClient, env: LinkEnv, eventId: number, requestId: number, deciderId: number, approve: boolean): Promise<DecideResult> {
  const [req] = await d.db.select().from(matchRequests).where(and(eq(matchRequests.id, requestId), eq(matchRequests.eventId, eventId), eq(matchRequests.status, 'pending')));
  if (!req) return 'not_found';
  const ev = await getEvent(d.db, eventId);
  if (!ev) return 'not_found';
  if (!approve) {
    await d.db.update(matchRequests).set({ status: 'declined', decidedBy: deciderId, decidedAt: d.now }).where(eq(matchRequests.id, requestId));
    await tell(d.db, tg, req.userId, `В этот раз не получилось: организатор матча ${escapeHtml(ev.date)} не принял заявку. Посмотри другие игры в поиске.`,
      { text: 'Найти игру', url: miniAppLink(env, 'find') });
    return 'ok';
  }
  if (isClosed(ev, d.now)) return 'closed';
  const [{ n }] = await d.db.all<{ n: number }>(sql`SELECT ${approvedCount(eventId)} AS n`);
  if (ev.openSpots === null || Number(n) >= ev.openSpots) return 'full';
  const result = await guardRosterMutation(async (): Promise<DecideResult> => {
    const before = await loadQueue(d.db, eventId, ev.baseLimit);
    const [old] = await d.db.select().from(signups).where(and(eq(signups.eventId, eventId), eq(signups.userId, req.userId)));
    if (old && old.leftAt === null) return 'ok';
    if (old) await d.db.delete(signups).where(eq(signups.id, old.id));
    try {
      await d.db.run(sql`INSERT INTO signups (event_id, user_id, invited_by, seq, manual, created_at)
        SELECT ${eventId}, ${req.userId}, ${deciderId}, next, 0, ${d.now} FROM (SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM signups WHERE event_id = ${eventId})`);
    } catch (e) { if (!isUniqueViolation(e)) throw e; }
    await syncEvent(d, eventId, movesNotices(before, await loadQueue(d.db, eventId, ev.baseLimit)));
    return 'ok';
  }, 'closed' as DecideResult);
  if (result !== 'ok') return result;
  await d.db.update(matchRequests).set({ status: 'approved', decidedBy: deciderId, decidedAt: d.now }).where(eq(matchRequests.id, requestId));
  await tell(d.db, tg, req.userId, `✅ Тебя взяли на матч ${escapeHtml(ev.date)}${ev.startTime ? ` в ${escapeHtml(ev.startTime)}` : ''}${ev.place ? `, ${escapeHtml(ev.place)}` : ''}. До встречи на поле!`,
    { text: 'Открыть матч', url: miniAppLink(env, `e${eventId}`) });
  return 'ok';
}

// ——— Объявления ———

export type WantedResult = { id: number } | 'forbidden' | 'too_many' | 'invalid';

export async function createWanted(d: Deps, userId: number, manages: ReadonlySet<number>, input: NewWantedInput): Promise<WantedResult> {
  const text = input.text.trim();
  if (!text || [...text].length > WANTED_TEXT_MAX || !isCity(input.city)) return 'invalid';
  const communityId = input.kind === 'team' ? input.communityId ?? null : null;
  if (input.kind === 'team' && (communityId === null || !manages.has(communityId))) return 'forbidden';
  const [live] = await d.db.select({ n: sql<number>`count(*)` }).from(wantedAds)
    .where(and(eq(wantedAds.authorUserId, userId), isNull(wantedAds.closedAt), gt(wantedAds.expiresAt, d.now)));
  if (Number(live?.n ?? 0) >= WANTED_ACTIVE_MAX) return 'too_many';
  const [row] = await d.db.insert(wantedAds).values({ kind: input.kind, authorUserId: userId, communityId, city: input.city, position: input.position,
    text, createdAt: d.now, expiresAt: d.now + WANTED_TTL_DAYS * DAY_MS }).returning({ id: wantedAds.id });
  return { id: row.id };
}

export async function closeWanted(db: Db, userId: number, adId: number, now: number): Promise<'ok' | 'not_found'> {
  const r = await db.update(wantedAds).set({ closedAt: now })
    .where(and(eq(wantedAds.id, adId), eq(wantedAds.authorUserId, userId), isNull(wantedAds.closedAt))).returning({ id: wantedAds.id });
  return r.length ? 'ok' : 'not_found';
}

/** Живые объявления города (и свои, где бы они ни были), без заблокированных в обе стороны. */
export async function listWanted(d: Deps, viewerId: number, city: City | null, kind?: 'player' | 'team'): Promise<WantedAdDto[]> {
  const rows = await d.db.all<{ id: number; kind: 'player' | 'team'; authorId: number | null; name: string | null; photo: string | null; communityId: number | null;
    title: string | null; city: string; position: WantedAdDto['position']; text: string; createdAt: number; expiresAt: number; responses: number; responded: number }>(sql`
    SELECT a.id, a.kind, a.author_user_id AS authorId, u.display_name AS name, u.photo_url AS photo, a.community_id AS communityId, c.title,
      a.city, a.position, a.text, a.created_at AS createdAt, a.expires_at AS expiresAt,
      (SELECT count(*) FROM wanted_responses r WHERE r.ad_id = a.id) AS responses,
      EXISTS (SELECT 1 FROM wanted_responses r WHERE r.ad_id = a.id AND r.user_id = ${viewerId}) AS responded
    FROM wanted_ads a LEFT JOIN users u ON u.id = a.author_user_id AND u.deleted_at IS NULL LEFT JOIN communities c ON c.id = a.community_id
    WHERE a.closed_at IS NULL AND a.expires_at > ${d.now} AND a.author_user_id IS NOT NULL
      AND (a.author_user_id = ${viewerId} OR (${city ? sql`a.city = ${city}` : sql`1`} ${kind ? sql`AND a.kind = ${kind}` : sql``}))
      AND ${notBlockedSql(viewerId, sql`a.author_user_id`)}
    ORDER BY a.author_user_id = ${viewerId} DESC, a.created_at DESC LIMIT 60`);
  return rows.map(r => {
    const mine = Number(r.authorId) === viewerId;
    return {
      id: Number(r.id), kind: r.kind, city: r.city as City, position: r.position, text: r.text, createdAt: Number(r.createdAt), expiresAt: Number(r.expiresAt),
      // У объявления команды посторонний видит команду; автора — свой и участник? Автор нужен, чтобы откликнуться было кому: показываем всегда.
      author: r.authorId !== null && r.name !== null ? { userId: Number(r.authorId), name: r.name, photoUrl: r.photo } : null,
      team: r.communityId !== null && r.title !== null ? { id: Number(r.communityId), title: r.title } : null,
      responses: mine ? Number(r.responses) : 0, mine, responded: !!Number(r.responded),
    };
  });
}

/**
 * Отклик: автору уходят имя, профиль и @username откликнувшегося (он на это соглашается в листе), строка «Активности»
 * и личное сообщение. С этого момента автор видит его профиль, даже закрытый для посторонних.
 */
export async function respondWanted(d: Deps, tg: TgClient, env: LinkEnv, userId: number, adId: number): Promise<'ok' | 'not_found' | 'own' | 'exists'> {
  const [ad] = await d.db.select().from(wantedAds).where(and(eq(wantedAds.id, adId), isNull(wantedAds.closedAt), gt(wantedAds.expiresAt, d.now)));
  if (!ad || ad.authorUserId === null) return 'not_found';
  if (ad.authorUserId === userId) return 'own';
  if (await blockedEitherWay(d.db, userId, ad.authorUserId)) return 'not_found';
  try { await d.db.insert(wantedResponses).values({ adId, userId, createdAt: d.now }); }
  catch (e) { if (isUniqueViolation(e)) return 'exists'; throw e; }
  const [me] = await d.db.select({ name: users.displayName, username: users.username }).from(users).where(eq(users.id, userId));
  await recordActivity(d, { userId: ad.authorUserId, kind: 'response', actorUserId: userId, targetKind: 'user', targetId: userId, preview: ad.text });
  const contact = me?.username ? ` Написать: @${escapeHtml(me.username)}` : '';
  await tell(d.db, tg, ad.authorUserId, `📣 <b>${escapeHtml(me?.name ?? 'Игрок')}</b> откликнулся(-ась) на объявление «${escapeHtml(ad.text.slice(0, 80))}».${contact}`,
    { text: 'Открыть профиль', url: miniAppLink(env, `p${userId}`) });
  return 'ok';
}

/**
 * Человек сам открылся смотрящему: откликнулся на его объявление или подал заявку на матч его группы.
 * Тогда смотрящий видит его профиль, как посторонний видит открытый.
 */
export async function reachedOut(db: Db, viewerId: number, userId: number): Promise<boolean> {
  const [row] = await db.all<{ x: number }>(sql`SELECT 1 AS x WHERE EXISTS (SELECT 1 FROM wanted_responses wr JOIN wanted_ads wa ON wa.id = wr.ad_id
      WHERE wr.user_id = ${userId} AND wa.author_user_id = ${viewerId})
    OR EXISTS (SELECT 1 FROM match_requests r JOIN events e ON e.id = r.event_id JOIN memberships m ON m.community_id = e.community_id
      WHERE r.user_id = ${userId} AND r.status IN ('pending', 'approved') AND m.user_id = ${viewerId} AND m.active = 1)`);
  return !!row;
}

/** Свои объявления закрываются при удалении данных; отклики и заявки стираются. */
export async function forgetFind(db: Db, userId: number, now: number): Promise<void> {
  await db.update(wantedAds).set({ closedAt: now, text: '', authorUserId: null }).where(eq(wantedAds.authorUserId, userId));
  await db.delete(wantedResponses).where(eq(wantedResponses.userId, userId));
  await db.delete(matchRequests).where(eq(matchRequests.userId, userId));
}
