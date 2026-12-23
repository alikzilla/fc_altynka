import {
  DISCOVER_LIMIT, DISCOVER_MIN_QUERY, type DiscoverDto, type FollowKind, type MySocialDto, type PlayerSocialDto,
  type TeamPageDto, type TeamPlayerDto,
} from '@altynka/core';
import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { communities, follows, type UserRow } from '../db/schema';
import type { Deps } from './events';
import { teamPosts } from './feed';
import type { MyMembership } from './members';
import { playerRatings } from './ratings';
import { blockedEitherWay, notBlockedSql, openProfileSql, openTeamSql, profileOpen, type ProfileAccess, type TeamAccess } from './visibility';

/** Настройки соцсети для `/api/me`: видимость профиля и «Открытая команда» в группах, где человек — администратор. */
export function mySocial(user: UserRow, groups: readonly MyMembership[]): MySocialDto {
  return {
    profileVisibility: user.profileVisibility,
    moderationHidden: user.moderationHidden,
    teams: groups.filter(g => g.role === 'admin').map(g => ({
      id: g.community.id, title: g.community.title, public: g.community.public, moderationHidden: g.community.moderationHidden,
    })),
  };
}

/** «Открытая команда»; права (администратор Telegram-группы) проверяет маршрут. */
export async function setTeamPublic(db: Db, communityId: number, open: boolean): Promise<'ok' | 'moderation_hidden' | 'not_found'> {
  const [c] = await db.select().from(communities).where(eq(communities.id, communityId));
  if (!c) return 'not_found';
  if (open && c.moderationHidden) return 'moderation_hidden';
  await db.update(communities).set({ public: open }).where(eq(communities.id, communityId));
  return 'ok';
}

