import { eq } from 'drizzle-orm';
import type { EventDetailDto, InviteCreatedDto, InvitePreviewDto } from '@altynka/core';
import { users } from '../../src/db/schema';
import { apiRequest, db } from '../helpers';
import { setupApiWorld, teardownApiWorld, type ApiWorld } from './setup';

let w: ApiWorld;
beforeEach(async () => { w = await setupApiWorld(); });
afterEach(teardownApiWorld);

const friend = { id: 3001, first_name: 'Ержан' };

async function newEvent(): Promise<number> {
  const r = await apiRequest('/api/events', { method: 'POST', as: w.org, body: { date: '2026-11-07', communityId: w.communityId } });
  return ((await r.json()) as { id: number }).id;
}
const invite = async (id: number, as = w.player, name = 'Ержан') => apiRequest(`/api/events/${id}/invites`, { method: 'POST', as, body: { name } });
const tokenOf = (link: string) => /startapp=i([A-Za-z0-9_-]{22})$/.exec(link)![1];

test('a player invites a friend, the friend previews and claims the link', async () => {
  const id = await newEvent();
  const r = await invite(id);
  expect(r.status).toBe(200);
  const created = (await r.json()) as InviteCreatedDto;
  expect(created).toMatchObject({ kind: 'main', position: 1, preparedMessageId: 'prepared-1' });
  expect(created.link).toMatch(/^https:\/\/t\.me\/fc_altynka_bot\/app\?startapp=i[A-Za-z0-9_-]{22}$/);
  expect(created.text).toContain('Игрок зовёт тебя на матч');
  expect(w.tg.prepared).toEqual([expect.objectContaining({ userId: w.player.id, button: { text: 'Иду', url: created.link } })]);
  expect(w.tg.prepared[0].html).toContain('<b>Пошли играть</b>');
  const pending = (await (await apiRequest(`/api/events/${id}`, { as: w.player })).json()) as EventDetailDto;
  expect(pending.main[0]).toMatchObject({ name: 'Ержан', userId: null, invite: { expiresAt: created.expiresAt }, guestOfName: 'Игрок' });
  const token = tokenOf(created.link);
  const preview = await apiRequest(`/api/invites/${token}`, { as: friend });
  expect(await preview.json()).toMatchObject<Partial<InvitePreviewDto>>({ eventId: id, inviterName: 'Игрок', communityTitle: 'Футбол', state: 'open' });
  const claim = await apiRequest(`/api/invites/${token}/claim`, { method: 'POST', as: friend, body: { notify: false } });
  expect(await claim.json()).toEqual({ eventId: id });
  const detail = (await (await apiRequest(`/api/events/${id}`, { as: w.player })).json()) as EventDetailDto;
  expect(detail.main[0]).toMatchObject({ name: 'Ержан', invitedByName: 'Игрок' });
  expect(detail.main[0].userId).not.toBeNull();
  expect(detail.main[0].invite).toBeUndefined();
  const again = await apiRequest(`/api/invites/${token}/claim`, { method: 'POST', as: { id: 3002, first_name: 'Другой' }, body: { notify: false } });
  expect([again.status, await again.json()]).toEqual([404, { error: 'not_found' }]);
});

const guest = (id: number, name: string, as = w.player) => apiRequest(`/api/events/${id}/guests`, { method: 'POST', as, body: { name } });

test('a guest without Telegram takes the place at once, by name, and cannot be added twice', async () => {
  const id = await newEvent();
  const r = await guest(id, '  Ержан ');
  expect(r.status).toBe(200);
  expect(await r.json()).toMatchObject({ kind: 'main', position: 1 });
  const detail = (await (await apiRequest(`/api/events/${id}`, { as: w.player })).json()) as EventDetailDto;
  expect(detail.main[0]).toMatchObject({ name: 'Ержан', userId: null, guestOfName: 'Игрок' });
  expect(detail.main[0].invite).toBeUndefined();
  expect(w.tg.prepared).toEqual([]);
  const again = await guest(id, 'Ержан');
  expect([again.status, await again.json()]).toEqual([409, { error: 'guest_exists' }]);
  expect((await guest(id, '   ')).status).toBe(400);
  expect((await guest(id, 'x'.repeat(25))).status).toBe(400);
});

test('guests by name and invites by link share one per-player limit, an organizer has none', async () => {
  const id = await newEvent();
  expect((await invite(id)).status).toBe(200);
  expect((await guest(id, 'Друг2')).status).toBe(200);
  expect((await guest(id, 'Друг3')).status).toBe(200);
  const over = await guest(id, 'Лишний');
  expect([over.status, await over.json()]).toEqual([409, { error: 'guest_limit' }]);
  expect((await invite(id, w.player, 'Лишний')).status).toBe(409);
  for (let i = 1; i <= 4; i++) expect((await guest(id, `Гость${i}`, w.org)).status).toBe(200);
});

test('a failed Telegram preparation still returns the link', async () => {
  const id = await newEvent();
  w.tg.failNextWith = new Error('inline mode is off');
  const created = (await (await invite(id)).json()) as InviteCreatedDto;
  expect(created.preparedMessageId).toBeNull();
  expect(created.link).toContain('startapp=i');
});

test('resending a pending invite prepares a new message with the same link', async () => {
  const id = await newEvent();
  const created = (await (await invite(id)).json()) as InviteCreatedDto;
  const r = await apiRequest(`/api/signups/${created.signupId}/invite-message`, { method: 'POST', as: w.player });
  expect(await r.json()).toMatchObject({ link: created.link, preparedMessageId: 'prepared-2' });
  expect((await apiRequest(`/api/signups/${created.signupId}/invite-message`, { method: 'POST', as: w.org })).status).toBe(200);
  const other = await apiRequest(`/api/signups/${created.signupId}/invite-message`, { method: 'POST', as: w.admin });
  expect(other.status).toBe(200);
  w.clock.now += 10 * 60_000;
  const late = await apiRequest(`/api/signups/${created.signupId}/invite-message`, { method: 'POST', as: w.player });
  expect([late.status, await late.json()]).toEqual([409, { error: 'invite_expired' }]);
});

test('a player cannot resend someone else\'s invite', async () => {
  const id = await newEvent();
  const created = (await (await invite(id, w.org)).json()) as InviteCreatedDto;
  expect((await apiRequest(`/api/signups/${created.signupId}/invite-message`, { method: 'POST', as: w.player })).status).toBe(403);
});

test('claim errors explain themselves and notify turns notifications on', async () => {
  const id = await newEvent();
  const created = (await (await invite(id)).json()) as InviteCreatedDto;
  const token = tokenOf(created.link);
  const own = await apiRequest(`/api/invites/${token}/claim`, { method: 'POST', as: w.player, body: { notify: false } });
  expect([own.status, await own.json()]).toEqual([409, { error: 'own_invite', eventId: id }]);
  const ok = await apiRequest(`/api/invites/${token}/claim`, { method: 'POST', as: friend, body: { notify: true } });
  expect(ok.status).toBe(200);
  expect((await db().select().from(users).where(eq(users.tgId, friend.id)))[0].notificationsEnabled).toBe(true);
  expect((await apiRequest('/api/invites/nope', { as: friend })).status).toBe(404);
});

test('the fourth friend of a player is refused', async () => {
  const id = await newEvent();
  for (const n of ['А', 'Б', 'В']) expect((await invite(id, w.player, n)).status).toBe(200);
  const r = await invite(id, w.player, 'Г');
  expect([r.status, await r.json()]).toEqual([409, { error: 'guest_limit' }]);
});
