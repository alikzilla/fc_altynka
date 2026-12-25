import type { MeDto, Role } from '@altynka/core';
import { eq } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import type { CommunityRow, UserRow } from '../db/schema';
import { users } from '../db/schema';
import type { Deps } from '../domain/events';
import { confirmedMembership, effectiveRole, getCommunity, MEMBERSHIP_CACHE_MS, upsertTgUser } from '../domain/members';
import type { Env } from '../env';
import { makeTgClient } from '../telegram/client';
import { verifyInitData } from './initData';

export interface AppEnv {
  Bindings: Env;
  Variables: {
    user: UserRow; role: Role; community: CommunityRow; deps: Deps; telegram: NonNullable<MeDto['telegram']>;
    /** Set by scopeCommunity when a non-member is let in only to settle their own bill line. */
    debtor?: boolean;
    /** Set by scopeCommunity for a match guest: not in the group, let into their own match only. */
    guest?: boolean;
  };
}

function httpsPhoto(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    return new URL(value).protocol === 'https:' ? value : null;
  } catch {
    return null;
  }
}

export function identityMiddleware(makeDeps: (env: Env) => Deps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const header = c.req.header('Authorization') ?? '';
    const raw = header.startsWith('tma ') ? header.slice(4) : '';
    const deps = makeDeps(c.env);
    const tgUser = raw ? await verifyInitData(raw, c.env.BOT_TOKEN, Math.floor(deps.now / 1000)) : null;
    if (!tgUser) return c.json({ error: 'unauthorized' }, 401);
    // Anyone with Telegram can open the app and get signed initData: limit per person before any write or Telegram call.
    // Changes are limited harder, since each one asks Telegram about membership.
    const key = `tg:${tgUser.id}`;
    const write = c.req.method !== 'GET' && c.req.method !== 'HEAD';
    if (!(await c.env.API_LIMITER.limit({ key })).success || write && !(await c.env.WRITE_LIMITER.limit({ key })).success) {
      return c.json({ error: 'rate_limited' }, 429);
    }
    const user = await upsertTgUser(deps.db, tgUser, deps.now);
    if (tgUser.allows_write_to_pm === true && !user.pmAvailable) {
      await deps.db.update(users).set({ pmAvailable: true }).where(eq(users.id, user.id));
      user.pmAvailable = true;
    }
    // Groupmates see this photo in the feed, so keep the latest one Telegram signed for this person,
    // unless the owner set a custom avatar for them.
    const photoUrl = user.customPhotoUrl ?? httpsPhoto(tgUser.photo_url);
    if (photoUrl !== user.photoUrl) {
      await deps.db.update(users).set({ photoUrl }).where(eq(users.id, user.id));
      user.photoUrl = photoUrl;
    }
    c.set('user', user);
    c.set('telegram', {
      firstName: tgUser.first_name,
      lastName: tgUser.last_name ?? null,
      username: tgUser.username ?? null,
      photoUrl,
    });
    c.set('deps', deps);
    await next();
  };
}

/**
 * Object-scoped routes: the group comes from the object itself (or an explicit query parameter),
 * then membership and the role are checked in that group only.
 * `debtor` lets a person who has left the group still settle their own bill line (role `player`).
 */
export function scopeCommunity(
  resolve: (c: Context<AppEnv>) => Promise<number | null>,
  denied: 403 | 404 = 404,
  debtor?: (c: Context<AppEnv>) => Promise<boolean>,
  guest?: (c: Context<AppEnv>) => Promise<boolean>,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const { db, now } = c.get('deps');
    const user = c.get('user');
    const id = await resolve(c);
    const community = id === null ? null : await getCommunity(db, id);
    // Opening a screen sends several reads at once: they share one recent confirmation. Changes always ask Telegram.
    const read = c.req.method === 'GET' || c.req.method === 'HEAD';
    const m = community ? await confirmedMembership(db, makeTgClient(c.env), community, user, now, c.env.ADMIN_TG_ID,
      read ? { cacheMs: MEMBERSHIP_CACHE_MS } : {}) : null;
    if (community && m) c.set('role', effectiveRole(c.env, user, m));
    else if (community && debtor && (await debtor(c))) {
      c.set('role', 'player');
      c.set('debtor', true);
    }
    else if (community && guest && (await guest(c))) {
      c.set('role', 'player');
      c.set('guest', true);
    }
    else return c.json({ error: denied === 404 ? 'not_found' : 'not_member' }, denied);
    c.set('community', community);
    await next();
  };
}

export function requireRole(min: 'organizer' | 'admin'): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const role = c.get('role');
    const ok = min === 'admin' ? role === 'admin' : role === 'organizer' || role === 'admin';
    if (!ok) return c.json({ error: 'forbidden' }, 403);
    await next();
  };
}
