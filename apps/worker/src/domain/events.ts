import { guardRosterMutation } from './rosterGuard';
import { type EventMemberDto, demotedIds, kickoffPassed, limitFor, MAX_GUESTS_PER_PLAYER, promotedIds, splitQueue, canRestore, matchStartsAt, registrationOpen, todayAlmaty, type MatchLimit, type QueueSplit, type Role } from '@altynka/core';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { communities, events, memberships, signups, teamAssignments, type EventRow, type SignupRow } from '../db/schema';
import type { Notice, SyncPort } from '../sync/port';
import { clearEventFeed, feedSafely, publishUpcomingPost, refreshSquadPost, refreshUpcomingPosts } from './feed';

export interface Deps {
  db: Db;
  now: number;
  sync: SyncPort;
}

export type JoinResult =
  | { kind: 'main' | 'reserve'; position: number; restored: boolean }
  | { kind: 'already'; position: number; inMain: boolean }
  | { kind: 'closed' }
  | { kind: 'not_found' };

/** За сколько до матча выход из основы считается поздним и приходит организатору лично. */
export const LATE_LEAVE_MS = 24 * 3600_000;

export const isClosed = (ev: EventRow, now = Date.now()) => !registrationOpen(ev, now);
export const canManage = (role: Role) => role === 'organizer' || role === 'admin';

export async function getEvent(db: Db, eventId: number): Promise<EventRow | null> {
  return (await db.select().from(events).where(eq(events.id, eventId)))[0] ?? null;
}

async function activeSignups(db: Db, eventId: number): Promise<SignupRow[]> {
  return db.select().from(signups).where(and(eq(signups.eventId, eventId), isNull(signups.leftAt)));
}

export async function loadQueue(db: Db, eventId: number, baseLimit?: number): Promise<QueueSplit<SignupRow>> {
  const limit = baseLimit ?? (await getEvent(db, eventId))?.baseLimit ?? limitFor(null);
  return splitQueue(await activeSignups(db, eventId), limit);
}

export function placeOf(q: QueueSplit<SignupRow>, signupId: number): { inMain: boolean; position: number } {
  const m = q.main.findIndex(s => s.id === signupId);
  if (m >= 0) return { inMain: true, position: m + 1 };
  return { inMain: false, position: q.reserve.findIndex(s => s.id === signupId) + 1 };
}

export function movesNotices(before: QueueSplit<SignupRow>, after: QueueSplit<SignupRow>): Notice[] {
  const out: Notice[] = [];
  const up = promotedIds(before, after);
  const down = demotedIds(before, after);
  if (up.length) out.push({ kind: 'promoted', signupIds: up });
  if (down.length) out.push({ kind: 'demoted', signupIds: down });
  return out;
}

export async function syncEvent(d: Deps, eventId: number, notices: Notice[]): Promise<void> {
  await d.sync.request(eventId, notices.length ? { parts: ['event'], notices } : { parts: ['event'] });
  await feedSafely(() => refreshSquadPost(d, eventId));
}

/** Одна атомарная вставка: следующий номер очереди считается внутри того же запроса. */
async function insertSignup(
  db: Db,
  v: { eventId: number; userId: number | null; guestName: string | null; invitedBy: number | null; addedBy?: number; now: number },
): Promise<number> {
  const rows = await db.all<{ id: number }>(sql`
    INSERT INTO signups (event_id, user_id, guest_name, invited_by, added_by, seq, manual, created_at)
    SELECT ${v.eventId}, ${v.userId}, ${v.guestName}, ${v.invitedBy}, ${v.addedBy ?? null}, COALESCE(MAX(seq), 0) + 1, 0, ${v.now}
    FROM signups WHERE event_id = ${v.eventId}
    RETURNING id`);
  return rows[0].id;
}

/**
 * Гость встаёт в очередь, только если не исчерпан лимит пригласившего (`maxGuests`, без него — без ограничения:
 * считаются все его активные гости — по имени, ждущие и принявшие приглашение) и, для гостя по имени, у него нет
 * активного гостя с тем же именем. Проверки — в том же запросе, поэтому двойное нажатие не обойдёт их.
 */
