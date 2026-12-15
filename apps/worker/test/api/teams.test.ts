import type { EventDetailDto } from '@altynka/core';
import { apiRequest } from '../helpers';
import { setupApiWorld, teardownApiWorld, type ApiWorld } from './setup';

let w: ApiWorld;
beforeEach(async () => { w = await setupApiWorld(); });
afterEach(teardownApiWorld);

test('organizer saves and publishes teams; player cannot', async () => {
  const { id } = (await (await apiRequest('/api/events', { method: 'POST', as: w.org, body: { date: '2026-11-07', communityId: w.communityId } })).json()) as { id: number };
  await apiRequest(`/api/events/${id}/join`, { method: 'POST', as: w.org });
  await apiRequest(`/api/events/${id}/join`, { method: 'POST', as: w.player });
  const d = (await (await apiRequest(`/api/events/${id}`, { as: w.org })).json()) as EventDetailDto;
  const body = { teamCount: 2, teams: [[d.main[0].id], [d.main[1].id]], guestLevels: {} };
  expect((await apiRequest(`/api/events/${id}/teams`, { method: 'PUT', as: w.player, body })).status).toBe(403);
  expect((await apiRequest(`/api/events/${id}/teams`, { method: 'PUT', as: w.org, body: { ...body, teams: [[d.main[0].id], []] } })).status).toBe(400);
  expect((await apiRequest(`/api/events/${id}/teams`, { method: 'PUT', as: w.org, body })).status).toBe(200);
  expect((await apiRequest(`/api/events/${id}/teams/publish`, { method: 'POST', as: w.org })).status).toBe(200);
  const after = (await (await apiRequest(`/api/events/${id}`, { as: w.player })).json()) as EventDetailDto;
  expect(after.teams).toMatchObject({ teamCount: 2, teams: body.teams, stale: false });
  expect(after.teams!.publishedAt).toEqual(expect.any(Number));
});

test('uniform colors are validated, scoped and restricted to the organizer', async () => {
  const { id } = await (await apiRequest('/api/events', { method: 'POST', as: w.org, body: { date: '2026-11-07', communityId: w.communityId } })).json() as { id: number };
  await apiRequest(`/api/events/${id}/join`, { method: 'POST', as: w.org });
  await apiRequest(`/api/events/${id}/join`, { method: 'POST', as: w.player });
  const detail = await (await apiRequest(`/api/events/${id}`, { as: w.org })).json() as EventDetailDto;
  await apiRequest(`/api/events/${id}/teams`, { method: 'PUT', as: w.org, body: { teamCount: 2, teams: detail.main.map(p => [p.id]), guestLevels: {} } });
  const path = `/api/events/${id}/teams/colors`;
  const body = { colors: ['green', 'white'], expectedRevision: 0 };
  expect((await apiRequest(path, { method: 'PATCH', as: w.player, body })).status).toBe(403);
  expect((await apiRequest(path, { method: 'PATCH', as: w.org, body: { ...body, colors: ['purple', 'red'] } })).status).toBe(400);
  expect((await apiRequest(path, { method: 'PATCH', as: w.org, body: { ...body, colors: ['red', 'red'] } })).status).toBe(400);
  expect((await apiRequest(path, { method: 'PATCH', as: w.org, body })).status).toBe(200);
  expect((await apiRequest(path, { method: 'PATCH', as: w.org, body })).status).toBe(409);
  expect((await (await apiRequest(`/api/events/${id}`, { as: w.player })).json() as EventDetailDto).teams).toMatchObject({ colors: ['green', 'white'], colorsRevision: 1 });
});

test('team chemistry is for the organizer of that group only', async () => {
  const { id } = (await (await apiRequest('/api/events', { method: 'POST', as: w.org, body: { date: '2026-11-07', communityId: w.communityId } })).json()) as { id: number };
  await apiRequest(`/api/events/${id}/join`, { method: 'POST', as: w.org });
  expect((await apiRequest(`/api/events/${id}/teams/chemistry`, { as: w.player })).status).toBe(403);
  const res = await apiRequest(`/api/events/${id}/teams/chemistry`, { as: w.org });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ pairs: [] });
  expect((await apiRequest(`/api/events/999999/teams/chemistry`, { as: w.org })).status).toBe(404);
});
