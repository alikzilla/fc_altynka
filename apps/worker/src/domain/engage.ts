import {
  POPULAR_DAYS, popularScore, todayAlmaty, weekStreak, type PollDto, type StoriesDto, type StoryAuthorDto, type StoryViewersDto,
} from '@altynka/core';
import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { pollVotes, postSaves, storyViews, userPosts, type UserPostRow } from '../db/schema';
import type { Env } from '../env';
import type { Deps } from './events';
import { mediaOf } from './media';
import { groupSql, postRows, renderUserPosts, visiblePost, visiblePostSql, type Viewer } from './posts';

/**
 * Приёмы крупных соцсетей в нашем виде (openspec/changes/social-mechanics): истории на сутки, опросы,
 * «Сохранённое», «Популярное», закреплённый пост команды и серия недель на поле.
 * История — это пост со сроком (`user_posts.expires_at`): видимость, фото, реакции, жалобы и удаление у них общие.
 */
const HOUR_MS = 3_600_000;

// ——— Истории ———

/**
 * Живые истории своего круга, по авторам: свои первыми, потом непросмотренные, потом просмотренные.
 * Круг, как в Instagram, — соигроки по группам и те, на кого подписан; открытые истории посторонних в ряд не попадают.
 */
export async function stories(d: Deps, env: Pick<Env, 'WEBHOOK_SECRET'>, v: Viewer): Promise<StoriesDto> {
  const followed = sql`EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${v.id} AND ((f.target_kind = 'user' AND f.target_id = p.author_user_id AND p.community_id IS NULL)
    OR (f.target_kind = 'community' AND f.target_id = p.community_id)))`;
  const rows = await postRows(d.db, sql`p.expires_at > ${d.now} AND ${visiblePostSql(v)} AND (${groupSql(v.id)} OR ${followed})`, 300, sql`p.created_at ASC, p.id ASC`);
  if (!rows.length) return { authors: [] };
  const ids = rows.map(r => r.id);
  const list = sql.join(ids.map(id => sql`${id}`), sql`, `);
  const [media, viewed, counts, people, teams, reactions] = await Promise.all([
    mediaOf(d.db, env, ids, d.now),
    d.db.all<{ id: number }>(sql`SELECT post_id AS id FROM story_views WHERE user_id = ${v.id} AND post_id IN (${list})`),
    d.db.all<{ id: number; n: number }>(sql`SELECT post_id AS id, count(*) AS n FROM story_views WHERE post_id IN (${list}) GROUP BY post_id`),
    d.db.all<{ id: number; name: string; photo: string | null }>(sql`SELECT id, display_name AS name, photo_url AS photo FROM users
      WHERE id IN (SELECT author_user_id FROM user_posts WHERE id IN (${list}))`),
    d.db.all<{ id: number; title: string }>(sql`SELECT id, title FROM communities WHERE id IN (SELECT community_id FROM user_posts WHERE id IN (${list}))`),
    d.db.all<{ id: number; reaction: 'fire' | 'good' | 'bad' }>(sql`SELECT post_id AS id, reaction FROM user_post_reactions WHERE user_id = ${v.id} AND post_id IN (${list})`),
  ]);
  const seen = new Set(viewed.map(r => Number(r.id)));
  const views = new Map(counts.map(r => [Number(r.id), Number(r.n)]));
  const person = new Map(people.map(p => [Number(p.id), p]));
  const team = new Map(teams.map(t => [Number(t.id), t]));
  const mine = new Map(reactions.map(r => [Number(r.id), r.reaction]));
  const groups = new Map<string, StoryAuthorDto>();
  for (const r of rows) {
    const key = r.communityId !== null ? `c${r.communityId}` : `u${r.authorUserId}`;
    const own = r.authorUserId === v.id || (r.communityId !== null && v.manages.has(r.communityId));
    let g = groups.get(key);
    if (!g) {
      const t = r.communityId !== null ? team.get(r.communityId) : undefined;
      const p = r.authorUserId !== null ? person.get(r.authorUserId) : undefined;
      if (!t && !p) continue;
      g = { key, name: t ? t.title : p!.name, photoUrl: t ? null : p!.photo ?? null, team: t ? { id: Number(t.id) } : null,
        userId: t ? null : Number(p!.id), mine: false, seen: true, stories: [] };
      groups.set(key, g);
    }
    g.mine ||= r.authorUserId === v.id;
    const viewedIt = own || seen.has(r.id);
    g.seen &&= viewedIt;
    g.stories.push({ id: r.id, text: r.text, media: media.get(r.id)?.[0] ?? null, createdAt: r.createdAt, expiresAt: r.expiresAt!, viewed: viewedIt,
      views: own ? views.get(r.id) ?? 0 : null, canDelete: own, myReaction: mine.get(r.id) ?? null });
  }
  const last = (g: StoryAuthorDto) => g.stories[g.stories.length - 1].createdAt;
  const authors = [...groups.values()].sort((a, b) => Number(b.mine) - Number(a.mine) || Number(a.seen) - Number(b.seen) || last(b) - last(a));
  return { authors };
}