export async function insertGuest(
  db: Db,
  v: { eventId: number; invitedBy: number; name: string; now: number; maxGuests?: number; invite?: { token: string; expiresAt: number } },
): Promise<number | null> {
  const limit = v.maxGuests === undefined ? sql`` : sql`AND (
      SELECT count(*) FROM signups
      WHERE event_id = ${v.eventId} AND invited_by = ${v.invitedBy} AND left_at IS NULL) < ${v.maxGuests}`;
  const unique = v.invite ? sql`` : sql`AND NOT EXISTS (
      SELECT 1 FROM signups
      WHERE event_id = ${v.eventId} AND user_id IS NULL AND invited_by = ${v.invitedBy}
        AND guest_name = ${v.name} AND left_at IS NULL)`;
  const rows = await db.all<{ id: number }>(sql`
    INSERT INTO signups (event_id, user_id, guest_name, invited_by, seq, manual, created_at, invite_token, invite_expires_at)
    SELECT ${v.eventId}, NULL, ${v.name}, ${v.invitedBy}, next, 0, ${v.now}, ${v.invite?.token ?? null}, ${v.invite?.expiresAt ?? null}
    FROM (SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM signups WHERE event_id = ${v.eventId})
    WHERE 1 ${unique} ${limit}
    RETURNING id`);
  return rows[0]?.id ?? null;
}

/** Активные гости, которых привёл человек. */
async function guestsOf(db: Db, eventId: number, invitedBy: number): Promise<string[]> {
  return (await db.select({ name: signups.guestName }).from(signups)
    .where(and(eq(signups.eventId, eventId), isNull(signups.userId), eq(signups.invitedBy, invitedBy), isNull(signups.leftAt))))
    .map(r => r.name ?? '');
}

/** drizzle оборачивает ошибку D1, поэтому смотрим всю цепочку cause. */
export function isUniqueViolation(e: unknown): boolean {
  for (let cur = e as { message?: string; cause?: unknown } | undefined; cur; cur = cur.cause as typeof cur) {
    if (/UNIQUE constraint failed/i.test(String(cur.message ?? ''))) return true;
  }
  return false;
}

export async function createEvent(
  d: Deps,
  v: { communityId: number; date: string; comment: string | null; createdBy: number },
): Promise<number> {
  const [community] = await d.db.select().from(communities).where(eq(communities.id, v.communityId));
  const [row] = await d.db
    .insert(events)
    .values({ communityId: v.communityId, protocolVersion: 1, ratingEnabled: true, telegramChatId: community?.tgChatId, date: v.date, comment: v.comment, createdBy: v.createdBy, createdAt: d.now })
    .returning({ id: events.id });
  await syncEvent(d, row.id, [{ kind: 'announced' }]);
  await feedSafely(() => publishUpcomingPost(d, row.id, 'signup_open'));
  return row.id;
}

async function joinEventUnsafe(d: Deps, eventId: number, userId: number): Promise<JoinResult> {
  const ev = await getEvent(d.db, eventId);
  if (!ev) return { kind: 'not_found' };
  if (!await eventMember(d.db, ev.communityId, userId)) return { kind: 'not_found' };
  if (isClosed(ev, d.now) || kickoffPassed(ev, d.now)) return { kind: 'closed' };
  const [existing] = await d.db
    .select()
    .from(signups)
    .where(and(eq(signups.eventId, eventId), eq(signups.userId, userId)));
  const before = await loadQueue(d.db, eventId);
  if (existing && existing.leftAt === null) {
    return { kind: 'already', ...placeOf(before, existing.id) };
  }
  let signupId: number;
  let restored = false;
  if (existing && canRestore(existing.leftAt, d.now)) {
    await d.db.update(signups).set({ leftAt: null }).where(eq(signups.id, existing.id));
    signupId = existing.id;
    restored = true;
  } else {
    if (existing) await d.db.delete(signups).where(eq(signups.id, existing.id));
    try {
      signupId = await insertSignup(d.db, { eventId, userId, guestName: null, invitedBy: null, now: d.now });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      const q = await loadQueue(d.db, eventId);
      const [row] = await d.db
        .select()
        .from(signups)
        .where(and(eq(signups.eventId, eventId), eq(signups.userId, userId)));
      return { kind: 'already', ...placeOf(q, row.id) };
    }
  }
  const after = await loadQueue(d.db, eventId);
  await syncEvent(d, eventId, movesNotices(before, after));
  const p = placeOf(after, signupId);
  return { kind: p.inMain ? 'main' : 'reserve', position: p.position, restored };
}

