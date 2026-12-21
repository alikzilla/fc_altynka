import type { InviteMessageDto } from '@altynka/core';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../auth/middleware';
import type { Db } from '../db/client';
import { communities, events, signups, users, type SignupRow, type UserRow } from '../db/schema';
import { canManage } from '../domain/events';
import { claimInvite, invitePreview } from '../domain/invites';
import type { Env } from '../env';
import { inviteHtml, inviteText } from '../render/invite';
import { makeTgClient } from '../telegram/client';
import { miniAppLink } from '../telegram/links';
import { body, idParam } from './validate';

export const invitesApi = new Hono<AppEnv>();

const TOKEN = /^[A-Za-z0-9_-]{22}$/;

/** Ссылка, текст и подготовленное сообщение «Пошли играть» от имени пригласившего. */
export async function inviteMessage(db: Db, env: Env, sender: UserRow, invite: SignupRow): Promise<InviteMessageDto> {
  const [row] = await db.select({ date: events.date, startTime: events.startTime, place: events.place, title: communities.title, inviter: users.displayName })
    .from(events).innerJoin(communities, eq(communities.id, events.communityId)).innerJoin(users, eq(users.id, invite.invitedBy!))
    .where(eq(events.id, invite.eventId));
  const view = { inviterName: row.inviter, communityTitle: row.title, date: row.date, startTime: row.startTime, place: row.place };
  const link = miniAppLink(env, `i${invite.inviteToken}`);
  let preparedMessageId: string | null = null;
  try {
    preparedMessageId = await makeTgClient(env).prepareShare(sender.tgId, {
      id: invite.inviteToken!, title: 'Пошли играть', html: inviteHtml(view), button: { text: 'Иду', url: link },
    });
  } catch (e) {
    // Без подготовленного сообщения мини-апп откроет обычное «Поделиться» со ссылкой.
    console.error(JSON.stringify({ event: 'invite_prepare_failed', error: String(e) }));
  }
  return { link, text: inviteText(view), preparedMessageId };
}

invitesApi.post('/signups/:id/invite-message', async c => {
  const { db, now } = c.get('deps');
  const id = idParam(c.req.param('id'));
  const [s] = id === null ? [] : await db.select().from(signups).where(eq(signups.id, id));
  if (!s || s.inviteToken === null || s.userId !== null) return c.json({ error: 'not_found' }, 404);
  const me = c.get('user');
  if (s.invitedBy !== me.id && !canManage(c.get('role'))) return c.json({ error: 'forbidden' }, 403);
  if (s.leftAt !== null || (s.inviteExpiresAt ?? 0) <= now) return c.json({ error: 'invite_expired' }, 409);
  return c.json(await inviteMessage(db, c.env, me, s));
});

invitesApi.get('/invites/:token', async c => {
  const token = c.req.param('token');
  const preview = TOKEN.test(token) ? await invitePreview(c.get('deps').db, token, c.get('deps').now) : null;
  return preview ? c.json(preview) : c.json({ error: 'not_found' }, 404);
});

invitesApi.post('/invites/:token/claim', body(z.object({ notify: z.boolean() })), async c => {
  const token = c.req.param('token');
  if (!TOKEN.test(token)) return c.json({ error: 'not_found' }, 404);
  const d = c.get('deps');
  const me = c.get('user');
  const r = await claimInvite(d, token, me.id);
  if (r.kind === 'not_found') return c.json({ error: 'not_found' }, 404);
  if (r.kind !== 'ok') return c.json({ error: r.kind, eventId: r.eventId }, 409);
  // Гость сам выбрал напоминания об этом матче; без доступа к личке они начнут приходить, когда он его даст.
  if (c.req.valid('json').notify && !me.notificationsEnabled) await d.db.update(users).set({ notificationsEnabled: true }).where(eq(users.id, me.id));
  return c.json({ eventId: r.eventId });
});
