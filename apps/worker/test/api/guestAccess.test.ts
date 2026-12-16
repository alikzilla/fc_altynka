import type { EventDetailDto, InviteCreatedDto, MeDto } from '@altynka/core';
import { apiRequest } from '../helpers';
import { setupApiWorld, teardownApiWorld, type ApiWorld } from './setup';

let w: ApiWorld;
beforeEach(async () => { w = await setupApiWorld(); });
afterEach(teardownApiWorld);

const friend = { id: 3001, first_name: 'Ержан' };
const outsider = { id: 3002, first_name: 'Чужой' };

async function newEvent(): Promise<number> {
  const r = await apiRequest('/api/events', { method: 'POST', as: w.org, body: { date: '2026-11-07', communityId: w.communityId } });
  return ((await r.json()) as { id: number }).id;
}
async function guestOf(id: number) {
  const created = (await (await apiRequest(`/api/events/${id}/invites`, { method: 'POST', as: w.player, body: { name: 'Ержан' } })).json()) as InviteCreatedDto;
  const token = /startapp=i(.+)$/.exec(created.link)![1];
  expect((await apiRequest(`/api/invites/${token}/claim`, { method: 'POST', as: friend, body: { notify: false } })).status).toBe(200);
}

test('a guest sees their match and nothing else of the group', async () => {
  const id = await newEvent();
  const other = await newEvent();
  await guestOf(id);
  const r = await apiRequest(`/api/events/${id}`, { as: friend });
  expect(r.status).toBe(200);
  const detail = (await r.json()) as EventDetailDto;
  expect(detail).toMatchObject({ viewerRole: 'player', my: 'main', guest: { joinRequest: 'none', canInvite: false } });
  expect((await apiRequest(`/api/events/${id}/games`, { as: friend })).status).toBe(200);
  expect((await apiRequest(`/api/events/${other}`, { as: friend })).status).toBe(404);
  expect((await apiRequest(`/api/events/${id}/teams`, { method: 'PUT', as: friend, body: { teams: [] } })).status).toBe(404);
  expect((await apiRequest(`/api/events/${id}/members`, { as: friend })).status).toBe(404);
  expect((await apiRequest(`/api/events/${id}/invites`, { method: 'POST', as: friend, body: { name: 'Ещё' } })).status).toBe(404);
  expect((await apiRequest(`/api/members?communityId=${w.communityId}`, { as: friend })).status).toBe(403);
  const asPlayer = (await (await apiRequest(`/api/events/${id}`, { as: w.player })).json()) as EventDetailDto;
  expect(asPlayer.guest).toBeUndefined();
});

test('a guest can leave and the place is freed', async () => {
  const id = await newEvent();
  await guestOf(id);
  expect((await apiRequest(`/api/events/${id}/leave`, { method: 'POST', as: friend })).status).toBe(200);
  const detail = (await (await apiRequest(`/api/events/${id}`, { as: w.player })).json()) as EventDetailDto;
  expect(detail.main).toHaveLength(0);
});

test('/me lists guest matches for a person without groups', async () => {
  const id = await newEvent();
  await guestOf(id);
  const me = (await (await apiRequest('/api/me', { as: friend })).json()) as MeDto;
  expect(me.communities).toEqual([]);
  expect(me.guestMatches).toEqual([{ eventId: id, date: '2026-11-07', startTime: null, status: 'collecting', community: { id: w.communityId, title: 'Футбол' } }]);
  const member = (await (await apiRequest('/api/me', { as: w.player })).json()) as MeDto;
  expect(member.guestMatches).toEqual([]);
});

test('an outsider with a forwarded button still gets 404', async () => {
  const id = await newEvent();
  await guestOf(id);
  expect((await apiRequest(`/api/events/${id}`, { as: outsider })).status).toBe(404);
});
