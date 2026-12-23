import { sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client';
import type { Env } from '../env';
import { reachedOut } from './find';

/**
 * Кто что видит в соцсети (openspec/changes/public-profiles-follows). Всё решается здесь, чтобы профиль, страница
 * команды, поиск, подписки и лента не расходились в правилах.
 *
 * - Участник общей группы видит профиль, как раньше, независимо от настроек.
 * - Посторонний видит профиль, только если игрок выбрал «Все», модерация его не скрыла, данные не удалены
 *   и никто из двоих не заблокировал другого.
 * - Открытую команду (`public`, не скрытую модерацией) посторонний видит на её странице и в поиске.
 */
export const socialEnabled = (env: Pick<Env, 'PUBLIC_PROFILES_ENABLED'>): boolean => env.PUBLIC_PROFILES_ENABLED === '1';

/** SQL: профиль `u` открыт посторонним (без учёта блокировок). */
export const openProfileSql = (u: string): SQL =>
  sql.raw(`(${u}.profile_visibility = 'public' AND ${u}.moderation_hidden = 0 AND ${u}.deleted_at IS NULL)`);
/** SQL: команда `c` открыта посторонним. */
export const openTeamSql = (c: string): SQL => sql.raw(`(${c}.public = 1 AND ${c}.moderation_hidden = 0 AND ${c}.active = 1)`);
/** SQL: между смотрящим и человеком `idExpr` нет блокировки ни в одну сторону. */
export const notBlockedSql = (viewerId: number, idExpr: SQL): SQL => sql`NOT EXISTS (SELECT 1 FROM blocks b
  WHERE (b.blocker_id = ${viewerId} AND b.blocked_id = ${idExpr}) OR (b.blocker_id = ${idExpr} AND b.blocked_id = ${viewerId}))`;

/**
 * Условие на матчи (`e` — events, `c` — communities) в профиле игрока `userId`, который смотрит `viewerId`:
 * матчи общих групп, а при `openTeams` ещё и матчи открытых команд. Свой профиль — все матчи.
 */
export function profileMatchScope(userId: number, viewerId: number, openTeams = false): SQL {
  if (userId === viewerId) return sql``;
  return sql`AND c.active = 1 AND (EXISTS (
    SELECT 1 FROM memberships mine JOIN memberships theirs ON theirs.community_id = mine.community_id
    WHERE mine.community_id = e.community_id AND mine.user_id = ${viewerId} AND mine.active = 1
      AND theirs.user_id = ${userId} AND theirs.active = 1)${openTeams ? sql` OR ${openTeamSql('c')}` : sql``})`;
}

export async function sharesGroup(db: Db, a: number, b: number): Promise<boolean> {
  const [row] = await db.all<{ x: number }>(sql`SELECT 1 AS x FROM memberships mine
    JOIN memberships theirs ON theirs.community_id = mine.community_id AND theirs.user_id = ${b} AND theirs.active = 1
    JOIN communities c ON c.id = mine.community_id AND c.active = 1
    WHERE mine.user_id = ${a} AND mine.active = 1 LIMIT 1`);
  return !!row;
}

export async function blockedEitherWay(db: Db, a: number, b: number): Promise<boolean> {
  const [row] = await db.all<{ x: number }>(sql`SELECT 1 AS x FROM blocks
    WHERE (blocker_id = ${a} AND blocked_id = ${b}) OR (blocker_id = ${b} AND blocked_id = ${a}) LIMIT 1`);
  return !!row;
}

/** Открыт ли профиль посторонним в целом (без блокировок). */
export async function profileOpen(db: Db, userId: number): Promise<boolean> {
  const [row] = await db.all<{ x: number }>(sql`SELECT 1 AS x FROM users u WHERE u.id = ${userId} AND ${openProfileSql('u')}`);
  return !!row;
}

export type ProfileAccess = 'self' | 'peer' | 'stranger';

/**
 * Как `viewerId` видит профиль `userId`: свой, соигрок по группе, посторонний или никак (null).
 * Без соцсети посторонний не видит ничего, как раньше.
 */
export async function profileAccess(db: Db, viewerId: number, userId: number, social: boolean): Promise<ProfileAccess | null> {
  if (viewerId === userId) return 'self';
  if (await sharesGroup(db, viewerId, userId)) return 'peer';
  if (!social) return null;
  if (await blockedEitherWay(db, viewerId, userId)) return null;
  // Откликнулся на объявление или подал заявку на матч — автор и организаторы видят его профиль (find-games).
  return await profileOpen(db, userId) || await reachedOut(db, viewerId, userId) ? 'stranger' : null;
}

export type TeamAccess = 'member' | 'stranger';

/** Как `viewerId` видит команду: участник, посторонний у открытой команды или никак (null). */
export async function teamAccess(db: Db, viewerId: number, communityId: number, social: boolean): Promise<TeamAccess | null> {
  const [row] = await db.all<{ member: number; open: number }>(sql`SELECT
      EXISTS (SELECT 1 FROM memberships m WHERE m.community_id = c.id AND m.user_id = ${viewerId} AND m.active = 1) AS member,
      ${openTeamSql('c')} AS open
    FROM communities c WHERE c.id = ${communityId} AND c.active = 1`);
  if (!row) return null;
  if (row.member) return 'member';
  return social && row.open ? 'stranger' : null;
}