async function leaveEventUnsafe(
  d: Deps,
  eventId: number,
  userId: number,
  o: { afterKickoff?: boolean } = {},
): Promise<{ kind: 'left' | 'not_in' | 'closed' | 'not_found' }> {
  const ev = await getEvent(d.db, eventId);
  if (!ev) return { kind: 'not_found' };
  if (isClosed(ev, d.now) || !o.afterKickoff && kickoffPassed(ev, d.now)) return { kind: 'closed' };
  const [existing] = await d.db
    .select()
    .from(signups)
    .where(and(eq(signups.eventId, eventId), eq(signups.userId, userId), isNull(signups.leftAt)));
  if (!existing) return { kind: 'not_in' };
  const before = await loadQueue(d.db, eventId);
  await d.db.batch([
    d.db.update(signups).set({ leftAt: d.now }).where(eq(signups.id, existing.id)),
    d.db.delete(teamAssignments).where(eq(teamAssignments.signupId, existing.id)),
  ]);
  const after = await loadQueue(d.db, eventId);
  const startsAt = matchStartsAt(ev);
  // Выход из основы меньше чем за сутки до матча: организатору нужно знать, особенно если составы уже опубликованы.
  const late = ev.status === 'scheduled' && startsAt !== null && startsAt > d.now && startsAt - d.now <= LATE_LEAVE_MS
    && placeOf(before, existing.id).inMain;
  await syncEvent(d, eventId, [...movesNotices(before, after), ...(late ? [{ kind: 'late_leave' as const, userId, teamsPublished: ev.teamsPublishedAt !== null }] : [])]);
  return { kind: 'left' };
}

/** Гость по имени — без Telegram: место сразу его, долю в счёте платит пригласивший. */
async function addGuestUnsafe(
  d: Deps,
  eventId: number,
  invitedBy: number,
  name: string,
  o: { unlimited?: boolean; manager?: boolean } = {},
): Promise<
  { kind: 'main' | 'reserve'; position: number; signupId: number } | { kind: 'duplicate' } | { kind: 'guest_limit' } | { kind: 'closed' } | { kind: 'not_found' }
> {
  const ev = await getEvent(d.db, eventId);
  if (!ev) return { kind: 'not_found' };
  if (!await eventMember(d.db, ev.communityId, invitedBy)) return { kind: 'not_found' };
  if (isClosed(ev, d.now) || !o.manager && kickoffPassed(ev, d.now)) return { kind: 'closed' };
  const before = await loadQueue(d.db, eventId);
  const signupId = await insertGuest(d.db, { eventId, invitedBy, name, now: d.now, maxGuests: o.unlimited ? undefined : MAX_GUESTS_PER_PLAYER });
  if (signupId === null) return (await guestsOf(d.db, eventId, invitedBy)).includes(name) ? { kind: 'duplicate' } : { kind: 'guest_limit' };
  const after = await loadQueue(d.db, eventId);
  await syncEvent(d, eventId, movesNotices(before, after));
  const p = placeOf(after, signupId);
  return { kind: p.inMain ? 'main' : 'reserve', position: p.position, signupId };
}

export type AddMembersResult =
  | {
    kind: 'ok';
    added: { userId: number; signupId: number; kind: 'main' | 'reserve'; position: number }[];
    skipped: { userId: number; reason: 'already_signed_up' | 'not_found' | 'self' }[];
  }
  | { kind: 'closed' }
  | { kind: 'not_found' };

/**
 * Участник записывает других участников той же группы под их профилями, по порядку выбора.
 * Уже записанные, чужие и сам актор пропускаются; недавно вышедший возвращается на прежнее место.
 */
async function addMembersUnsafe(d: Deps, eventId: number, actorId: number, userIds: number[], o: { manager?: boolean } = {}): Promise<AddMembersResult> {
  const ev = await getEvent(d.db, eventId);
  if (!ev || !await eventMember(d.db, ev.communityId, actorId)) return { kind: 'not_found' };
  if (isClosed(ev, d.now) || !o.manager && kickoffPassed(ev, d.now)) return { kind: 'closed' };
  const before = await loadQueue(d.db, eventId);
  const ids: number[] = [];
  const skipped: Extract<AddMembersResult, { kind: 'ok' }>['skipped'] = [];
  for (const userId of userIds) {
    if (userId === actorId) { skipped.push({ userId, reason: 'self' }); continue; }
    if (!await eventMember(d.db, ev.communityId, userId)) { skipped.push({ userId, reason: 'not_found' }); continue; }
    const [existing] = await d.db.select().from(signups).where(and(eq(signups.eventId, eventId), eq(signups.userId, userId)));
    if (existing && existing.leftAt === null) { skipped.push({ userId, reason: 'already_signed_up' }); continue; }
    if (existing && canRestore(existing.leftAt, d.now)) {
      const restored = await d.db.update(signups).set({ leftAt: null, addedBy: actorId })
        .where(and(eq(signups.id, existing.id), sql`${signups.leftAt} IS NOT NULL`)).returning({ id: signups.id });
      if (restored.length) ids.push(existing.id);
      else skipped.push({ userId, reason: 'already_signed_up' });
      continue;
    }
    if (existing) await d.db.delete(signups).where(eq(signups.id, existing.id));
    try {
      ids.push(await insertSignup(d.db, { eventId, userId, guestName: null, invitedBy: null, addedBy: actorId, now: d.now }));
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      skipped.push({ userId, reason: 'already_signed_up' });
    }
  }
  if (!ids.length) return { kind: 'ok', added: [], skipped };
  const after = await loadQueue(d.db, eventId);
  await syncEvent(d, eventId, [...movesNotices(before, after), { kind: 'added', signupIds: ids, byUserId: actorId }]);
  const added = ids.map(signupId => {
    const row = [...after.main, ...after.reserve].find(s => s.id === signupId)!;
    const p = placeOf(after, signupId);
    return { userId: row.userId!, signupId, kind: p.inMain ? 'main' as const : 'reserve' as const, position: p.position };
  });
  return { kind: 'ok', added, skipped };
}

