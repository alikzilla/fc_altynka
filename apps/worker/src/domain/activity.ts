import type { ActivityDto, ActivityItemDto, ActivityKind } from '@altynka/core';
import { and, eq, isNull, lt, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { activity } from '../db/schema';
import type { Deps } from './events';

/**
 * «Активность»: кто прокомментировал, ответил, отреагировал и подписался. Реакции на один пост сворачиваются
 * в одну строку («Аян и ещё 3»). Строки старше 90 дней стирает крон.
 */
const KEEP_MS = 90 * 86_400_000;
const PREVIEW_MAX = 120;
const LIST_MAX = 50;

export interface ActivityInput {
  userId: number;
  kind: ActivityKind;
  actorUserId: number;
  /** `user_post` — id поста; `feed` — id комментария к посту о матче (строки ленты переписываются); `user` — профиль. */
  targetKind: 'user_post' | 'feed' | 'user' | 'event' | 'team_match';
  targetId: number;
  preview?: string;
}

const clip = (text: string) => { const chars = [...text.replace(/\s+/g, ' ').trim()]; return chars.length > PREVIEW_MAX ? `${chars.slice(0, PREVIEW_MAX - 1).join('')}…` : chars.join(''); };

/** Новая строка; о своих действиях человеку не пишем, повторная реакция или подписка только освежает строку. */
export async function recordActivity(d: Deps, a: ActivityInput): Promise<void> {
  if (a.userId === a.actorUserId) return;
  if (a.kind === 'reaction' || a.kind === 'follow') {
    await d.db.delete(activity).where(and(eq(activity.userId, a.userId), eq(activity.kind, a.kind), eq(activity.actorUserId, a.actorUserId),
      eq(activity.targetKind, a.targetKind), eq(activity.targetId, a.targetId)));
  }
  await d.db.insert(activity).values({ userId: a.userId, kind: a.kind, actorUserId: a.actorUserId, targetKind: a.targetKind,
    targetId: a.targetId, preview: clip(a.preview ?? ''), createdAt: d.now });
}

export async function forgetFollowActivity(db: Db, userId: number, actorUserId: number): Promise<void> {
  await db.delete(activity).where(and(eq(activity.userId, userId), eq(activity.kind, 'follow'), eq(activity.actorUserId, actorUserId)));
}

type Row = { id: number; kind: ActivityKind; actorId: number | null; name: string | null; photo: string | null; targetKind: 'user_post' | 'feed' | 'user' | 'event' | 'team_match';
  targetId: number; preview: string; createdAt: number; readAt: number | null; feedId: number | null };

/** Последние события человека; заблокированные им и заблокировавшие его не видны. */
export async function listActivity(db: Db, userId: number): Promise<ActivityDto> {
  const rows = await db.all<Row>(sql`SELECT a.id, a.kind, a.actor_user_id AS actorId, u.display_name AS name, u.photo_url AS photo,
      a.target_kind AS targetKind, a.target_id AS targetId, a.preview, a.created_at AS createdAt, a.read_at AS readAt,
      (SELECT fp.id FROM comments c JOIN feed_posts fp ON fp.event_id = c.target_id AND fp.slot = c.target_slot
        WHERE a.target_kind = 'feed' AND c.id = a.target_id) AS feedId
    FROM activity a LEFT JOIN users u ON u.id = a.actor_user_id AND u.deleted_at IS NULL
    WHERE a.user_id = ${userId} AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${userId} AND b.blocked_id = a.actor_user_id)
      OR (b.blocker_id = a.actor_user_id AND b.blocked_id = ${userId}))
    ORDER BY a.created_at DESC, a.id DESC LIMIT 200`);
  const items: ActivityItemDto[] = [];
  const reactionRow = new Map<number, ActivityItemDto>();
  for (const r of rows) {
    if (r.targetKind === 'feed' && r.feedId === null) continue;
    if (r.kind === 'reaction') {
      const group = reactionRow.get(Number(r.targetId));
      if (group) { group.others++; if (r.readAt === null) group.unread = true; continue; }
    }
    if (items.length >= LIST_MAX) continue;
    const item: ActivityItemDto = {
      id: Number(r.id), kind: r.kind, others: 0, preview: r.preview, createdAt: Number(r.createdAt), unread: r.readAt === null,
      actor: r.actorId !== null && r.name !== null ? { userId: Number(r.actorId), name: r.name, photoUrl: r.photo ?? null } : null,
      target: r.targetKind === 'feed' ? { kind: 'feed', id: Number(r.feedId) } : { kind: r.targetKind, id: Number(r.targetId) },
    };
    if (r.kind === 'reaction') reactionRow.set(Number(r.targetId), item);
    items.push(item);
  }
  return { items, unread: items.filter(i => i.unread).length };
}

/** Счётчик для значка в доке: непрочитанные строки, реакции на один пост — одна строка. */
export async function unreadActivity(db: Db, userId: number): Promise<number> {
  const [row] = await db.all<{ n: number }>(sql`SELECT count(DISTINCT CASE WHEN a.kind = 'reaction' THEN 'r' || a.target_id ELSE 'a' || a.id END) AS n
    FROM activity a WHERE a.user_id = ${userId} AND a.read_at IS NULL AND a.created_at > ${0}
      AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${userId} AND b.blocked_id = a.actor_user_id)
        OR (b.blocker_id = a.actor_user_id AND b.blocked_id = ${userId}))`);
  return Math.min(Number(row?.n ?? 0), LIST_MAX);
}

export async function markActivityRead(d: Deps, userId: number): Promise<void> {
  await d.db.update(activity).set({ readAt: d.now }).where(and(eq(activity.userId, userId), isNull(activity.readAt)));
}

/** Крон: старше 90 дней. */
export async function cleanupActivity(db: Db, now: number): Promise<void> {
  await db.delete(activity).where(lt(activity.createdAt, now - KEEP_MS));
}