async function liveStory(d: Deps, v: Viewer, id: number): Promise<UserPostRow | null> {
  const post = await visiblePost(d.db, v, id);
  return post && post.expiresAt !== null && post.expiresAt > d.now ? post : null;
}

/** Просмотр чужой истории; свои не считаем. */
export async function markStoryViewed(d: Deps, v: Viewer, id: number): Promise<boolean> {
  const post = await liveStory(d, v, id);
  if (!post) return false;
  if (post.authorUserId !== v.id) await d.db.insert(storyViews).values({ postId: id, userId: v.id, viewedAt: d.now }).onConflictDoNothing();
  return true;
}

/** Кто посмотрел: только автору и организаторам команды истории. */
export async function storyViewers(d: Deps, v: Viewer, id: number): Promise<StoryViewersDto | null> {
  const post = await visiblePost(d.db, v, id);
  if (!post || post.expiresAt === null) return null;
  if (post.authorUserId !== v.id && !(post.communityId !== null && v.manages.has(post.communityId))) return null;
  const rows = await d.db.all<{ id: number; name: string; photo: string | null; at: number }>(sql`SELECT u.id, u.display_name AS name, u.photo_url AS photo,
    s.viewed_at AS at FROM story_views s JOIN users u ON u.id = s.user_id WHERE s.post_id = ${id} AND u.deleted_at IS NULL ORDER BY s.viewed_at DESC LIMIT 200`);
  return { viewers: rows.map(r => ({ userId: Number(r.id), name: r.name, photoUrl: r.photo ?? null, viewedAt: Number(r.at) })) };
}

/** Крон: истекшие истории удаляются вместе с фото и просмотрами, как удалённые посты. */
export async function expiredStories(db: Db, now: number): Promise<number[]> {
  const rows = await db.select({ id: userPosts.id }).from(userPosts)
    .where(and(sql`${userPosts.expiresAt} IS NOT NULL`, sql`${userPosts.expiresAt} <= ${now}`, sql`${userPosts.deletedAt} IS NULL`)).limit(200);
  return rows.map(r => r.id);
}

// ——— Опросы ———

/** Голос в опросе; `null` отзывает голос. Возвращает опрос, как его теперь видит смотрящий. */
export async function votePoll(d: Deps, env: Pick<Env, 'WEBHOOK_SECRET'>, v: Viewer, postId: number, option: number | null): Promise<PollDto | 'not_found' | 'invalid'> {
  const post = await visiblePost(d.db, v, postId);
  if (!post) return 'not_found';
  const [poll] = await d.db.all<{ options: string }>(sql`SELECT options_json AS options FROM post_polls WHERE post_id = ${postId}`);
  if (!poll) return 'not_found';
  if (option !== null && (!Number.isInteger(option) || option < 0 || option >= (JSON.parse(poll.options) as string[]).length)) return 'invalid';
  if (option === null) await d.db.delete(pollVotes).where(and(eq(pollVotes.postId, postId), eq(pollVotes.userId, v.id)));
  else await d.db.insert(pollVotes).values({ postId, userId: v.id, option, createdAt: d.now })
    .onConflictDoUpdate({ target: [pollVotes.postId, pollVotes.userId], set: { option, createdAt: d.now } });
  return (await renderUserPosts(d, env, [post], v))[0].poll!;
}