async function followers(db: Db, kind: FollowKind, id: number): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)` }).from(follows).where(and(eq(follows.targetKind, kind), eq(follows.targetId, id)));
  return Number(row?.n ?? 0);
}

async function isFollowing(db: Db, viewerId: number, kind: FollowKind, id: number): Promise<boolean> {
  const [row] = await db.select({ x: follows.targetId }).from(follows)
    .where(and(eq(follows.followerId, viewerId), eq(follows.targetKind, kind), eq(follows.targetId, id)));
  return !!row;
}

/** Подписка и открытые команды в профиле игрока. */
export async function playerSocial(db: Db, viewerId: number, userId: number, access: ProfileAccess): Promise<PlayerSocialDto> {
  const open = await profileOpen(db, userId);
  const teams = await db.all<{ id: number; title: string }>(sql`SELECT c.id, c.title FROM memberships m JOIN communities c ON c.id = m.community_id
    WHERE m.user_id = ${userId} AND m.active = 1 AND ${openTeamSql('c')} ORDER BY c.title`);
  return {
    followers: await followers(db, 'user', userId),
    following: await isFollowing(db, viewerId, 'user', userId),
    canFollow: access !== 'self' && open && !(await blockedEitherWay(db, viewerId, userId)),
    stranger: access === 'stranger',
    openTeams: open || access !== 'stranger' ? teams : [],
  };
}

/** Подписаться можно на открытый профиль без блокировки или открытую команду; не на себя. */
export async function follow(d: Deps, viewerId: number, kind: FollowKind, id: number): Promise<'ok' | 'not_found'> {
  if (kind === 'user') {
    if (id === viewerId || !(await profileOpen(d.db, id)) || await blockedEitherWay(d.db, viewerId, id)) return 'not_found';
  } else {
    const [c] = await d.db.all<{ x: number }>(sql`SELECT 1 AS x FROM communities c WHERE c.id = ${id} AND ${openTeamSql('c')}`);
    if (!c) return 'not_found';
  }
  await d.db.insert(follows).values({ followerId: viewerId, targetKind: kind, targetId: id, createdAt: d.now }).onConflictDoNothing();
  return 'ok';
}

export async function unfollow(db: Db, viewerId: number, kind: FollowKind, id: number): Promise<void> {
  await db.delete(follows).where(and(eq(follows.followerId, viewerId), eq(follows.targetKind, kind), eq(follows.targetId, id)));
}

const RESULTS = 5;

/** Страница команды: участник видит всех игроков, посторонний — открытые профили и число остальных. */
export async function teamPage(d: Deps, viewerId: number, communityId: number, access: TeamAccess): Promise<TeamPageDto | null> {
  const [c] = await d.db.select().from(communities).where(eq(communities.id, communityId));
  if (!c) return null;
  const member = access === 'member';
  const people = await d.db.all<{ id: number; visible: number }>(sql`SELECT u.id,
      ${member ? sql`1` : sql`(${openProfileSql('u')} AND ${notBlockedSql(viewerId, sql`u.id`)})`} AS visible
    FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.community_id = ${communityId} AND m.active = 1 AND u.deleted_at IS NULL`);
  const shown = people.filter(p => p.visible).map(p => p.id);
  const ratings = await playerRatings(d.db, shown, d.now);
  const players: TeamPlayerDto[] = [...ratings.values()].map(p => ({
    userId: p.userId, name: p.displayName, photoUrl: p.photoUrl ?? null, playingPosition: p.playingPosition, dominantFoot: p.dominantFoot, rating: p.rating,
  })).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  const finished = sql`e.community_id = ${communityId} AND e.status <> 'cancelled' AND e.completed_at IS NOT NULL`;
  const [count] = await d.db.all<{ n: number }>(sql`SELECT count(*) AS n FROM events e WHERE ${finished}`);
  const results = await d.db.all<{ eventId: number; date: string; teamCount: number; games: number }>(sql`
    SELECT e.id AS eventId, e.date, coalesce(e.team_count, 2) AS teamCount,
      coalesce(json_array_length(e.game_state_json, '$.games'), 0) AS games
    FROM events e WHERE ${finished} ORDER BY e.date DESC, e.id DESC LIMIT ${RESULTS}`);
  return {
    community: { id: c.id, title: c.title }, member, players, hiddenPlayers: people.length - shown.length,
    matches: Number(count?.n ?? 0), followers: await followers(d.db, 'community', communityId),
    following: await isFollowing(d.db, viewerId, 'community', communityId), results,
    posts: (await teamPosts(d, communityId, viewerId, member)).posts,
  };
}

/** SQLite сравнивает без учёта регистра только латиницу: ищем как набрали, строчными и с заглавной. */
function spellings(q: string): string[] {
  const lower = q.toLocaleLowerCase('ru');
  return [...new Set([q, lower, lower.charAt(0).toLocaleUpperCase('ru') + lower.slice(1)])];
}
const likeAny = (column: string, q: string) =>
  sql.join(spellings(q).map(v => sql`${sql.raw(column)} LIKE ${`%${v.replace(/[%_\\]/g, ch => `\\${ch}`)}%`} ESCAPE '\\'`), sql` OR `);

/** Поиск открытых профилей и открытых команд по имени. */
export async function discover(d: Deps, viewerId: number, query: string): Promise<DiscoverDto> {
  const q = query.trim();
  if ([...q].length < DISCOVER_MIN_QUERY) return { players: [], teams: [] };
  const found = await d.db.all<{ id: number; following: number }>(sql`SELECT u.id,
      EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${viewerId} AND f.target_kind = 'user' AND f.target_id = u.id) AS following
    FROM users u WHERE u.id <> ${viewerId} AND ${openProfileSql('u')} AND ${notBlockedSql(viewerId, sql`u.id`)} AND (${likeAny('u.display_name', q)})
    ORDER BY u.display_name LIMIT ${DISCOVER_LIMIT}`);
  const ratings = await playerRatings(d.db, found.map(f => f.id), d.now);
  const teams = await d.db.all<{ id: number; title: string; players: number; following: number }>(sql`SELECT c.id, c.title,
      (SELECT count(*) FROM memberships m WHERE m.community_id = c.id AND m.active = 1) AS players,
      EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${viewerId} AND f.target_kind = 'community' AND f.target_id = c.id) AS following
    FROM communities c WHERE ${openTeamSql('c')} AND (${likeAny('c.title', q)}) ORDER BY c.title LIMIT ${DISCOVER_LIMIT}`);
  return {
    players: found.flatMap(f => {
      const p = ratings.get(f.id);
      return p ? [{ userId: p.userId, name: p.displayName, photoUrl: p.photoUrl ?? null, playingPosition: p.playingPosition, dominantFoot: p.dominantFoot, rating: p.rating, following: !!f.following }] : [];
    }),
    teams: teams.map(t => ({ id: t.id, title: t.title, players: Number(t.players), following: !!t.following })),
  };
}
