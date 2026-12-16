import { INVITE_TTL_MS, MAX_GUESTS_PER_PLAYER, type InvitePreviewDto } from '@altynka/core';
import { and, eq, gt, isNotNull, isNull, lte, min, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { communities, events, signups, users } from '../db/schema';
import type { Notice } from '../sync/port';
import {
  eventMember, getEvent, insertGuest, isClosed, isUniqueViolation, loadQueue, movesNotices, placeOf, syncEvent, type Deps,
} from './events';
import { guardRosterMutation } from './rosterGuard';

/** 16 случайных байт в base64url без `=`: 22 символа, помещаются в `startapp`. */
function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export type CreateInviteResult =
  | { kind: 'main' | 'reserve'; position: number; signupId: number; token: string; expiresAt: number }
  | { kind: 'closed' | 'not_found' | 'guest_limit' };

async function createInviteUnsafe(d: Deps, eventId: number, inviterId: number, name: string, o: { unlimited: boolean }): Promise<CreateInviteResult> {
  const ev = await getEvent(d.db, eventId);
  if (!ev || !await eventMember(d.db, ev.communityId, inviterId)) return { kind: 'not_found' };
  if (isClosed(ev, d.now)) return { kind: 'closed' };
  const token = newToken();
  const expiresAt = d.now + INVITE_TTL_MS;
  const before = await loadQueue(d.db, eventId, ev.baseLimit);
  const signupId = await insertGuest(d.db, {
    eventId, invitedBy: inviterId, name, now: d.now, maxGuests: o.unlimited ? undefined : MAX_GUESTS_PER_PLAYER, invite: { token, expiresAt },
  });
  if (signupId === null) return { kind: 'guest_limit' };
  const after = await loadQueue(d.db, eventId, ev.baseLimit);
  await syncEvent(d, eventId, movesNotices(before, after));
  const p = placeOf(after, signupId);
  return { kind: p.inMain ? 'main' : 'reserve', position: p.position, signupId, token, expiresAt };
}

/** Снимает просроченные приглашения матча как выход из очереди; уведомления о переходах отдаёт вызывающему. */
async function expireInvitesUnsafe(d: Deps, eventId: number): Promise<Notice[] | null> {
  const before = await loadQueue(d.db, eventId);
  const expired = await d.db.update(signups).set({ leftAt: sql`${signups.inviteExpiresAt}` })
    .where(and(eq(signups.eventId, eventId), isNotNull(signups.inviteToken), isNull(signups.leftAt), lte(signups.inviteExpiresAt, d.now)))
    .returning({ id: signups.id });
  if (!expired.length) return null;
  return movesNotices(before, await loadQueue(d.db, eventId));
}

export type ClaimResult =
  | { kind: 'ok'; eventId: number }
  | { kind: 'invite_expired' | 'invite_used' | 'own_invite' | 'already_signed_up'; eventId: number }
  | { kind: 'not_found' };

async function claimInviteUnsafe(d: Deps, token: string, userId: number): Promise<ClaimResult> {
  const [inv] = await d.db.select().from(signups).where(eq(signups.inviteToken, token));
  if (!inv) return { kind: 'not_found' };
  const eventId = inv.eventId;
  if (inv.invitedBy === userId) return { kind: 'own_invite', eventId };
  if (inv.userId !== null) return { kind: 'invite_used', eventId };
  const ev = await getEvent(d.db, eventId);
  if (inv.leftAt !== null || !ev || isClosed(ev, d.now)) return { kind: 'invite_expired', eventId };
  if (inv.inviteExpiresAt !== null && inv.inviteExpiresAt <= d.now) {
    const notices = await expireInvitesUnsafe(d, eventId);
    if (notices) await syncEvent(d, eventId, notices);
    return { kind: 'invite_expired', eventId };
  }
  const [mine] = await d.db.select().from(signups).where(and(eq(signups.eventId, eventId), eq(signups.userId, userId)));
  if (mine && mine.leftAt === null) return { kind: 'already_signed_up', eventId };
  // Как в joinEvent: старая строка вышедшего уступает место новой записи.
  if (mine) await d.db.delete(signups).where(eq(signups.id, mine.id));
  let claimed: { id: number }[];
  try {
    claimed = await d.db.update(signups).set({ userId, guestName: null, inviteToken: null, inviteExpiresAt: null })
      .where(and(eq(signups.inviteToken, token), isNull(signups.userId), isNull(signups.leftAt), gt(signups.inviteExpiresAt, d.now)))
      .returning({ id: signups.id });
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    return { kind: 'already_signed_up', eventId };
  }
  if (!claimed.length) return { kind: 'invite_used', eventId };
  await syncEvent(d, eventId, []);
  return { kind: 'ok', eventId };
}

export const createInvite = (...args: Parameters<typeof createInviteUnsafe>): Promise<CreateInviteResult> =>
  guardRosterMutation(() => createInviteUnsafe(...args), { kind: 'closed' } as CreateInviteResult);
export const claimInvite = (...args: Parameters<typeof claimInviteUnsafe>): Promise<ClaimResult> =>
  guardRosterMutation(() => claimInviteUnsafe(...args), { kind: 'not_found' } as ClaimResult);
export const expireInvites = (...args: Parameters<typeof expireInvitesUnsafe>): Promise<Notice[] | null> =>
  guardRosterMutation(() => expireInvitesUnsafe(...args), null);

/** Ждущие приглашения человека снимаются как выход (для «Удалить мои данные»): резерв продвигается. */
export async function withdrawInvites(d: Deps, inviterId: number): Promise<void> {
  const mine = and(eq(signups.invitedBy, inviterId), isNotNull(signups.inviteToken), isNull(signups.userId), isNull(signups.leftAt));
  const due = await d.db.selectDistinct({ eventId: signups.eventId }).from(signups).where(mine);
  for (const { eventId } of due) {
    await guardRosterMutation(async () => {
      const before = await loadQueue(d.db, eventId);
      await d.db.update(signups).set({ leftAt: d.now }).where(and(eq(signups.eventId, eventId), mine));
      await syncEvent(d, eventId, movesNotices(before, await loadQueue(d.db, eventId)));
    }, undefined);
  }
}

/** Срок ближайшего ждущего приглашения матча — дедлайн будильника EventSync. */
export async function nextInviteExpiry(db: Db, eventId: number): Promise<number | null> {
  const [r] = await db.select({ at: min(signups.inviteExpiresAt) }).from(signups)
    .where(and(eq(signups.eventId, eventId), isNotNull(signups.inviteToken), isNull(signups.leftAt)));
  return r?.at ?? null;
}

/** Cron: снимает просроченные приглашения, которые будильник почему-то не снял. */
export async function expireDueInvites(d: Deps): Promise<number> {
  const due = await d.db.selectDistinct({ eventId: signups.eventId }).from(signups)
    .where(and(isNotNull(signups.inviteToken), isNull(signups.leftAt), lte(signups.inviteExpiresAt, d.now)));
  let count = 0;
  for (const { eventId } of due) {
    const notices = await expireInvites(d, eventId);
    if (!notices) continue;
    count++;
    await syncEvent(d, eventId, notices);
  }
  return count;
}

/** Что видит открывший ссылку; null — ссылки нет или её уже приняли. */
export async function invitePreview(db: Db, token: string, now: number): Promise<InvitePreviewDto | null> {
  const [r] = await db.select({
    eventId: events.id, date: events.date, startTime: events.startTime, place: events.place, status: events.status,
    communityId: communities.id, communityTitle: communities.title, inviterName: users.displayName, expiresAt: signups.inviteExpiresAt, leftAt: signups.leftAt,
  }).from(signups)
    .innerJoin(events, eq(events.id, signups.eventId))
    .innerJoin(communities, eq(communities.id, events.communityId))
    .innerJoin(users, eq(users.id, signups.invitedBy))
    .where(and(eq(signups.inviteToken, token), isNull(signups.userId)));
  if (!r || r.expiresAt === null) return null;
  const open = r.leftAt === null && r.expiresAt > now && (r.status === 'collecting' || r.status === 'scheduled');
  return {
    eventId: r.eventId, date: r.date, startTime: r.startTime, place: r.place, communityId: r.communityId, communityTitle: r.communityTitle,
    inviterName: r.inviterName, expiresAt: r.expiresAt, state: open ? 'open' : 'expired',
  };
}