/** Активные участники группы матча без активной записи на него, по имени. */
export async function groupmatesToAdd(db: Db, eventId: number): Promise<EventMemberDto[]> {
  const rows = await db.all<EventMemberDto>(sql`
    SELECT u.id AS userId, u.display_name AS displayName, u.photo_url AS photoUrl
    FROM events e JOIN memberships m ON m.community_id = e.community_id AND m.active = 1
    JOIN users u ON u.id = m.user_id
    WHERE e.id = ${eventId} AND u.deleted_at IS NULL AND NOT EXISTS (
      SELECT 1 FROM signups s WHERE s.event_id = e.id AND s.user_id = u.id AND s.left_at IS NULL)`);
  return rows.sort((a, b) => a.displayName.localeCompare(b.displayName, 'ru') || a.userId - b.userId);
}

export async function eventMember(db: Db, communityId: number, userId: number): Promise<boolean> {
  return !!(await db.select({ id: memberships.userId }).from(memberships)
    .where(and(eq(memberships.communityId, communityId), eq(memberships.userId, userId), eq(memberships.active, true))).limit(1))[0];
}

async function removeSignupUnsafe(
  d: Deps,
  signupId: number,
  actor: { userId: number; role: Role },
): Promise<'ok' | 'forbidden' | 'not_found' | 'closed'> {
  const [s] = await d.db.select().from(signups).where(eq(signups.id, signupId));
  if (!s || s.leftAt !== null) return 'not_found';
  const ev = await getEvent(d.db, s.eventId);
  if (!ev) return 'not_found';
  if (isClosed(ev, d.now)) return 'closed';
  const byAdder = !canManage(actor.role) && s.userId !== null && s.addedBy === actor.userId;
  const allowed = canManage(actor.role) || byAdder || (s.userId === null && s.invitedBy === actor.userId);
  if (!allowed) return 'forbidden';
  // Записавший снимает запись как обычный выход: у записанного остаётся окно восстановления места.
  if (byAdder) return (await leaveEventUnsafe(d, s.eventId, s.userId!)).kind === 'left' ? 'ok' : 'not_found';
  const before = await loadQueue(d.db, s.eventId);
  await d.db.batch([
    d.db.delete(teamAssignments).where(eq(teamAssignments.signupId, s.id)),
    d.db.delete(signups).where(eq(signups.id, s.id)),
  ]);
  const after = await loadQueue(d.db, s.eventId);
  await syncEvent(d, s.eventId, movesNotices(before, after));
  return 'ok';
}

async function scheduleEventUnsafe(
  d: Deps,
  eventId: number,
  v: { startTime: string; durationHours: 1 | 2; place: string | null; limit?: MatchLimit },
): Promise<'ok' | 'not_found' | 'closed' | 'past_start'> {
  const ev = await getEvent(d.db, eventId);
  if (!ev) return 'not_found';
  if (isClosed(ev, d.now)) return 'closed';
  const limit = v.limit ?? limitFor(v.durationHours);
  if (ev.status === 'scheduled' && ev.startTime === v.startTime && ev.durationHours === v.durationHours && ev.place === v.place && ev.baseLimit === limit) return 'ok';
  const start = matchStartsAt({ date: ev.date, startTime: v.startTime });
  if (start === null || start <= d.now) return 'past_start';
  const before = await loadQueue(d.db, eventId);
  await d.db
    .update(events)
    .set({
      startTime: v.startTime,
      durationHours: v.durationHours,
      place: v.place,
      baseLimit: limit,
      status: 'scheduled',
    })
    .where(eq(events.id, eventId));
  const after = await loadQueue(d.db, eventId);
  await syncEvent(d, eventId, [{ kind: 'scheduled', ...(ev.status === 'scheduled' ? { previous: { date: ev.date, startTime: ev.startTime, durationHours: ev.durationHours, place: ev.place } } : {}) }, ...movesNotices(before, after)]);
  await feedSafely(() => publishUpcomingPost(d, eventId, 'scheduled'));
  return 'ok';
}

