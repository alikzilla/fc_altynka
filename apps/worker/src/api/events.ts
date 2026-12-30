import { Hono } from 'hono';
import { z } from 'zod';
import { MATCH_LIMITS, limitFor, todayAlmaty, type AddMembersDto, type InviteCreatedDto, type MatchLimit } from '@altynka/core';
import { createInvite } from '../domain/invites';
import { openJoinRequest } from '../domain/joinRequests';
import { inviteMessage } from './invites';
import { eq } from 'drizzle-orm';
import { signups } from '../db/schema';
import { requireRole, type AppEnv } from '../auth/middleware';
import {
  addGuest, addMembers, canManage, cancelEvent, groupmatesToAdd, createEvent, getEvent, joinEvent, leaveEvent, moveEvent, removeSignup, scheduleEvent,
} from '../domain/events';
import { activeMemberships, confirmedMembership, effectiveRole, getCommunity } from '../domain/members';
import { makeTgClient } from '../telegram/client';
import { eventDetail, listEvents, matchArchive, parseArchiveCursor } from '../domain/eventView';
import { body, idParam, statusFor } from './validate';

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);

export const eventsApi = new Hono<AppEnv>();

const myGroups = async (c: { env: AppEnv['Bindings']; get: AppEnvGet }) =>
  (await activeMemberships(c.get('deps').db, c.env, c.get('user'))).map(m => m.community);

eventsApi.get('/events', async c => {
  const { db, now } = c.get('deps');
  return c.json(await listEvents(db, await myGroups(c), c.get('user').id, now));
});

eventsApi.get('/matches', async c => {
  const raw = c.req.query('cursor');
  const cursor = raw === undefined ? null : parseArchiveCursor(raw);
  if (raw !== undefined && !cursor) return c.json({ error: 'invalid_cursor' }, 400);
  return c.json(await matchArchive(c.get('deps').db, await myGroups(c), c.get('user').id, cursor, c.get('deps').now));
});

eventsApi.post(
  '/events',
  body(z.object({ date: z.iso.date(), communityId: z.number().int().positive(), comment: trimmed(0, 200).optional() })),
  async c => {
    const v = c.req.valid('json');
    const { db, now } = c.get('deps');
    // The group is named explicitly; the creator must organize that very group (confirmed in Telegram).
    const community = await getCommunity(db, v.communityId);
    const m = community && await confirmedMembership(db, makeTgClient(c.env), community, c.get('user'), now, c.env.ADMIN_TG_ID);
    if (!community || !m || !canManage(effectiveRole(c.env, c.get('user'), m))) return c.json({ error: 'forbidden' }, 403);
    if (v.date < todayAlmaty(new Date(now))) return c.json({ error: 'past_date' }, 400);
    const id = await createEvent(c.get('deps'), {
      communityId: community.id,
      date: v.date,
      comment: v.comment || null,
      createdBy: c.get('user').id,
    });
    return c.json({ id });
  },
);

/** Сбор должен существовать и принадлежать группе пользователя. */
async function ownEvent(c: { get: AppEnvGet; req: { param(k: string): string } }): Promise<number | null> {
  const id = idParam(c.req.param('id'));
  if (id === null) return null;
  const ev = await getEvent(c.get('deps').db, id);
  return ev && ev.communityId === c.get('community').id ? id : null;
}
type AppEnvGet = <K extends keyof AppEnv['Variables']>(k: K) => AppEnv['Variables'][K];

eventsApi.get('/events/:id', async c => {
  const id = idParam(c.req.param('id'));
  const dto =
    id === null
      ? null
      : await eventDetail(c.get('deps').db, id, {
          userId: c.get('user').id,
          role: c.get('role'),
          community: c.get('community'),
          guest: c.get('guest'),
        }, c.get('deps').now);
  return dto ? c.json(dto) : c.json({ error: 'not_found' }, 404);
});

eventsApi.post('/events/:id/join', async c => {
  const id = await ownEvent(c);
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const r = await joinEvent(c.get('deps'), id, c.get('user').id);
  return c.json(r, statusFor(r.kind));
});

eventsApi.post('/events/:id/leave', async c => {
  const id = await ownEvent(c);
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const r = await leaveEvent(c.get('deps'), id, c.get('user').id);
  return c.json(r, statusFor(r.kind));
});

// Гость по имени — для того, кто не может открыть ссылку в Telegram: место сразу его, долю платит пригласивший.
eventsApi.post('/events/:id/guests', body(z.object({ name: trimmed(1, 24) })), async c => {
  const id = await ownEvent(c);
  if (id === null) return c.json({ error: 'not_found' }, 404);
  // Организатор записывает гостей без лимита, игрок — не больше MAX_GUESTS_PER_PLAYER вместе с приглашёнными по ссылке.
  const r = await addGuest(c.get('deps'), id, c.get('user').id, c.req.valid('json').name, { unlimited: canManage(c.get('role')), manager: canManage(c.get('role')) });
  if (r.kind === 'duplicate') return c.json({ error: 'guest_exists' }, 409);
  if (r.kind === 'guest_limit') return c.json({ error: 'guest_limit' }, 409);
  return c.json(r, statusFor(r.kind));
});

