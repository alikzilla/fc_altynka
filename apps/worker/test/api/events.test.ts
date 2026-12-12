import type { EventDetailDto, EventsListDto } from '@altynka/core';
import { apiRequest, setMemberProfile } from '../helpers';
import { setupApiWorld, teardownApiWorld, type ApiWorld } from './setup';

let w: ApiWorld;
beforeEach(async () => { w = await setupApiWorld(); });
afterEach(teardownApiWorld);

async function newEvent(): Promise<number> {
  const r = await apiRequest('/api/events', { method: 'POST', as: w.org, body: { date: '2026-11-07', communityId: w.communityId } });
  expect(r.status).toBe(200);
  return ((await r.json()) as { id: number }).id;
}

test('organizer creates event and it requests a sync', async () => {
  const id = await newEvent();
  expect(w.sync.calls.at(-1)).toEqual({ eventId: id, req: { parts: ['event'], notices: [{ kind: 'announced' }] } });
  const list = (await (await apiRequest('/api/events', { as: w.player })).json()) as EventsListDto;
  expect(list.active.map(e => e.id)).toEqual([id]);
  expect(list.active[0]).toMatchObject({ date: '2026-11-07', status: 'collecting', limit: 10, mainCount: 0, my: null });
});

test('player cannot create events or schedule', async () => {
  expect((await apiRequest('/api/events', { method: 'POST', as: w.player, body: { date: '2026-11-07', communityId: w.communityId } })).status).toBe(403);
  const id = await newEvent();
  const r = await apiRequest(`/api/events/${id}/schedule`, { method: 'POST', as: w.player, body: { startTime: '21:00', durationHours: 2 } });
  expect(r.status).toBe(403);
});

test('organizer moves a match to another day; players cannot, past days are refused', async () => {
  const id = await newEvent();
  const post = (as: typeof w.org, date: unknown) => apiRequest(`/api/events/${id}/date`, { method: 'POST', as, body: { date } });
  expect((await post(w.player, '2026-11-08')).status).toBe(403);
  expect((await post(w.org, '2026-11-06')).status).toBe(400);
  expect((await post(w.org, '8 ноября')).status).toBe(400);
  const r = await post(w.org, '2026-11-08');
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ kind: 'ok' });
  expect(((await (await apiRequest(`/api/events/${id}`, { as: w.player })).json()) as EventDetailDto).date).toBe('2026-11-08');
  await apiRequest(`/api/events/${id}/cancel`, { method: 'POST', as: w.org });
  const closed = await post(w.org, '2026-11-09');
  expect([closed.status, await closed.json()]).toEqual([409, { error: 'closed' }]);
  expect((await apiRequest('/api/events/999999/date', { method: 'POST', as: w.org, body: { date: '2026-11-08' } })).status).toBe(404);
});

test('player gets no levels in event detail, organizer does', async () => {
  const id = await newEvent();
  await apiRequest(`/api/events/${id}/join`, { method: 'POST', as: w.player });
  await apiRequest(`/api/events/${id}/guests`, { method: 'POST', as: w.player, body: { name: 'Ержан' } });
  const asPlayer = (await (await apiRequest(`/api/events/${id}`, { as: w.player })).json()) as EventDetailDto;
  expect(asPlayer.main).toHaveLength(2);
  for (const s of asPlayer.main) expect(s).not.toHaveProperty('level');
  expect(asPlayer.my).toBe('main');
  expect(asPlayer.main[1]).toMatchObject({ name: 'Ержан', guestOfName: 'Игрок', invitedByUserId: w.playerUserId });
  const asOrg = (await (await apiRequest(`/api/events/${id}`, { as: w.org })).json()) as EventDetailDto;
  expect(asOrg.main.map(s => s.level)).toEqual([5, 5]);
  expect(asOrg.teams).toBeNull();
  expect(asOrg.bill).toBeNull();
});

test('organizer sees saved Kaspi numbers of participants (bill receiver), player does not', async () => {
  const id = await newEvent();
  await setMemberProfile(w.playerUserId, { kaspiPhone: '+77071234567' });
  await apiRequest(`/api/events/${id}/join`, { method: 'POST', as: w.player });
  await apiRequest(`/api/events/${id}/join`, { method: 'POST', as: w.org });
  await apiRequest(`/api/events/${id}/guests`, { method: 'POST', as: w.player, body: { name: 'Ержан' } });
  const asPlayer = (await (await apiRequest(`/api/events/${id}`, { as: w.player })).json()) as EventDetailDto;
  for (const s of asPlayer.main) expect(s).not.toHaveProperty('kaspiPhone');
  const asOrg = (await (await apiRequest(`/api/events/${id}`, { as: w.org })).json()) as EventDetailDto;
  expect(asOrg.main.map(s => [s.name, s.kaspiPhone])).toEqual([['Игрок', '+77071234567'], ['Орг', null], ['Ержан', undefined]]);
});