/** Перенос на другой день: время, поле и запись остаются, участники получают «Матч перенесён». */
async function moveEventUnsafe(d: Deps, eventId: number, date: string): Promise<'ok' | 'not_found' | 'closed' | 'past_date' | 'past_start'> {
  const ev = await getEvent(d.db, eventId);
  if (!ev) return 'not_found';
  if (isClosed(ev, d.now)) return 'closed';
  if (ev.date === date) return 'ok';
  if (date < todayAlmaty(new Date(d.now))) return 'past_date';
  if (ev.startTime) {
    const start = matchStartsAt({ date, startTime: ev.startTime });
    if (start === null || start <= d.now) return 'past_start';
  }
  const changed = await d.db.update(events).set({ date }).where(and(eq(events.id, eventId), eq(events.date, ev.date))).returning({ id: events.id });
  if (!changed.length) return 'closed';
  await syncEvent(d, eventId, [{ kind: 'scheduled', previous: { date: ev.date, startTime: ev.startTime, durationHours: ev.durationHours, place: ev.place } }]);
  await feedSafely(() => refreshUpcomingPosts(d, eventId));
  return 'ok';
}

async function cancelEventUnsafe(d: Deps, eventId: number): Promise<'ok' | 'not_found' | 'closed'> {
  const ev = await getEvent(d.db, eventId);
  if (!ev) return 'not_found';
  if (isClosed(ev, d.now)) return 'closed';
  const changed = await d.db.update(events).set({ status: 'cancelled' }).where(and(eq(events.id, eventId), or(eq(events.protocolVersion,0),isNull(events.startedAt)), sql`not exists (select 1 from match_reviews where event_id = ${eventId})`)).returning({ id: events.id });
  if (!changed.length) return 'closed';
  await syncEvent(d, eventId, [{ kind: 'cancelled' }]);
  await feedSafely(() => clearEventFeed(d, eventId));
  return 'ok';
}

export const joinEvent = (...args: Parameters<typeof joinEventUnsafe>): ReturnType<typeof joinEventUnsafe> => guardRosterMutation(() => joinEventUnsafe(...args), { kind: 'closed' } as Awaited<ReturnType<typeof joinEventUnsafe>>);
export const leaveEvent = (...args: Parameters<typeof leaveEventUnsafe>): ReturnType<typeof leaveEventUnsafe> => guardRosterMutation(() => leaveEventUnsafe(...args), { kind: 'closed' } as Awaited<ReturnType<typeof leaveEventUnsafe>>);
export const addGuest = (...args: Parameters<typeof addGuestUnsafe>): ReturnType<typeof addGuestUnsafe> => guardRosterMutation(() => addGuestUnsafe(...args), { kind: 'closed' } as Awaited<ReturnType<typeof addGuestUnsafe>>);
export const addMembers = (...args: Parameters<typeof addMembersUnsafe>): ReturnType<typeof addMembersUnsafe> => guardRosterMutation(() => addMembersUnsafe(...args), { kind: 'closed' } as Awaited<ReturnType<typeof addMembersUnsafe>>);
export const removeSignup = (...args: Parameters<typeof removeSignupUnsafe>): ReturnType<typeof removeSignupUnsafe> => guardRosterMutation(() => removeSignupUnsafe(...args), 'closed' as Awaited<ReturnType<typeof removeSignupUnsafe>>);
export const scheduleEvent = (...args: Parameters<typeof scheduleEventUnsafe>): ReturnType<typeof scheduleEventUnsafe> => guardRosterMutation(() => scheduleEventUnsafe(...args), 'closed' as Awaited<ReturnType<typeof scheduleEventUnsafe>>);
export const moveEvent = (...args: Parameters<typeof moveEventUnsafe>): ReturnType<typeof moveEventUnsafe> => guardRosterMutation(() => moveEventUnsafe(...args), 'closed' as Awaited<ReturnType<typeof moveEventUnsafe>>);
export const cancelEvent = (...args: Parameters<typeof cancelEventUnsafe>): ReturnType<typeof cancelEventUnsafe> => guardRosterMutation(() => cancelEventUnsafe(...args), 'closed' as Awaited<ReturnType<typeof cancelEventUnsafe>>);