eventsApi.post('/events/:id/invites', body(z.object({ name: trimmed(1, 24) })), async c => {
  const id = await ownEvent(c);
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const d = c.get('deps');
  // Организатор зовёт гостей без лимита, игрок — не больше MAX_GUESTS_PER_PLAYER.
  const r = await createInvite(d, id, c.get('user').id, c.req.valid('json').name, { unlimited: canManage(c.get('role')) });
  if (!('token' in r)) return r.kind === 'not_found' ? c.json({ error: 'not_found' }, 404) : c.json({ error: r.kind }, 409);
  const [row] = await d.db.select().from(signups).where(eq(signups.id, r.signupId));
  const message = await inviteMessage(d.db, c.env, c.get('user'), row);
  return c.json<InviteCreatedDto>({ kind: r.kind, position: r.position, signupId: r.signupId, expiresAt: r.expiresAt, ...message });
});

eventsApi.get('/events/:id/members', async c => {
  const id = await ownEvent(c);
  if (id === null) return c.json({ error: 'not_found' }, 404);
  return c.json(await groupmatesToAdd(c.get('deps').db, id));
});

const userIds = z.array(z.number().int().positive()).min(1).max(20).refine(ids => new Set(ids).size === ids.length);
eventsApi.post('/events/:id/members', body(z.object({ userIds })), async c => {
  const id = await ownEvent(c);
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const r = await addMembers(c.get('deps'), id, c.get('user').id, c.req.valid('json').userIds, { manager: canManage(c.get('role')) });
  if (r.kind !== 'ok') return c.json({ error: r.kind }, statusFor(r.kind));
  return c.json<AddMembersDto>({ added: r.added.map(({ userId, kind, position }) => ({ userId, kind, position })), skipped: r.skipped });
});

eventsApi.post('/events/:id/join-request', async c => {
  const id = await ownEvent(c);
  // Просится в группу только гость матча: участник группы уже в ней.
  if (id === null || !c.get('guest')) return c.json({ error: 'not_found' }, 404);
  const r = await openJoinRequest(c.get('deps'), makeTgClient(c.env), id, c.get('user').id);
  if (r.kind === 'not_found') return c.json({ error: 'not_found' }, 404);
  return r.kind === 'ok' ? c.json({ link: r.link }) : c.json({ error: r.kind }, 409);
});

eventsApi.post(
  '/events/:id/schedule',
  requireRole('organizer'),
  body(
    z.object({
      startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      durationHours: z.union([z.literal(1), z.literal(2)]),
      place: trimmed(0, 80).optional(),
      // Формат (размер основы). Без него — по длительности, как раньше: мини-апп из кэша не сломается.
      limit: z.number().refine((n): n is MatchLimit => (MATCH_LIMITS as number[]).includes(n)).optional(),
    }),
  ),
  async c => {
    const id = await ownEvent(c);
    if (id === null) return c.json({ error: 'not_found' }, 404);
    const v = c.req.valid('json');
    const r = await scheduleEvent(c.get('deps'), id, { startTime: v.startTime, durationHours: v.durationHours, place: v.place || null, limit: v.limit ?? limitFor(v.durationHours) });
    // Мини-апп читает причину отказа из error.
    return c.json(r === 'ok' ? { kind: r } : { error: r }, statusFor(r));
  },
);

eventsApi.post('/events/:id/date', requireRole('organizer'), body(z.object({ date: z.iso.date() }).strict()), async c => {
  const id = await ownEvent(c);
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const r = await moveEvent(c.get('deps'), id, c.req.valid('json').date);
  if (r === 'past_date') return c.json({ error: 'past_date' }, 400);
  return c.json(r === 'ok' ? { kind: r } : { error: r }, statusFor(r));
});

eventsApi.post('/events/:id/cancel', requireRole('organizer'), async c => {
  const id = await ownEvent(c);
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const r = await cancelEvent(c.get('deps'), id);
  return c.json({ kind: r }, statusFor(r));
});

eventsApi.delete('/signups/:id', async c => {
  const id = idParam(c.req.param('id'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  const [signup] = await c.get('deps').db.select().from(signups).where(eq(signups.id, id));
  const event = signup ? await getEvent(c.get('deps').db, signup.eventId) : null;
  if (!event || event.communityId !== c.get('community').id) return c.json({ error: 'not_found' }, 404);
  const r = await removeSignup(c.get('deps'), id, { userId: c.get('user').id, role: c.get('role') });
  return c.json({ kind: r }, statusFor(r));
});