test('join returns the queue position; unknown event is 404', async () => {
  const id = await newEvent();
  const r = await apiRequest(`/api/events/${id}/join`, { method: 'POST', as: w.player });
  expect(await r.json()).toEqual({ kind: 'main', position: 1, restored: false });
  expect((await apiRequest('/api/events/9999', { as: w.player })).status).toBe(404);
  expect((await apiRequest('/api/events/9999/join', { method: 'POST', as: w.player })).status).toBe(404);
});

test('schedule validates time and duration', async () => {
  const id = await newEvent();
  const post = (body: unknown) => apiRequest(`/api/events/${id}/schedule`, { method: 'POST', as: w.org, body });
  expect((await post({ startTime: '25:00', durationHours: 2 })).status).toBe(400);
  expect((await post({ startTime: '21:00', durationHours: 3 })).status).toBe(400);
  const past = await post({ startTime: '09:00', durationHours: 1 });
  expect([past.status, await past.json()]).toEqual([409, { error: 'past_start' }]);
  expect((await post({ startTime: '21:00', durationHours: 2, place: '  Шанырак ' })).status).toBe(200);
  const d = (await (await apiRequest(`/api/events/${id}`, { as: w.org })).json()) as EventDetailDto;
  expect(d).toMatchObject({ status: 'scheduled', startTime: '21:00', durationHours: 2, place: 'Шанырак', limit: 15 });
});

test('the format sets the squad size independently of the duration', async () => {
  const id = await newEvent();
  const post = (body: unknown) => apiRequest(`/api/events/${id}/schedule`, { method: 'POST', as: w.org, body });
  const limit = async () => ((await (await apiRequest(`/api/events/${id}`, { as: w.org })).json()) as EventDetailDto).limit;
  for (const bad of [11, 0, 20, '12']) expect((await post({ startTime: '21:00', durationHours: 2, limit: bad })).status).toBe(400);
  expect((await post({ startTime: '21:00', durationHours: 2, limit: 12 })).status).toBe(200);
  expect(await limit()).toBe(12);
  // Меняется только формат: время и поле те же, но основа пересчитывается.
  expect((await post({ startTime: '21:00', durationHours: 2, limit: 18 })).status).toBe(200);
  expect(await limit()).toBe(18);
  expect((await post({ startTime: '21:00', durationHours: 1 })).status).toBe(200);
  expect(await limit()).toBe(10);
});

test('guest name is trimmed and length-checked', async () => {
  const id = await newEvent();
  const post = (name: string) => apiRequest(`/api/events/${id}/guests`, { method: 'POST', as: w.player, body: { name } });
  expect((await post('   ')).status).toBe(400);
  expect((await post('x'.repeat(25))).status).toBe(400);
  expect((await post('  Ержан ')).status).toBe(200);
});

test('signup removal permissions map to HTTP codes', async () => {
  const id = await newEvent();
  await apiRequest(`/api/events/${id}/join`, { method: 'POST', as: w.org });
  const d = (await (await apiRequest(`/api/events/${id}`, { as: w.org })).json()) as EventDetailDto;
  const sid = d.main[0].id;
  expect((await apiRequest(`/api/signups/${sid}`, { method: 'DELETE', as: w.player })).status).toBe(403);
  expect((await apiRequest(`/api/signups/${sid}`, { method: 'DELETE', as: w.org })).status).toBe(200);
  expect((await apiRequest(`/api/signups/${sid}`, { method: 'DELETE', as: w.org })).status).toBe(404);
});

test('cancel by organizer, then join is 409', async () => {
  const id = await newEvent();
  expect((await apiRequest(`/api/events/${id}/cancel`, { method: 'POST', as: w.org })).status).toBe(200);
  expect((await apiRequest(`/api/events/${id}/join`, { method: 'POST', as: w.player })).status).toBe(409);
  const list = (await (await apiRequest('/api/events', { as: w.player })).json()) as EventsListDto;
  expect(list.active).toHaveLength(0);
  expect(list.past.map(e => e.id)).toEqual([id]);
});

test('adding the same guest again answers 409 guest_exists', async () => {
  const id = await newEvent();
  const add = () => apiRequest(`/api/events/${id}/guests`, { method: 'POST', as: w.player, body: { name: 'Ержан' } });
  expect((await add()).status).toBe(200);
  const again = await add();
  expect(again.status).toBe(409);
  expect(await again.json()).toEqual({ error: 'guest_exists' });
});

test('nobody can pull a reservist into main out of turn', async () => {
  const id = await newEvent();
  await apiRequest(`/api/events/${id}/join`, { method: 'POST', as: w.player });
  const d = (await (await apiRequest(`/api/events/${id}`, { as: w.org })).json()) as EventDetailDto;
  const r = await apiRequest(`/api/signups/${d.main[0].id}/promote`, { method: 'POST', as: w.org });
  expect(r.status).toBe(404);
});
