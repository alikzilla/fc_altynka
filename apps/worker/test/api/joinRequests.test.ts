import { eq } from 'drizzle-orm';
import type { EventDetailDto, InviteCreatedDto, NotificationsDto } from '@altynka/core';
import { communities, events, joinRequests, memberships, users } from '../../src/db/schema';
import { TgRejected } from '../../src/telegram/client';
import { apiRequest, db } from '../helpers';
import { setupApiWorld, teardownApiWorld, type ApiWorld } from './setup';

let w: ApiWorld;
let eventId: number;
const friend = { id: 3001, first_name: 'Ержан' };

beforeEach(async () => {
  w = await setupApiWorld();
  const r = await apiRequest('/api/events', { method: 'POST', as: w.org, body: { date: '2026-11-07', communityId: w.communityId } });
  eventId = ((await r.json()) as { id: number }).id;
  const created = (await (await apiRequest(`/api/events/${eventId}/invites`, { method: 'POST', as: w.player, body: { name: 'Ержан' } })).json()) as InviteCreatedDto;
  await apiRequest(`/api/invites/${/startapp=i(.+)$/.exec(created.link)![1]}/claim`, { method: 'POST', as: friend, body: { notify: true } });
  await db().update(communities).set({ canInvite: true }).where(eq(communities.id, w.communityId));
});
afterEach(teardownApiWorld);

const open = () => apiRequest(`/api/events/${eventId}/join-request`, { method: 'POST', as: friend });
const kickoff = async () => {
  await db().update(events).set({ status: 'scheduled', startTime: '10:00', durationHours: 2 }).where(eq(events.id, eventId));
  w.clock.now = Date.parse('2026-11-07T05:30:00Z');
};
async function pending(): Promise<number> {
  await kickoff();
  expect((await open()).status).toBe(200);
  const [r] = await db().select().from(joinRequests);
  await db().update(joinRequests).set({ status: 'pending', requestedAt: w.clock.now }).where(eq(joinRequests.id, r.id));
  return r.id;
}

test('a guest opens a request after kickoff only, and only when the bot may add members', async () => {
  const early = await open();
  expect([early.status, await early.json()]).toEqual([409, { error: 'not_started' }]);
  await kickoff();
  await db().update(communities).set({ canInvite: false }).where(eq(communities.id, w.communityId));
  expect(await (await open()).json()).toEqual({ error: 'no_rights' });
  await db().update(communities).set({ canInvite: true }).where(eq(communities.id, w.communityId));
  const r = await open();
  expect(await r.json()).toEqual({ link: 'https://t.me/+join-1' });
  expect(await (await open()).json()).toEqual({ link: 'https://t.me/+join-1' });
  expect(w.tg.joinLinks).toEqual([{ chatId: -100500, name: 'Гости ФК Алтынка' }]);
  const detail = (await (await apiRequest(`/api/events/${eventId}`, { as: friend })).json()) as EventDetailDto;
  expect(detail.guest).toEqual({ joinRequest: 'opened', canInvite: true });
  expect((await apiRequest(`/api/events/${eventId}/join-request`, { method: 'POST', as: w.player })).status).toBe(404);
});

test('an organizer approves: Telegram approves, membership exists, the guest gets a message', async () => {
  const id = await pending();
  await db().update(users).set({ pmAvailable: true }).where(eq(users.tgId, friend.id));
  const tasks = (await (await apiRequest('/api/notifications', { as: w.org })).json()) as NotificationsDto;
  expect(tasks.tasks.find(t => t.kind === 'join_request')).toMatchObject({ requestId: id, name: 'Ержан', community: { id: w.communityId } });
  const playerTasks = (await (await apiRequest('/api/notifications', { as: w.player })).json()) as NotificationsDto;
  expect(playerTasks.tasks.some(t => t.kind === 'join_request')).toBe(false);
  expect((await apiRequest(`/api/join-requests/${id}/approve`, { method: 'POST', as: w.org })).status).toBe(200);
  expect(w.tg.approved).toEqual([{ chatId: -100500, tgUserId: friend.id }]);
  const ms = await db().select().from(memberships).where(eq(memberships.communityId, w.communityId));
  expect(ms.some(m => m.active && m.userId !== w.orgUserId && m.userId !== w.playerUserId && m.checkedAt === w.clock.now)).toBe(true);
  expect((await db().select().from(joinRequests))[0]).toMatchObject({ status: 'approved', decidedBy: w.orgUserId });
  expect(w.tg.sent.filter(m => m.chatId === friend.id).map(m => m.html)).toEqual([expect.stringContaining('Тебя приняли в Футбол')]);
  expect((await apiRequest(`/api/join-requests/${id}/approve`, { method: 'POST', as: w.org })).status).toBe(409);
});

test('decline sends nothing and the guest sees it', async () => {
  const id = await pending();
  expect((await apiRequest(`/api/join-requests/${id}/decline`, { method: 'POST', as: w.org })).status).toBe(200);
  expect(w.tg.declined).toEqual([{ chatId: -100500, tgUserId: friend.id }]);
  expect(w.tg.sent.filter(m => m.chatId === friend.id)).toEqual([]);
  const detail = (await (await apiRequest(`/api/events/${eventId}`, { as: friend })).json()) as EventDetailDto;
  expect(detail.guest?.joinRequest).toBe('declined');
});

test('a player cannot decide; an outsider does not see the request', async () => {
  const id = await pending();
  expect((await apiRequest(`/api/join-requests/${id}/approve`, { method: 'POST', as: w.player })).status).toBe(403);
  expect((await apiRequest(`/api/join-requests/${id}/approve`, { method: 'POST', as: { id: 3009, first_name: 'Чужой' } })).status).toBe(404);
});

test('already handled in Telegram: approved when the person is in the group, otherwise cancelled', async () => {
  const id = await pending();
  w.tg.failNextWith = new TgRejected('HIDE_REQUESTER_MISSING');
  w.tg.members.add(friend.id);
  expect((await apiRequest(`/api/join-requests/${id}/approve`, { method: 'POST', as: w.org })).status).toBe(200);
  expect((await db().select().from(joinRequests))[0].status).toBe('approved');
  await db().update(joinRequests).set({ status: 'pending' }).where(eq(joinRequests.id, id));
  w.tg.members.delete(friend.id);
  w.tg.failNextWith = new TgRejected('HIDE_REQUESTER_MISSING');
  expect((await apiRequest(`/api/join-requests/${id}/approve`, { method: 'POST', as: w.org })).status).toBe(200);
  expect((await db().select().from(joinRequests))[0].status).toBe('cancelled');
});
