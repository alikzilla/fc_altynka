import { matchStartsAt } from '@altynka/core';
import { and, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { communities, events, joinRequests, memberships, signups, users, type CommunityRow, type UserRow } from '../db/schema';
import type { Rendered } from '../render/eventMessage';
import { joinApproved, joinRequestNotice } from '../render/joinRequest';
import { TgRejected, type TgClient } from '../telegram/client';
import type { LinkEnv } from '../telegram/links';
import type { Deps } from './events';
import { communityByChat, ensureMembership } from './members';

const OPEN = ['opened', 'pending'] as const;

/** Личное сообщение тем, кто разрешил уведомления и написал боту; заблокировавший бота просто пропускается. */
async function tell(tg: TgClient, u: Pick<UserRow, 'tgId' | 'pmAvailable' | 'notificationsEnabled'>, m: Rendered): Promise<void> {
  if (!u.pmAvailable || !u.notificationsEnabled) return;
  try { await tg.sendMessage(u.tgId, m.html, { keyboard: m.keyboard }); }
  catch (e) { if (!(e instanceof TgRejected)) throw e; }
}

const started = (ev: typeof events.$inferSelect, now: number) => {
  const kickoff = matchStartsAt(ev);
  return ev.startedAt !== null || ev.status === 'billing' || ev.status === 'closed' || kickoff !== null && kickoff <= now;
};

export type OpenJoinResult = { kind: 'ok'; link: string } | { kind: 'no_rights' | 'not_started' | 'exists' | 'not_found' };

/** «Хочу в группу»: ссылка группы с одобрением; Telegram сам отправит заявку, когда гость её подтвердит. */
export async function openJoinRequest(d: Deps, tg: TgClient, eventId: number, userId: number): Promise<OpenJoinResult> {
  const [ev] = await d.db.select().from(events).where(eq(events.id, eventId));
  const [community] = ev ? await d.db.select().from(communities).where(eq(communities.id, ev.communityId)) : [];
  if (!ev || !community) return { kind: 'not_found' };
  if (!community.canInvite) return { kind: 'no_rights' };
  if (!started(ev, d.now)) return { kind: 'not_started' };
  const [last] = await d.db.select().from(joinRequests)
    .where(and(eq(joinRequests.communityId, community.id), eq(joinRequests.userId, userId))).orderBy(desc(joinRequests.id)).limit(1);
  // Отклонённая заявка ждёт следующего матча, на который гостя позовут; принятая и ждущая — уже есть.
  if (last && (last.status === 'pending' || last.status === 'approved' || last.status === 'declined' && last.eventId === eventId)) return { kind: 'exists' };
  const link = community.joinLink ?? await tg.createJoinLink(community.tgChatId, 'Гости ФК Алтынка');
  if (!community.joinLink) await d.db.update(communities).set({ joinLink: link }).where(eq(communities.id, community.id));
  if (last?.status !== 'opened') {
    await d.db.insert(joinRequests).values({ communityId: community.id, userId, eventId, status: 'opened', createdAt: d.now }).onConflictDoNothing();
  }
  return { kind: 'ok', link };
}

/** Заявка из Telegram (`chat_join_request`): только от гостей матчей этой группы; чужие остаются администраторам. */
export async function receiveJoinRequest(d: Deps, tg: TgClient, env: LinkEnv, chatId: number, tgUserId: number): Promise<boolean> {
  const community = await communityByChat(d.db, chatId);
  const [user] = community ? await d.db.select().from(users).where(eq(users.tgId, tgUserId)) : [];
  if (!community || !user) return false;
  const [open] = await d.db.select().from(joinRequests)
    .where(and(eq(joinRequests.communityId, community.id), eq(joinRequests.userId, user.id), inArray(joinRequests.status, [...OPEN])));
  if (open) {
    await d.db.update(joinRequests).set({ status: 'pending', requestedAt: d.now }).where(eq(joinRequests.id, open.id));
  } else {
    const [match] = await d.db.select({ eventId: signups.eventId }).from(signups).innerJoin(events, eq(events.id, signups.eventId))
      .where(and(eq(events.communityId, community.id), eq(signups.userId, user.id), isNotNull(signups.invitedBy)))
      .orderBy(desc(events.date)).limit(1);
    if (!match) return false;
    await d.db.insert(joinRequests).values({ communityId: community.id, userId: user.id, eventId: match.eventId, status: 'pending', createdAt: d.now, requestedAt: d.now });
  }
  const deciders = await d.db.select({ tgId: users.tgId, pmAvailable: users.pmAvailable, notificationsEnabled: users.notificationsEnabled })
    .from(memberships).innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.communityId, community.id), eq(memberships.active, true),
      or(eq(memberships.role, 'organizer'), eq(memberships.telegramAdmin, true))));
  for (const u of deciders) await tell(tg, u, joinRequestNotice(env, user.displayName, community.title));
  return true;
}

