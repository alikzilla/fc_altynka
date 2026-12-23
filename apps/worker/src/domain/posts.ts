import {
  FEED_REACTIONS, POLL_OPTION_MAX, POLL_OPTIONS_MAX, POLL_OPTIONS_MIN, POST_MEDIA_MAX, POST_TEXT_MAX, POSTS_PER_DAY, STORY_TTL_HOURS,
  type FeedReaction, type FeedReactionsDto, type NewPostInput, type PollDto, type UserPostDto,
} from '@altynka/core';
import { and, eq, gt, isNull, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client';
import { activity, postPolls, userPostReactions, userPosts, type UserPostRow } from '../db/schema';
import type { Env } from '../env';
import { recordActivity } from './activity';
import type { Deps } from './events';
import { attachMedia, deletePostMedia, mediaOf } from './media';
import type { MyMembership } from './members';
import { notBlockedSql, openProfileSql, openTeamSql, profileOpen } from './visibility';

/** Свои посты игроков и команд (openspec/changes/user-posts). */
export const postsEnabled = (env: Pick<Env, 'USER_POSTS_ENABLED'>): boolean => env.USER_POSTS_ENABLED === '1';

const DAY_MS = 86_400_000;
const PAGE = 30;

/** Смотрящий и то, чем он управляет: группы, где он организатор или администратор. */
export interface Viewer { id: number; manages: ReadonlySet<number>; social: boolean }
export const viewerOf = (userId: number, groups: readonly MyMembership[], social: boolean): Viewer =>
  ({ id: userId, manages: new Set(groups.filter(g => g.role !== 'player').map(g => g.community.id)), social });

const memberSql = (viewerId: number, communityExpr: SQL) => sql`EXISTS (SELECT 1 FROM memberships vm JOIN communities vc ON vc.id = vm.community_id
  WHERE vm.community_id = ${communityExpr} AND vm.user_id = ${viewerId} AND vm.active = 1 AND vc.active = 1)`;
const sharesGroupSql = (viewerId: number, userExpr: SQL) => sql`EXISTS (SELECT 1 FROM memberships mine
  JOIN memberships theirs ON theirs.community_id = mine.community_id AND theirs.user_id = ${userExpr} AND theirs.active = 1
  JOIN communities sc ON sc.id = mine.community_id AND sc.active = 1
  WHERE mine.user_id = ${viewerId} AND mine.active = 1)`;

/** Пост виден внутри групп: автору, соигрокам автора (пост игрока) или участникам команды (пост команды). */
export const groupSql = (viewerId: number) => sql`(p.author_user_id = ${viewerId}
  OR (p.community_id IS NULL AND ${sharesGroupSql(viewerId, sql`p.author_user_id`)})
  OR (p.community_id IS NOT NULL AND ${memberSql(viewerId, sql`p.community_id`)}))`;
/** Пост «Все» виден посторонним, пока открыт профиль автора или команда и нет блокировки. */
const publicSql = (viewerId: number) => sql`(p.audience = 'public' AND (
  (p.community_id IS NULL AND EXISTS (SELECT 1 FROM users pa WHERE pa.id = p.author_user_id AND ${openProfileSql('pa')}) AND ${notBlockedSql(viewerId, sql`p.author_user_id`)})
  OR (p.community_id IS NOT NULL AND EXISTS (SELECT 1 FROM communities pc WHERE pc.id = p.community_id AND ${openTeamSql('pc')})
    AND (p.author_user_id IS NULL OR ${notBlockedSql(viewerId, sql`p.author_user_id`)}))))`;
const liveSql = (viewerId: number) => sql`p.deleted_at IS NULL AND (p.moderation_hidden = 0 OR p.author_user_id = ${viewerId})`;
/** Всё, что смотрящий может видеть. */
export const visiblePostSql = (v: Viewer) => sql`${liveSql(v.id)} AND (${groupSql(v.id)}${v.social ? sql` OR ${publicSql(v.id)}` : sql``})`;

export async function postRows(db: Db, where: SQL, limit = PAGE, order: SQL = sql`p.created_at DESC, p.id DESC`): Promise<UserPostRow[]> {
  const rows = await db.all<Record<string, unknown>>(sql`SELECT p.* FROM user_posts p WHERE ${where} ORDER BY ${order} LIMIT ${limit}`);
  return rows.map(r => ({
    id: Number(r.id), authorUserId: r.author_user_id === null ? null : Number(r.author_user_id), communityId: r.community_id === null ? null : Number(r.community_id),
    audience: r.audience as UserPostRow['audience'], text: String(r.text), createdAt: Number(r.created_at),
    editedAt: r.edited_at === null ? null : Number(r.edited_at), deletedAt: r.deleted_at === null ? null : Number(r.deleted_at),
    moderationHidden: !!Number(r.moderation_hidden),
    expiresAt: r.expires_at === null || r.expires_at === undefined ? null : Number(r.expires_at),
    pinnedAt: r.pinned_at === null || r.pinned_at === undefined ? null : Number(r.pinned_at),
  }));
}

/** Один пост, если смотрящий его видит. */
export async function visiblePost(db: Db, v: Viewer, postId: number): Promise<UserPostRow | null> {
  return (await postRows(db, sql`p.id = ${postId} AND ${visiblePostSql(v)}`, 1))[0] ?? null;
}

const none = (): FeedReactionsDto => ({ reactions: { fire: 0, good: 0, bad: 0 }, myReaction: null });

/** Посты в том виде, в каком их показывает мини-апп. Автор поста команды виден только её участникам. */
export async function renderUserPosts(d: Deps, env: Pick<Env, 'WEBHOOK_SECRET'>, rows: readonly UserPostRow[], v: Viewer): Promise<UserPostDto[]> {
  if (!rows.length) return [];
  const ids = rows.map(r => r.id);
  const list = sql.join(ids.map(id => sql`${id}`), sql`, `);
  const [people, teams, reactionRows, commentRows, memberOf, media, polls, votes, saves] = await Promise.all([
    d.db.all<{ id: number; name: string; photo: string | null }>(sql`SELECT id, display_name AS name, photo_url AS photo FROM users
      WHERE id IN (SELECT author_user_id FROM user_posts WHERE id IN (${list}))`),
    d.db.all<{ id: number; title: string }>(sql`SELECT id, title FROM communities WHERE id IN (SELECT community_id FROM user_posts WHERE id IN (${list}))`),
    d.db.all<{ postId: number; reaction: FeedReaction; n: number; mine: number }>(sql`SELECT post_id AS postId, reaction, count(*) AS n,
      sum(user_id = ${v.id}) AS mine FROM user_post_reactions WHERE post_id IN (${list}) GROUP BY post_id, reaction`),
    d.db.all<{ id: number; n: number }>(sql`SELECT target_id AS id, count(*) AS n FROM comments
      WHERE target_kind = 'user_post' AND target_id IN (${list}) AND deleted_at IS NULL GROUP BY target_id`),
    d.db.all<{ id: number }>(sql`SELECT community_id AS id FROM memberships WHERE user_id = ${v.id} AND active = 1`),
    mediaOf(d.db, env, ids, d.now),
    d.db.all<{ postId: number; options: string }>(sql`SELECT post_id AS postId, options_json AS options FROM post_polls WHERE post_id IN (${list})`),
    d.db.all<{ postId: number; option: number; n: number; mine: number }>(sql`SELECT post_id AS postId, option, count(*) AS n, sum(user_id = ${v.id}) AS mine
      FROM poll_votes WHERE post_id IN (${list}) GROUP BY post_id, option`),
    d.db.all<{ postId: number }>(sql`SELECT post_id AS postId FROM post_saves WHERE user_id = ${v.id} AND post_id IN (${list})`),
  ]);
  const pollOf = new Map<number, PollDto>();
  for (const p of polls) {
    const options = (JSON.parse(p.options) as string[]).map(text => ({ text, votes: 0 }));
    pollOf.set(Number(p.postId), { options, total: 0, myVote: null, showResults: false });
  }
  for (const vote of votes) {
    const poll = pollOf.get(Number(vote.postId));
    const option = poll?.options[Number(vote.option)];
    if (!poll || !option) continue;
    option.votes += Number(vote.n); poll.total += Number(vote.n);
    if (Number(vote.mine) > 0) poll.myVote = Number(vote.option);
  }
  const saved = new Set(saves.map(s => Number(s.postId)));
  const person = new Map(people.map(p => [Number(p.id), p]));
  const team = new Map(teams.map(t => [Number(t.id), t]));
  const reactions = new Map<number, FeedReactionsDto>();
  for (const r of reactionRows) {
    if (!FEED_REACTIONS.includes(r.reaction)) continue;
    const entry = reactions.get(Number(r.postId)) ?? none();
    entry.reactions[r.reaction] = Number(r.n);
    if (Number(r.mine) > 0) entry.myReaction = r.reaction;
    reactions.set(Number(r.postId), entry);
  }
  const commentCount = new Map(commentRows.map(c => [Number(c.id), Number(c.n)]));
  const member = new Set(memberOf.map(m => Number(m.id)));
  return rows.map(r => {
    const author = r.authorUserId === null ? undefined : person.get(r.authorUserId);
    const t = r.communityId === null ? undefined : team.get(r.communityId);
    const showAuthor = !!author && (r.communityId === null || member.has(r.communityId));
    const mine = r.authorUserId === v.id;
    const poll = pollOf.get(r.id);
    if (poll) {
      poll.showResults = poll.myVote !== null || mine;
      // До своего голоса чужие голоса не видны: так опрос не подталкивает к большинству.
      if (!poll.showResults) { poll.options = poll.options.map(o => ({ ...o, votes: 0 })); }
    }
    return {
      id: r.id, text: r.text, audience: r.audience, createdAt: r.createdAt, editedAt: r.editedAt,
      author: showAuthor ? { userId: Number(author!.id), name: author!.name, photoUrl: author!.photo ?? null } : null,
      team: t ? { id: Number(t.id), title: t.title } : null,
      media: media.get(r.id) ?? [], comments: commentCount.get(r.id) ?? 0,
      canEdit: mine, canDelete: mine || (r.communityId !== null && v.manages.has(r.communityId)), hidden: r.moderationHidden,
      poll: poll ?? null, saved: saved.has(r.id), pinned: r.pinnedAt !== null, canPin: r.communityId !== null && v.manages.has(r.communityId) && r.expiresAt === null,
      ...(reactions.get(r.id) ?? none()),
    };
  });
}

export type PostResult = { id: number } | 'empty' | 'too_long' | 'forbidden' | 'audience' | 'too_many' | 'bad_poll';

/** Варианты опроса: 2–6 непустых, разных, до 60 символов; иначе null. */
export function pollOptions(raw: readonly string[]): string[] | null {
  const options = raw.map(o => o.trim().replace(/\s+/g, ' '));
  if (options.length < POLL_OPTIONS_MIN || options.length > POLL_OPTIONS_MAX) return null;
  if (options.some(o => !o || [...o].length > POLL_OPTION_MAX)) return null;
  if (new Set(options.map(o => o.toLocaleLowerCase('ru'))).size !== options.length) return null;
  return options;
}

/**
 * Новый пост от себя или от команды. «Все» — только при открытом профиле (пост игрока) или у открытой команды
 * и только при включённой соцсети. Не больше `POSTS_PER_DAY` в сутки.
 */
export async function createPost(d: Deps, v: Viewer, input: NewPostInput): Promise<PostResult> {
  const text = input.text.trim();
  const mediaIds = [...new Set(input.mediaIds)].slice(0, POST_MEDIA_MAX);
  if (!text && !mediaIds.length) return 'empty';
  if ([...text].length > POST_TEXT_MAX) return 'too_long';
  const communityId = input.communityId ?? null;
  if (communityId !== null && !v.manages.has(communityId)) return 'forbidden';
  if (input.audience === 'public') {
    if (!v.social) return 'audience';
    const open = communityId === null ? await profileOpen(d.db, v.id)
      : !!(await d.db.all(sql`SELECT 1 FROM communities c WHERE c.id = ${communityId} AND ${openTeamSql('c')}`)).length;
    if (!open) return 'audience';
  }
  const [today] = await d.db.select({ n: sql<number>`count(*)` }).from(userPosts)
    .where(and(eq(userPosts.authorUserId, v.id), gt(userPosts.createdAt, d.now - DAY_MS)));
  if (Number(today?.n ?? 0) >= POSTS_PER_DAY) return 'too_many';
  const poll = input.poll ? pollOptions(input.poll) : null;
  if (input.poll && (!poll || input.story || !text)) return 'bad_poll';
  const [post] = await d.db.insert(userPosts).values({ authorUserId: v.id, communityId, audience: input.audience, text, createdAt: d.now,
    expiresAt: input.story ? d.now + STORY_TTL_HOURS * 3_600_000 : null }).returning({ id: userPosts.id });
  if (poll) await d.db.insert(postPolls).values({ postId: post.id, optionsJson: JSON.stringify(poll) });
  const attached = await attachMedia(d.db, v.id, post.id, mediaIds);
  // Пустой пост, к которому не прикрепилось ни одно фото (чужие или уже занятые), не нужен.
  if (!text && !attached) {
    await d.db.delete(userPosts).where(eq(userPosts.id, post.id));
    return 'empty';
  }
  return { id: post.id };
}

/** Правка текста: только автор; пост с фото может остаться без текста. */
export async function editPost(d: Deps, v: Viewer, postId: number, text: string): Promise<'ok' | 'not_found' | 'too_long' | 'empty'> {
  const post = await visiblePost(d.db, v, postId);
  if (!post || post.authorUserId !== v.id) return 'not_found';
  const next = text.trim();
  if ([...next].length > POST_TEXT_MAX) return 'too_long';
  if (!next && !(await d.db.all(sql`SELECT 1 FROM media WHERE post_id = ${postId} LIMIT 1`)).length) return 'empty';
  if (next !== post.text) await d.db.update(userPosts).set({ text: next, editedAt: d.now }).where(eq(userPosts.id, postId));
  return 'ok';
}

/** Удаление: автор или организатор команды поста. Фото стираются сразу, активность о посте пропадает. */
export async function deletePost(d: Deps, v: Viewer, postId: number): Promise<'ok' | 'not_found' | 'forbidden'> {
  const post = await visiblePost(d.db, v, postId);
  if (!post) return 'not_found';
  if (post.authorUserId !== v.id && !(post.communityId !== null && v.manages.has(post.communityId))) return 'forbidden';
  await removePosts(d.db, [postId], d.now);
  return 'ok';
}

/** Мягкое удаление постов вместе с фото, реакциями и активностью. */
export async function removePosts(db: Db, ids: number[], now: number): Promise<void> {
  if (!ids.length) return;
  const list = sql.join(ids.map(id => sql`${id}`), sql`, `);
  await deletePostMedia(db, ids);
  await db.run(sql`UPDATE user_posts SET deleted_at = ${now}, text = '' WHERE id IN (${list})`);
  await db.run(sql`DELETE FROM user_post_reactions WHERE post_id IN (${list})`);
  await db.run(sql`DELETE FROM poll_votes WHERE post_id IN (${list})`);
  await db.run(sql`DELETE FROM post_saves WHERE post_id IN (${list})`);
  await db.run(sql`DELETE FROM story_views WHERE post_id IN (${list})`);
  await db.run(sql`UPDATE user_posts SET pinned_at = NULL WHERE id IN (${list})`);
  await db.run(sql`DELETE FROM activity WHERE target_kind = 'user_post' AND target_id IN (${list})`);
  await db.run(sql`DELETE FROM comment_notices WHERE target_kind = 'user_post' AND target_id IN (${list})`);
}

/** Одна реакция от человека; повторная снимает. Автору — строка в «Активности». */
export async function setPostReaction(d: Deps, v: Viewer, postId: number, reaction: FeedReaction | null): Promise<FeedReactionsDto | null> {
  const post = await visiblePost(d.db, v, postId);
  if (!post) return null;
  if (reaction === null) await d.db.delete(userPostReactions).where(and(eq(userPostReactions.postId, postId), eq(userPostReactions.userId, v.id)));
  else {
    await d.db.insert(userPostReactions).values({ postId, userId: v.id, reaction, createdAt: d.now })
      .onConflictDoUpdate({ target: [userPostReactions.postId, userPostReactions.userId], set: { reaction, createdAt: d.now } });
    if (post.authorUserId !== null) await recordActivity(d, { userId: post.authorUserId, kind: 'reaction', actorUserId: v.id, targetKind: 'user_post', targetId: postId, preview: post.text });
  }
  if (reaction === null) await d.db.delete(activity).where(and(eq(activity.kind, 'reaction'), eq(activity.actorUserId, v.id), eq(activity.targetKind, 'user_post'), eq(activity.targetId, postId)));
  const rows = await d.db.select({ reaction: userPostReactions.reaction, n: sql<number>`count(*)`, mine: sql<number>`sum(${userPostReactions.userId} = ${v.id})` })
    .from(userPostReactions).where(eq(userPostReactions.postId, postId)).groupBy(userPostReactions.reaction);
  const out = none();
  for (const r of rows) { out.reactions[r.reaction] = Number(r.n); if (Number(r.mine) > 0) out.myReaction = r.reaction; }
  return out;
}

/** Обычные посты, без историй (у истории есть срок). */
const notStory = sql`p.expires_at IS NULL`;
/** Лента «Мои группы»: посты соигроков и своих команд. */
export const groupFeedRows = (db: Db, v: Viewer) => postRows(db, sql`${notStory} AND ${liveSql(v.id)} AND ${groupSql(v.id)}`);
/** Лента «Подписки»: публичные посты тех, на кого и на что человек подписан. */
export const followingFeedRows = (db: Db, v: Viewer) => postRows(db, sql`${notStory} AND ${liveSql(v.id)} AND ${publicSql(v.id)} AND (
  EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${v.id} AND f.target_kind = 'user' AND f.target_id = p.author_user_id AND p.community_id IS NULL)
  OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${v.id} AND f.target_kind = 'community' AND f.target_id = p.community_id))`);
/** Посты игрока от себя в его профиле. */
export const authorPostRows = (db: Db, v: Viewer, authorId: number) => postRows(db, sql`${notStory} AND p.author_user_id = ${authorId} AND p.community_id IS NULL AND ${visiblePostSql(v)}`);
/** Посты команды на её странице, закреплённый — первым. */
export const teamPostRows = (db: Db, v: Viewer, communityId: number, limit = 10) => postRows(db, sql`${notStory} AND p.community_id = ${communityId} AND ${visiblePostSql(v)}`, limit,
  sql`p.pinned_at IS NULL, p.created_at DESC, p.id DESC`);

/** «Удалить мои данные»: свои посты пропадают, посты от команды остаются у команды без автора. */
export async function forgetAuthor(db: Db, userId: number, now: number): Promise<void> {
  const own = await db.select({ id: userPosts.id }).from(userPosts).where(and(eq(userPosts.authorUserId, userId), isNull(userPosts.communityId)));
  await removePosts(db, own.map(p => p.id), now);
  await db.update(userPosts).set({ authorUserId: null }).where(eq(userPosts.authorUserId, userId));
  await db.run(sql`DELETE FROM user_post_reactions WHERE user_id = ${userId}`);
  await db.run(sql`DELETE FROM poll_votes WHERE user_id = ${userId}`);
  await db.run(sql`DELETE FROM post_saves WHERE user_id = ${userId}`);
  await db.run(sql`DELETE FROM story_views WHERE user_id = ${userId}`);
  // Фото, которые человек загрузил, но не прикрепил, и фото постов команды остаются у команды; свои — уже удалены.
  await db.run(sql`DELETE FROM media WHERE owner_user_id = ${userId} AND post_id IS NULL`);
}
