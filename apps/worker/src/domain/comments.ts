import { COMMENT_TEXT_MAX, COMMENTS_PAGE, COMMENTS_PER_DAY, escapeHtml, type CommentDto, type CommentsDto } from '@altynka/core';
import { and, eq, gt, isNull, lte, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { commentNotices, comments, users, type UserPostRow } from '../db/schema';
import { TgRejected, type TgClient } from '../telegram/client';
import { miniAppLink, type LinkEnv } from '../telegram/links';
import { recordActivity } from './activity';
import type { Deps } from './events';
import { matchPost, type MatchPostRef } from './feed';
import { visiblePost, type Viewer } from './posts';
import { blockedEitherWay } from './visibility';

/**
 * Комментарии к своим постам и к постам о матчах. Обсуждение плоское: «Ответить» подставляет имя, и человек
 * с этим именем получает «ответ». Удалённый комментарий остаётся строкой «Комментарий удалён», чтобы ответы
 * не теряли смысл.
 */
const DAY_MS = 86_400_000;
/** Не чаще одного личного сообщения о комментариях к одному посту за это время. */
export const NOTICE_WINDOW_MS = 30 * 60_000;

/** Что комментируют и кто там главный. */
export type Target =
  | { kind: 'user_post'; id: number; slot: ''; post: UserPostRow; ownerId: number | null; moderators: boolean; title: string }
  | { kind: 'feed'; id: number; slot: string; feedId: number; ref: MatchPostRef; ownerId: number | null; moderators: boolean; title: string };

/** Цель, если смотрящий видит пост. `postId` — id своего поста или строки ленты. */
export async function resolveTarget(d: Deps, v: Viewer, source: 'user' | 'match', postId: number, communityIds: number[]): Promise<Target | null> {
  if (source === 'user') {
    const post = await visiblePost(d.db, v, postId);
    if (!post) return null;
    return { kind: 'user_post', id: post.id, slot: '', post, ownerId: post.authorUserId,
      moderators: post.communityId !== null && v.manages.has(post.communityId), title: post.text };
  }
  const found = await matchPost(d, postId, v.id, communityIds, v.social);
  if (!found) return null;
  return { kind: 'feed', id: found.ref.eventId, slot: found.ref.slot, feedId: postId, ref: found.ref, ownerId: found.ref.authorUserId,
    moderators: v.manages.has(found.ref.communityId), title: found.dto.text };
}

const targetWhere = (t: Pick<Target, 'kind' | 'id' | 'slot'>) =>
  and(eq(comments.targetKind, t.kind), eq(comments.targetId, t.id), eq(comments.targetSlot, t.slot));

/** Можно ли писать: нет блокировки с автором поста. */
export async function canComment(db: Db, v: Viewer, t: Target): Promise<boolean> {
  return t.ownerId === null || t.ownerId === v.id || !(await blockedEitherWay(db, v.id, t.ownerId));
}

/** Страница комментариев от старых к новым; `before` — id, раньше которого взять ещё страницу. */
export async function listComments(db: Db, v: Viewer, t: Target, before?: number): Promise<CommentsDto> {
  const rows = await db.all<{ id: number; authorId: number | null; name: string | null; photo: string | null; text: string; createdAt: number; deletedAt: number | null }>(sql`
    SELECT c.id, c.author_user_id AS authorId, u.display_name AS name, u.photo_url AS photo, c.text, c.created_at AS createdAt, c.deleted_at AS deletedAt
    FROM comments c LEFT JOIN users u ON u.id = c.author_user_id AND u.deleted_at IS NULL
    WHERE c.target_kind = ${t.kind} AND c.target_id = ${t.id} AND c.target_slot = ${t.slot}
      ${before ? sql`AND c.id < ${before}` : sql``}
      AND (c.author_user_id IS NULL OR c.author_user_id = ${v.id} OR NOT EXISTS (SELECT 1 FROM blocks b
        WHERE (b.blocker_id = ${v.id} AND b.blocked_id = c.author_user_id) OR (b.blocker_id = c.author_user_id AND b.blocked_id = ${v.id})))
    ORDER BY c.id DESC LIMIT ${COMMENTS_PAGE + 1}`);
  const more = rows.length > COMMENTS_PAGE;
  const page = rows.slice(0, COMMENTS_PAGE).reverse();
  return { more, comments: page.map((r): CommentDto => {
    const deleted = r.deletedAt !== null;
    const own = r.authorId !== null && Number(r.authorId) === v.id;
    return {
      id: Number(r.id), createdAt: Number(r.createdAt), deleted, text: deleted ? '' : r.text,
      author: deleted || r.authorId === null || r.name === null ? null : { userId: Number(r.authorId), name: r.name, photoUrl: r.photo ?? null },
      canDelete: !deleted && (own || t.ownerId === v.id || t.moderators),
    };
  }) };
}

export type CommentResult = { comment: CommentDto } | 'empty' | 'too_long' | 'blocked' | 'too_many';

/** Новый комментарий; автору поста — «комментарий», названному по имени участнику обсуждения — «ответ». */
export async function addComment(d: Deps, tg: TgClient, env: LinkEnv, v: Viewer, t: Target, raw: string): Promise<CommentResult> {
  const text = raw.trim();
  if (!text) return 'empty';
  if ([...text].length > COMMENT_TEXT_MAX) return 'too_long';
  if (!(await canComment(d.db, v, t))) return 'blocked';
  const [today] = await d.db.select({ n: sql<number>`count(*)` }).from(comments)
    .where(and(eq(comments.authorUserId, v.id), gt(comments.createdAt, d.now - DAY_MS)));
  if (Number(today?.n ?? 0) >= COMMENTS_PER_DAY) return 'too_many';
  const [row] = await d.db.insert(comments).values({ targetKind: t.kind, targetId: t.id, targetSlot: t.slot, authorUserId: v.id, text, createdAt: d.now })
    .returning();
  const [me] = await d.db.select({ name: users.displayName, photo: users.photoUrl }).from(users).where(eq(users.id, v.id));
  // Для поста о матче «Активность» ссылается на комментарий: по нему находится текущая строка ленты.
  const activityTarget = t.kind === 'user_post' ? { targetKind: 'user_post' as const, targetId: t.id } : { targetKind: 'feed' as const, targetId: row.id };
  const told = new Set<number>([v.id]);
  if (t.ownerId !== null && t.ownerId !== v.id) {
    told.add(t.ownerId);
    await recordActivity(d, { userId: t.ownerId, kind: 'comment', actorUserId: v.id, ...activityTarget, preview: text });
    await noticeComment(d, tg, env, t.ownerId, t, me?.name ?? 'Игрок', text, false);
  }
  for (const id of await mentioned(d.db, t, text)) {
    if (told.has(id) || await blockedEitherWay(d.db, v.id, id)) continue;
    told.add(id);
    await recordActivity(d, { userId: id, kind: 'reply', actorUserId: v.id, ...activityTarget, preview: text });
    await noticeComment(d, tg, env, id, t, me?.name ?? 'Игрок', text, true);
  }
  return { comment: { id: row.id, text, createdAt: row.createdAt, deleted: false, canDelete: true,
    author: { userId: v.id, name: me?.name ?? 'Игрок', photoUrl: me?.photo ?? null } } };
}

/** Участники обсуждения, чьё имя стоит в начале комментария или упомянуто через «@Имя». */
async function mentioned(db: Db, t: Target, text: string): Promise<number[]> {
  const people = await db.all<{ id: number; name: string }>(sql`SELECT DISTINCT u.id, u.display_name AS name FROM comments c
    JOIN users u ON u.id = c.author_user_id AND u.deleted_at IS NULL
    WHERE c.target_kind = ${t.kind} AND c.target_id = ${t.id} AND c.target_slot = ${t.slot} AND c.deleted_at IS NULL`);
  const lower = text.toLocaleLowerCase('ru');
  return people.filter(p => {
    const name = p.name.toLocaleLowerCase('ru');
    return name.length > 1 && (lower.startsWith(`${name},`) || lower.startsWith(`${name} `) || lower.includes(`@${name}`));
  }).map(p => Number(p.id));
}

/** Мягкое удаление: автор комментария, автор поста или организатор команды. */
export async function deleteComment(d: Deps, v: Viewer, t: Target, commentId: number): Promise<'ok' | 'not_found' | 'forbidden'> {
  const [row] = await d.db.select().from(comments).where(and(eq(comments.id, commentId), targetWhere(t), isNull(comments.deletedAt)));
  if (!row) return 'not_found';
  if (row.authorUserId !== v.id && t.ownerId !== v.id && !t.moderators) return 'forbidden';
  await removeComments(d.db, [commentId], d.now);
  return 'ok';
}

export async function removeComments(db: Db, ids: number[], now: number): Promise<void> {
  if (!ids.length) return;
  const list = sql.join(ids.map(id => sql`${id}`), sql`, `);
  await db.run(sql`UPDATE comments SET deleted_at = ${now}, text = '' WHERE id IN (${list})`);
  // Строки «Активности» о посте о матче ссылаются на сам комментарий.
  await db.run(sql`DELETE FROM activity WHERE target_kind = 'feed' AND target_id IN (${list})`);
}

const noticeKey = (t: Target) => ({ targetKind: t.kind, targetId: t.kind === 'user_post' ? t.id : t.feedId });
const linkParam = (kind: 'user_post' | 'feed', id: number) => kind === 'user_post' ? `s${id}` : `n${id}`;

async function send(tg: TgClient, env: LinkEnv, tgId: number, html: string, kind: 'user_post' | 'feed', id: number): Promise<void> {
  try {
    await tg.sendMessage(tgId, html, { keyboard: { inline_keyboard: [[{ text: 'Открыть обсуждение', url: miniAppLink(env, linkParam(kind, id)) }]] } });
  } catch (e) { if (!(e instanceof TgRejected)) throw e; }
}

/**
 * Личное сообщение о комментарии: сразу, если о этом посте человеку не писали полчаса, иначе комментарий
 * копится и крон отправит «ещё N комментариев». Только тем, кто разрешил уведомления и написал боту.
 */
async function noticeComment(d: Deps, tg: TgClient, env: LinkEnv, userId: number, t: Target, actor: string, text: string, reply: boolean): Promise<void> {
  const [u] = await d.db.select({ tgId: users.tgId, pm: users.pmAvailable, on: users.notificationsEnabled, deleted: users.deletedAt }).from(users).where(eq(users.id, userId));
  if (!u || !u.pm || !u.on || u.deleted !== null) return;
  const key = noticeKey(t);
  const where = and(eq(commentNotices.userId, userId), eq(commentNotices.targetKind, key.targetKind), eq(commentNotices.targetId, key.targetId));
  const [row] = await d.db.select().from(commentNotices).where(where);
  if (row && d.now - row.lastSentAt < NOTICE_WINDOW_MS) {
    await d.db.update(commentNotices).set({ pending: row.pending + 1 }).where(where);
    return;
  }
  await d.db.insert(commentNotices).values({ userId, ...key, lastSentAt: d.now, pending: 0 })
    .onConflictDoUpdate({ target: [commentNotices.userId, commentNotices.targetKind, commentNotices.targetId], set: { lastSentAt: d.now, pending: 0 } });
  const quote = [...text].length > 200 ? `${[...text].slice(0, 199).join('')}…` : text;
  const head = reply ? `<b>${escapeHtml(actor)}</b> ответил(а) тебе в обсуждении` : `<b>${escapeHtml(actor)}</b> прокомментировал(а) твой пост`;
  await send(tg, env, u.tgId, `${head}:\n\n«${escapeHtml(quote)}»`, key.targetKind, key.targetId);
}

const plural = (n: number) => n % 10 === 1 && n % 100 !== 11 ? 'комментарий' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'комментария' : 'комментариев';

/** Крон: накопленные комментарии одним сообщением, когда окно прошло. */
export async function flushCommentNotices(d: Deps, tg: TgClient, env: LinkEnv): Promise<number> {
  const due = await d.db.select({ n: commentNotices, tgId: users.tgId, pm: users.pmAvailable, on: users.notificationsEnabled }).from(commentNotices)
    .innerJoin(users, eq(users.id, commentNotices.userId))
    .where(and(gt(commentNotices.pending, 0), lte(commentNotices.lastSentAt, d.now - NOTICE_WINDOW_MS))).limit(50);
  for (const { n, tgId, pm, on } of due) {
    await d.db.update(commentNotices).set({ pending: 0, lastSentAt: d.now })
      .where(and(eq(commentNotices.userId, n.userId), eq(commentNotices.targetKind, n.targetKind), eq(commentNotices.targetId, n.targetId)));
    // Пост о матче мог переписаться: ссылку ведём на его текущую строку, исчезнувший пост не упоминаем.
    if (!pm || !on) continue;
    await send(tg, env, tgId, `В обсуждении твоего поста ещё ${n.pending} ${plural(n.pending)}.`, n.targetKind, n.targetId);
  }
  return due.length;
}