/** Человек появился в группе (`chat_member` или решение в мини-аппе): открытая заявка закрывается принятой. */
export async function closeJoinedRequest(db: Db, communityId: number, userId: number, decidedBy: number | null, now: number): Promise<void> {
  await db.update(joinRequests).set({ status: 'approved', decidedBy, decidedAt: now })
    .where(and(eq(joinRequests.communityId, communityId), eq(joinRequests.userId, userId), inArray(joinRequests.status, [...OPEN])));
}

/** Группа заявки — для проверки прав организатора; null — заявки нет. */
export async function joinRequestCommunity(db: Db, id: number): Promise<number | null> {
  return (await db.select({ c: joinRequests.communityId }).from(joinRequests).where(eq(joinRequests.id, id)))[0]?.c ?? null;
}

/** «Принять» / «Отклонить» у организатора. */
export async function decideJoinRequest(d: Deps, tg: TgClient, env: LinkEnv, id: number, actorId: number, approve: boolean): Promise<'ok' | 'not_found' | 'decided'> {
  const [r] = await d.db.select().from(joinRequests).where(eq(joinRequests.id, id));
  if (!r) return 'not_found';
  if (r.status !== 'pending') return 'decided';
  const [community] = await d.db.select().from(communities).where(eq(communities.id, r.communityId));
  const [user] = await d.db.select().from(users).where(eq(users.id, r.userId));
  if (!approve) {
    try { await tg.declineJoinRequest(community.tgChatId, user.tgId); }
    catch (e) { if (!(e instanceof TgRejected)) throw e; }
    await d.db.update(joinRequests).set({ status: 'declined', decidedBy: actorId, decidedAt: d.now }).where(eq(joinRequests.id, id));
    return 'ok';
  }
  let joined = true;
  try { await tg.approveJoinRequest(community.tgChatId, user.tgId); }
  // Заявку уже обработали в самом Telegram: решает, в группе ли человек сейчас.
  catch (e) { if (!(e instanceof TgRejected)) throw e; joined = await tg.memberStatus(community.tgChatId, user.tgId) !== 'left'; }
  if (!joined) {
    await d.db.update(joinRequests).set({ status: 'cancelled', decidedBy: actorId, decidedAt: d.now }).where(eq(joinRequests.id, id));
    return 'ok';
  }
  await ensureMembership(d.db, community.id, user.id, d.now);
  await closeJoinedRequest(d.db, community.id, user.id, actorId, d.now);
  await tell(tg, user, joinApproved(env, community.id, community.title));
  return 'ok';
}

/** Ждущие заявки в группы, где человек решает. */
export async function pendingJoinRequests(db: Db, managed: Pick<CommunityRow, 'id' | 'title'>[]) {
  if (!managed.length) return [];
  const titles = new Map(managed.map(c => [c.id, c.title]));
  const rows = await db.select({ id: joinRequests.id, communityId: joinRequests.communityId, userId: users.id, name: users.displayName, photoUrl: users.photoUrl })
    .from(joinRequests).innerJoin(users, eq(users.id, joinRequests.userId))
    .where(and(inArray(joinRequests.communityId, [...titles.keys()]), eq(joinRequests.status, 'pending')))
    .orderBy(sql`${joinRequests.requestedAt}`, joinRequests.id);
  return rows.map(r => ({ ...r, communityTitle: titles.get(r.communityId)! }));
}