// ——— «Сохранённое» ———

export async function setSaved(d: Deps, v: Viewer, postId: number, saved: boolean): Promise<boolean> {
  const post = await visiblePost(d.db, v, postId);
  if (!post || post.expiresAt !== null) return false;
  if (saved) await d.db.insert(postSaves).values({ userId: v.id, postId, createdAt: d.now }).onConflictDoNothing();
  else await d.db.delete(postSaves).where(and(eq(postSaves.userId, v.id), eq(postSaves.postId, postId)));
  return true;
}

/** Мои закладки, свежие первыми; пост, который больше не виден, из списка пропадает. */
export const savedRows = (db: Db, v: Viewer) => postRows(db, sql`p.id IN (SELECT post_id FROM post_saves WHERE user_id = ${v.id}) AND p.expires_at IS NULL AND ${visiblePostSql(v)}`, 100,
  sql`(SELECT created_at FROM post_saves s WHERE s.post_id = p.id AND s.user_id = ${v.id}) DESC`);

// ——— «Популярное» ———

/** Видимые посты за неделю, по весу из реакций, комментариев и свежести. */
export async function popularRows(db: Db, v: Viewer, now: number): Promise<UserPostRow[]> {
  const candidates = await postRows(db, sql`p.expires_at IS NULL AND p.created_at > ${now - POPULAR_DAYS * 24 * HOUR_MS} AND ${visiblePostSql(v)}`, 200);
  if (!candidates.length) return [];
  const list = sql.join(candidates.map(r => sql`${r.id}`), sql`, `);
  const [reactions, comments] = await Promise.all([
    db.all<{ id: number; n: number }>(sql`SELECT post_id AS id, count(*) AS n FROM user_post_reactions WHERE post_id IN (${list}) GROUP BY post_id`),
    db.all<{ id: number; n: number }>(sql`SELECT target_id AS id, count(*) AS n FROM comments WHERE target_kind = 'user_post' AND deleted_at IS NULL
      AND target_id IN (${list}) GROUP BY target_id`),
  ]);
  const r = new Map(reactions.map(x => [Number(x.id), Number(x.n)]));
  const c = new Map(comments.map(x => [Number(x.id), Number(x.n)]));
  const score = (p: UserPostRow) => popularScore(r.get(p.id) ?? 0, c.get(p.id) ?? 0, (now - p.createdAt) / HOUR_MS);
  return candidates.sort((a, b) => score(b) - score(a) || b.createdAt - a.createdAt).slice(0, 30);
}

// ——— Закреплённый пост ———

/** Организатор закрепляет пост своей команды; закреплённым может быть один пост команды. */
export async function setPinned(d: Deps, v: Viewer, postId: number, pinned: boolean): Promise<'ok' | 'not_found' | 'forbidden'> {
  const post = await visiblePost(d.db, v, postId);
  if (!post || post.expiresAt !== null) return 'not_found';
  if (post.communityId === null || !v.manages.has(post.communityId)) return 'forbidden';
  if (pinned) await d.db.update(userPosts).set({ pinnedAt: null }).where(eq(userPosts.communityId, post.communityId));
  await d.db.update(userPosts).set({ pinnedAt: pinned ? d.now : null }).where(eq(userPosts.id, postId));
  return 'ok';
}

// ——— Серия недель ———

/** Сколько недель подряд человек играл: по завершённым матчам, где он в составе. */
export async function playerStreak(db: Db, userId: number, now: number): Promise<number> {
  const rows = await db.all<{ date: string }>(sql`SELECT DISTINCT e.date FROM match_participants mp JOIN events e ON e.id = mp.event_id
    WHERE mp.user_id = ${userId} AND e.status != 'cancelled' ORDER BY e.date DESC LIMIT 400`);
  return weekStreak(rows.map(r => r.date), todayAlmaty(new Date(now)));
}
