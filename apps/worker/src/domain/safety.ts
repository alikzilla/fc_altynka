import {
  escapeHtml, REPORT_REASON_LABEL, REPORTS_PER_DAY, type BlocksDto, type ReportInput, type ReportTarget,
} from '@altynka/core';
import { and, eq, gt, isNull, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { blocks, comments, communities, feedHidden, feedPosts, follows, reports, userPosts, users, type ReportRow } from '../db/schema';
import type { TgClient } from '../telegram/client';
import type { Deps } from './events';

const DAY_MS = 24 * 60 * 60_000;

/** Блокировка снимает подписки между двумя людьми в обе стороны. */
export async function block(d: Deps, blockerId: number, blockedId: number): Promise<'ok' | 'not_found'> {
  if (blockerId === blockedId) return 'not_found';
  const [target] = await d.db.select({ id: users.id }).from(users).where(and(eq(users.id, blockedId), sql`${users.deletedAt} IS NULL`));
  if (!target) return 'not_found';
  await d.db.batch([
    d.db.insert(blocks).values({ blockerId, blockedId, createdAt: d.now }).onConflictDoNothing(),
    d.db.delete(follows).where(and(eq(follows.targetKind, 'user'), or(
      and(eq(follows.followerId, blockerId), eq(follows.targetId, blockedId)),
      and(eq(follows.followerId, blockedId), eq(follows.targetId, blockerId)),
    ))),
  ]);
  return 'ok';
}

export async function unblock(db: Db, blockerId: number, blockedId: number): Promise<void> {
  await db.delete(blocks).where(and(eq(blocks.blockerId, blockerId), eq(blocks.blockedId, blockedId)));
}

export async function listBlocks(db: Db, blockerId: number): Promise<BlocksDto> {
  const rows = await db.select({ userId: users.id, name: users.displayName, photoUrl: users.photoUrl }).from(blocks)
    .innerJoin(users, eq(users.id, blocks.blockedId)).where(eq(blocks.blockerId, blockerId)).orderBy(users.displayName);
  return { blocked: rows };
}

interface Target { kind: ReportTarget; id: number; slot: string; label: string; userId: number | null }

/** Что именно обжалуют; пост адресуется матчем и слотом, потому что сам пост переписывается. */
async function resolveTarget(db: Db, kind: ReportTarget, id: number): Promise<Target | null> {
  if (kind === 'user') {
    const [u] = await db.select({ id: users.id, name: users.displayName }).from(users).where(and(eq(users.id, id), sql`${users.deletedAt} IS NULL`));
    return u ? { kind, id: u.id, slot: '', label: `игрока «${u.name}» (id ${u.id})`, userId: u.id } : null;
  }
  if (kind === 'community') {
    const [c] = await db.select({ id: communities.id, title: communities.title }).from(communities).where(eq(communities.id, id));
    return c ? { kind, id: c.id, slot: '', label: `команду «${c.title}» (id ${c.id})`, userId: null } : null;
  }
  if (kind === 'user_post') {
    const [p] = await db.select({ id: userPosts.id, text: userPosts.text, authorUserId: userPosts.authorUserId, communityId: userPosts.communityId })
      .from(userPosts).where(and(eq(userPosts.id, id), isNull(userPosts.deletedAt)));
    return p ? { kind, id: p.id, slot: '', label: `пост${p.communityId !== null ? ` команды id ${p.communityId}` : ''} (id ${p.id}): «${p.text.slice(0, 200)}»`,
      userId: p.authorUserId } : null;
  }
  if (kind === 'comment') {
    const [c] = await db.select({ id: comments.id, text: comments.text, authorUserId: comments.authorUserId })
      .from(comments).where(and(eq(comments.id, id), isNull(comments.deletedAt)));
    return c ? { kind, id: c.id, slot: '', label: `комментарий (id ${c.id}): «${c.text.slice(0, 200)}»`, userId: c.authorUserId } : null;
  }
  const [p] = await db.select({ eventId: feedPosts.eventId, slot: feedPosts.slot, text: feedPosts.text, title: communities.title })
    .from(feedPosts).innerJoin(communities, eq(communities.id, feedPosts.communityId)).where(eq(feedPosts.id, id));
  return p ? { kind, id: p.eventId, slot: p.slot, label: `пост команды «${p.title}»: «${p.text.slice(0, 200)}»`, userId: null } : null;
}

export type ReportResult = 'ok' | 'not_found' | 'too_many';

/**
 * Жалоба: не больше `REPORTS_PER_DAY` в сутки, повтор на тот же объект не создаёт новую. Новая жалоба уходит
 * администратору приложения в личку бота с кнопками «Скрыть» и «Отклонить» (bot/private.ts).
 */
export async function submitReport(d: Deps, tg: TgClient, adminTgId: number, reporterId: number, input: ReportInput): Promise<ReportResult> {
  const target = await resolveTarget(d.db, input.target, input.id);
  if (!target || target.userId === reporterId) return 'not_found';
  if (input.block && target.userId !== null) await block(d, reporterId, target.userId);
  const same = and(eq(reports.reporterId, reporterId), eq(reports.targetKind, target.kind), eq(reports.targetId, target.id),
    eq(reports.targetSlot, target.slot), eq(reports.status, 'open'));
  if ((await d.db.select({ id: reports.id }).from(reports).where(same)).length) return 'ok';
  const [today] = await d.db.select({ n: sql<number>`count(*)` }).from(reports)
    .where(and(eq(reports.reporterId, reporterId), gt(reports.createdAt, d.now - DAY_MS)));
  if (Number(today?.n ?? 0) >= REPORTS_PER_DAY) return 'too_many';
  const comment = input.comment?.trim() || null;
  const [saved] = await d.db.insert(reports).values({
    reporterId, targetKind: target.kind, targetId: target.id, targetSlot: target.slot, reason: input.reason, comment, createdAt: d.now,
  }).onConflictDoNothing().returning();
  if (!saved) return 'ok';
  const [total] = await d.db.select({ n: sql<number>`count(*)` }).from(reports)
    .where(and(eq(reports.targetKind, target.kind), eq(reports.targetId, target.id), eq(reports.targetSlot, target.slot)));
  const html = [
    `🚩 <b>Жалоба №${saved.id}</b>`,
    `На ${escapeHtml(target.label)}`,
    `Причина: ${REPORT_REASON_LABEL[input.reason]}`,
    ...(comment ? [`<blockquote>${escapeHtml(comment)}</blockquote>`] : []),
    `Жалоб на это всего: ${Number(total?.n ?? 1)}`,
  ].join('\n');
  if (adminTgId) {
    try {
      await tg.sendMessage(adminTgId, html, { keyboard: { inline_keyboard: [[
        { text: 'Скрыть', callback_data: `rep:${saved.id}:h` }, { text: 'Отклонить', callback_data: `rep:${saved.id}:d` },
      ]] } });
    } catch (e) {
      // Жалоба сохранена; администратор увидит её в следующих сообщениях о том же объекте.
      console.error(JSON.stringify({ event: 'report_not_sent', reportId: saved.id, error: String(e) }));
    }
  }
  return 'ok';
}

/**
 * Решение администратора приложения. «Скрыть» закрывает профиль или команду для посторонних (в группах ничего не
 * меняется) или убирает пост для всех. Решение закрывает все открытые жалобы на тот же объект.
 */
export async function resolveReport(d: Deps, reportId: number, action: 'hide' | 'dismiss', adminUserId: number): Promise<ReportRow | null> {
  const [r] = await d.db.select().from(reports).where(eq(reports.id, reportId));
  if (!r) return null;
  if (action === 'hide') {
    if (r.targetKind === 'user') await d.db.update(users).set({ moderationHidden: true }).where(eq(users.id, r.targetId));
    else if (r.targetKind === 'community') await d.db.update(communities).set({ moderationHidden: true }).where(eq(communities.id, r.targetId));
    else if (r.targetKind === 'user_post') await d.db.update(userPosts).set({ moderationHidden: true }).where(eq(userPosts.id, r.targetId));
    // Текст скрытого модерацией комментария остаётся в базе, чтобы «Вернуть» могло его восстановить.
    else if (r.targetKind === 'comment') await d.db.update(comments).set({ deletedAt: d.now }).where(eq(comments.id, r.targetId));
    else await d.db.insert(feedHidden).values({ eventId: r.targetId, slot: r.targetSlot, hiddenBy: adminUserId, createdAt: d.now }).onConflictDoNothing();
  }
  await d.db.update(reports).set({ status: action === 'hide' ? 'hidden' : 'dismissed', resolvedAt: d.now })
    .where(and(eq(reports.targetKind, r.targetKind), eq(reports.targetId, r.targetId), eq(reports.targetSlot, r.targetSlot), eq(reports.status, 'open')));
  return r;
}

/** «Вернуть» после «Скрыть»: снимает скрытие модерацией с объекта жалобы (только администратор приложения, через бота). */
export async function restoreReport(d: Deps, reportId: number): Promise<ReportRow | null> {
  const [r] = await d.db.select().from(reports).where(eq(reports.id, reportId));
  if (!r) return null;
  if (r.targetKind === 'user') await d.db.update(users).set({ moderationHidden: false }).where(eq(users.id, r.targetId));
  else if (r.targetKind === 'community') await d.db.update(communities).set({ moderationHidden: false }).where(eq(communities.id, r.targetId));
  else if (r.targetKind === 'user_post') await d.db.update(userPosts).set({ moderationHidden: false }).where(eq(userPosts.id, r.targetId));
  else if (r.targetKind === 'comment') await d.db.update(comments).set({ deletedAt: null }).where(and(eq(comments.id, r.targetId), sql`${comments.text} <> ''`));
  else await d.db.delete(feedHidden).where(and(eq(feedHidden.eventId, r.targetId), eq(feedHidden.slot, r.targetSlot)));
  await d.db.update(reports).set({ status: 'dismissed', resolvedAt: d.now })
    .where(and(eq(reports.targetKind, r.targetKind), eq(reports.targetId, r.targetId), eq(reports.targetSlot, r.targetSlot), eq(reports.status, 'hidden')));
  return r;
}
