import { and, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { identityMiddleware, scopeCommunity, type AppEnv } from '../auth/middleware';
import { communitiesApi } from './communities';
import { getDb } from '../db/client';
import { billLines, bills, events, signups } from '../db/schema';
import type { Deps } from '../domain/events';
import type { Env } from '../env';
import { doSyncPort } from '../sync/port';
import { eventsApi } from './events';
import { membersApi } from './members';
import { teamsApi } from './teams';
import { billsApi } from './bills';
import { notificationsApi } from './notifications';
import { ratingsApi } from './ratings';
import { gamesApi } from './games';
import { feedApi } from './feed';
import { availabilityApi } from './availability';
import { venuesApi } from './venues';
import { clientErrorsApi } from './clientErrors';
import { feedbackApi } from './feedback';
import { invitesApi } from './invites';
import { joinRequestsApi } from './joinRequests';
import { socialApi } from './social';
import { postsApi } from './posts';
import { findApi } from './find';
import { teamMatchesApi } from './teamMatches';
import { engageApi } from './engage';
import { joinRequestCommunity } from '../domain/joinRequests';
import { venueCommunity } from '../domain/venues';
import { isMatchGuest } from '../domain/guests';
import { idParam } from './validate';
import { MEDIA_MAX_BYTES } from '@altynka/core';

const defaultDeps = (env: Env): Deps => ({ db: getDb(env.DB), now: Date.now(), sync: doSyncPort(env) });
let depsFactory: (env: Env) => Deps = defaultDeps;

export function setDepsFactoryForTests(f: ((env: Env) => Deps) | null): void {
  depsFactory = f ?? defaultDeps;
}

type C = Context<AppEnv>;
const param = (c: C, name: string) => idParam(c.req.param(name) ?? '');
const first = async <T>(rows: Promise<T[]>): Promise<T | null> => (await rows)[0] ?? null;

/** Group of the object named in the path; null when the object does not exist. */
const groupOf = {
  event: async (c: C) => {
    const id = param(c, 'id');
    return id === null ? null : (await first(c.get('deps').db.select({ g: events.communityId }).from(events).where(eq(events.id, id))))?.g ?? null;
  },
  bill: async (c: C) => {
    const id = param(c, 'id');
    return id === null ? null : (await first(c.get('deps').db.select({ g: events.communityId }).from(bills)
      .innerJoin(events, eq(events.id, bills.eventId)).where(eq(bills.id, id))))?.g ?? null;
  },
  billLine: async (c: C) => {
    const id = param(c, 'id');
    return id === null ? null : (await first(c.get('deps').db.select({ g: events.communityId }).from(billLines)
      .innerJoin(bills, eq(bills.id, billLines.billId)).innerJoin(events, eq(events.id, bills.eventId)).where(eq(billLines.id, id))))?.g ?? null;
  },
  signup: async (c: C) => {
    const id = param(c, 'id');
    return id === null ? null : (await first(c.get('deps').db.select({ g: events.communityId }).from(signups)
      .innerJoin(events, eq(events.id, signups.eventId)).where(eq(signups.id, id))))?.g ?? null;
  },
  venue: async (c: C) => {
    const id = param(c, 'id');
    return id === null ? null : venueCommunity(c.get('deps').db, id);
  },
  joinRequest: async (c: C) => {
    const id = param(c, 'id');
    return id === null ? null : joinRequestCommunity(c.get('deps').db, id);
  },
  /** Group management names its group explicitly: `?communityId=`. */
  query: async (c: C) => idParam(c.req.query('communityId') ?? ''),
};

/** A person who left the group may still mark their own debt as paid; nothing else. */
const ownLine = async (c: C) => {
  const id = param(c, 'id');
  return id !== null && !!(await first(c.get('deps').db.select({ id: billLines.id }).from(billLines)
    .where(and(eq(billLines.id, id), eq(billLines.userId, c.get('user').id)))));
};
const ownBillPayment = async (c: C) => {
  const id = param(c, 'id');
  if (id === null || c.req.method !== 'POST' || !/\/bills\/\d+\/paid$/.test(c.req.path)) return false;
  return !!(await first(c.get('deps').db.select({ id: billLines.id }).from(billLines)
    .where(and(eq(billLines.billId, id), eq(billLines.userId, c.get('user').id)))));
};

/** What a match guest may do in their match: read it, leave, the post-match survey and the request to join the group. */
const GUEST_ROUTES: [string, RegExp][] = [
  ['GET', /^\/api\/events\/\d+(\/games|\/review)?$/],
  ['POST', /^\/api\/events\/\d+\/(leave|review|review\/awards|join-request)$/],
];
const matchGuest = async (c: C) => {
  const id = param(c, 'id');
  return id !== null && GUEST_ROUTES.some(([m, re]) => m === c.req.method && re.test(c.req.path))
    && isMatchGuest(c.get('deps').db, id, c.get('user').id);
};

/** The largest real body (a bill or a game protocol with 100 entries) is a few KB. */
export const MAX_BODY_BYTES = 64 * 1024;

export const api = new Hono<AppEnv>();
// Refused by Content-Length when it is sent, otherwise as soon as more than the limit is read. Cloudflare may deliver
// a body without Content-Length; then an unsigned request gets 401 before its body is read at all.
const jsonLimit = bodyLimit({ maxSize: MAX_BODY_BYTES, onError: c => c.json({ error: 'too_large' }, 413) });
// Фото поста приходит сырым JPEG, уже уменьшенным в мини-аппе.
const mediaLimit = bodyLimit({ maxSize: MEDIA_MAX_BYTES, onError: c => c.json({ error: 'too_large' }, 413) });
api.use('*', (c, next) => (c.req.method === 'POST' && c.req.path === '/api/media' ? mediaLimit : jsonLimit)(c, next));
api.use('*', identityMiddleware(env => depsFactory(env)));
// Person-scoped routes (/me, /events list, /matches, /feed, /notifications, /players, /statistics) need no group.
// Object-scoped routes resolve the group from the object; a foreign object looks like a missing one.
// Hono's `/events/:id/*` also matches `/events/:id`, but not `/events` (list and create).
api.use('/events/:id/*', scopeCommunity(groupOf.event, 404, undefined, matchGuest));
api.use('/bills/:id/*', scopeCommunity(groupOf.bill, 404, ownBillPayment));
api.use('/bill-lines/:id', scopeCommunity(groupOf.billLine, 404, ownLine));
api.use('/signups/:id', scopeCommunity(groupOf.signup));
api.use('/signups/:id/invite-message', scopeCommunity(groupOf.signup));
api.use('/members', scopeCommunity(groupOf.query, 403));
api.use('/members/:userId', scopeCommunity(groupOf.query, 403));
api.use('/availability/summary', scopeCommunity(groupOf.query, 403));
api.use('/venues', scopeCommunity(groupOf.query, 403));
api.use('/venues/:id', scopeCommunity(groupOf.venue));
api.use('/join-requests/:id/*', scopeCommunity(groupOf.joinRequest));
api.route('/', communitiesApi);
api.route('/', eventsApi);
api.route('/', membersApi);
api.route('/', teamsApi);
api.route('/', billsApi);
api.route('/', notificationsApi);
api.route('/', ratingsApi);
api.route('/', gamesApi);
api.route('/', feedApi);
api.route('/', availabilityApi);
api.route('/', venuesApi);
api.route('/', clientErrorsApi);
api.route('/', feedbackApi);
// Открывший ссылку-приглашение ещё не в группе: маршруты по токену не требуют членства.
api.route('/', invitesApi);
api.route('/', joinRequestsApi);
api.route('/', socialApi);
api.route('/', postsApi);
api.route('/', findApi);
api.route('/', teamMatchesApi);
api.route('/', engageApi);
