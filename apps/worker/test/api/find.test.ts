import type { ActivityDto, MatchOpenDto, MeDto, OpenGamesDto, PlayerProfileDto, WantedAdsDto } from '@altynka/core';
import { eq } from 'drizzle-orm';
import { events, matchRequests, signups, users, wantedAds } from '../../src/db/schema';
import { deleteMyData } from '../../src/domain/privacy';
import { apiRequest, db, seedUser } from '../helpers';
import { FakeSync } from '../fakes/fakeSync';
import { setupApiWorld, teardownApiWorld, type ApiWorld } from './setup';

let w: ApiWorld;
const stranger = { id: 3003, first_name: 'Чужой' };
const other = { id: 3004, first_name: 'Другой' };
let strangerId: number;
beforeEach(async () => {
  w = await setupApiWorld();
  strangerId = (await seedUser('Чужой', { tgId: 3003 })).id;
  await seedUser('Другой', { tgId: 3004 });
  await db().update(users).set({ pmAvailable: true, notificationsEnabled: true });
});
afterEach(teardownApiWorld);

type As = { id: number; first_name: string };
const get = async <T>(path: string, as: As) => { const r = await apiRequest(path, { as }); return { status: r.status, body: await r.json() as T }; };
const send = (method: string, path: string, as: As, body?: unknown) => apiRequest(path, { method, as, body });

async function openMatch(spots = 1) {
  await send('PUT', `/api/communities/${w.communityId}/city`, w.org, { city: 'Алматы' });
  const created = await send('POST', '/api/events', w.org, { date: '2026-11-14', communityId: w.communityId });
  const { id } = await created.json() as { id: number };
  const r = await send('PUT', `/api/events/${id}/open`, w.org, { spots });
  expect(r.status).toBe(200);
  return id;
}

test('city: mine and the team’s, only organizers set the team city', async () => {
  expect((await send('PUT', '/api/find/city', stranger, { city: 'Алматы' })).status).toBe(200);
  expect((await send('PUT', '/api/find/city', stranger, { city: 'Москва' })).status).toBe(400);
  expect((await send('PUT', `/api/communities/${w.communityId}/city`, w.player, { city: 'Астана' })).status).toBe(403);
  expect((await send('PUT', `/api/communities/${w.communityId}/city`, w.org, { city: 'Астана' })).status).toBe(200);
  const me = (await get<MeDto>('/api/me', w.org)).body;
  expect(me.find).toEqual({ city: null, teams: [{ id: w.communityId, title: 'Футбол', city: 'Астана' }] });
  expect((await get<MeDto>('/api/me', stranger)).body.find?.city).toBe('Алматы');
});

test('an open match shows up for strangers in its city; a request becomes a guest signup', async () => {
  const eventId = await openMatch(1);
  expect((await send('PUT', `/api/events/${eventId}/open`, w.player, { spots: 2 })).status).toBe(403);
  await send('PUT', '/api/find/city', stranger, { city: 'Алматы' });
  const games = (await get<OpenGamesDto>('/api/find/games', stranger)).body;
  expect(games.city).toBe('Алматы');
  expect(games.games).toEqual([expect.objectContaining({ eventId, spots: 1, member: false, myRequest: null, community: { id: w.communityId, title: 'Футбол', city: 'Алматы' } })]);
  expect((await get<OpenGamesDto>('/api/find/games?city=Астана', stranger)).body.games).toEqual([]);
  expect((await get<OpenGamesDto>('/api/find/games?city=all', stranger)).body.games).toHaveLength(1);
  // Участник группы не подаёт заявку.
  expect((await send('POST', `/api/find/games/${eventId}/request`, w.player)).status).toBe(409);
  expect((await send('POST', `/api/find/games/${eventId}/request`, stranger)).status).toBe(200);
  expect(w.tg.sent.filter(m => m.chatId === 2001).map(m => m.html)).toEqual([expect.stringContaining('хочет сыграть')]);
  expect((await get<ActivityDto>('/api/activity', w.org)).body.items[0]).toMatchObject({ kind: 'request', target: { kind: 'event', id: eventId } });
  // Организатор видит профиль заявителя, хотя тот закрыт.
  expect((await get<PlayerProfileDto>(`/api/players/${strangerId}`, w.org)).status).toBe(200);
  expect((await get<PlayerProfileDto>(`/api/players/${strangerId}`, w.player)).status).toBe(200);
  const open = (await get<MatchOpenDto>(`/api/events/${eventId}/requests`, w.org)).body;
  expect(open).toMatchObject({ openSpots: 1, taken: 0, requests: [{ status: 'pending', user: { name: 'Чужой' } }] });
  expect((await get(`/api/events/${eventId}/requests`, w.player)).status).toBe(403);
  const decided = await send('POST', `/api/events/${eventId}/requests/${open.requests[0].id}`, w.org, { approve: true });
  expect((await decided.json() as MatchOpenDto).taken).toBe(1);
  const [signup] = await db().select().from(signups).where(eq(signups.userId, strangerId));
  expect(signup).toMatchObject({ eventId, invitedBy: w.orgUserId, leftAt: null });
  expect(w.tg.sent.filter(m => m.chatId === 3003).at(-1)?.html).toContain('Тебя взяли на матч');
  // Гость видит свой матч, мест больше нет, другой заявку не подаст.
  expect((await get(`/api/events/${eventId}`, stranger)).status).toBe(200);
  expect((await get<OpenGamesDto>('/api/find/games?city=all', other)).body.games).toEqual([]);
  expect((await send('POST', `/api/find/games/${eventId}/request`, other)).status).toBe(404);
});

test('approving past the free spots is refused; closing the match declines pending requests', async () => {
  const eventId = await openMatch(1);
  await send('POST', `/api/find/games/${eventId}/request`, stranger);
  await send('POST', `/api/find/games/${eventId}/request`, other);
  const { requests } = (await get<MatchOpenDto>(`/api/events/${eventId}/requests`, w.org)).body;
  await send('POST', `/api/events/${eventId}/requests/${requests[0].id}`, w.org, { approve: true });
  expect((await send('POST', `/api/events/${eventId}/requests/${requests[1].id}`, w.org, { approve: true })).status).toBe(409);
  await send('PUT', `/api/events/${eventId}/open`, w.org, { spots: null });
  expect((await db().select().from(matchRequests).where(eq(matchRequests.id, requests[1].id)))[0].status).toBe('declined');
  expect((await db().select().from(events).where(eq(events.id, eventId)))[0].openSpots).toBeNull();
});

test('wanted ads: post, list by city, respond once, the author sees the contact and the profile', async () => {
  expect((await send('POST', '/api/find/ads', w.player, { kind: 'team', city: 'Алматы', position: 'goalkeeper', text: 'Ищем вратаря', communityId: w.communityId })).status).toBe(403);
  const ad = await send('POST', '/api/find/ads', w.org, { kind: 'team', city: 'Алматы', position: 'goalkeeper', text: '  Ищем вратаря на субботу  ', communityId: w.communityId });
  expect(ad.status).toBe(201);
  const { id } = await ad.json() as { id: number };
  const list = (await get<WantedAdsDto>('/api/find/ads?city=Алматы', stranger)).body.ads;
  expect(list).toEqual([expect.objectContaining({ id, kind: 'team', text: 'Ищем вратаря на субботу', team: { id: w.communityId, title: 'Футбол' }, mine: false, responded: false, responses: 0 })]);
  expect((await get<WantedAdsDto>('/api/find/ads?city=Астана', stranger)).body.ads).toEqual([]);
  expect((await get(`/api/players/${strangerId}`, w.org)).status).toBe(404);
  // Username приходит из Telegram вместе с initData.
  expect((await send('POST', `/api/find/ads/${id}/respond`, { ...stranger, username: 'chuzhoy_tg' } as As)).status).toBe(200);
  expect((await send('POST', `/api/find/ads/${id}/respond`, stranger)).status).toBe(409);
  expect((await send('POST', `/api/find/ads/${id}/respond`, w.org)).status).toBe(409);
  expect(w.tg.sent.filter(m => m.chatId === 2001).at(-1)?.html).toContain('@chuzhoy_tg');
  expect((await get(`/api/players/${strangerId}`, w.org)).status).toBe(200);
  expect((await get<WantedAdsDto>('/api/find/ads?city=Алматы', w.org)).body.ads[0]).toMatchObject({ mine: true, responses: 1 });
  expect((await get<ActivityDto>('/api/activity', w.org)).body.items[0]).toMatchObject({ kind: 'response', target: { kind: 'user', id: strangerId } });
  // Свои — сверху и в любом городе; закрыл — пропало.
  expect((await send('DELETE', `/api/find/ads/${id}`, stranger)).status).toBe(404);
  expect((await send('DELETE', `/api/find/ads/${id}`, w.org)).status).toBe(200);
  expect((await get<WantedAdsDto>('/api/find/ads?city=Алматы', stranger)).body.ads).toEqual([]);
});

test('three live ads at most; blocked authors are hidden', async () => {
  for (let i = 0; i < 3; i++) expect((await send('POST', '/api/find/ads', stranger, { kind: 'player', city: 'Алматы', position: null, text: `Ищу команду ${i}` })).status).toBe(201);
  expect((await send('POST', '/api/find/ads', stranger, { kind: 'player', city: 'Алматы', position: null, text: 'ещё' })).status).toBe(429);
  expect((await get<WantedAdsDto>('/api/find/ads?city=Алматы', w.player)).body.ads).toHaveLength(3);
  await send('PUT', `/api/blocks/${strangerId}`, w.player);
  expect((await get<WantedAdsDto>('/api/find/ads?city=Алматы', w.player)).body.ads).toEqual([]);
});

test('«Удалить мои данные» closes ads and removes responses and requests', async () => {
  const eventId = await openMatch(2);
  await send('POST', `/api/find/games/${eventId}/request`, stranger);
  await send('POST', '/api/find/ads', stranger, { kind: 'player', city: 'Алматы', position: null, text: 'Ищу команду' });
  await deleteMyData({ db: db(), now: w.clock.now, sync: new FakeSync() }, strangerId);
  expect((await db().select().from(wantedAds))[0]).toMatchObject({ authorUserId: null, text: '', closedAt: w.clock.now });
  expect(await db().select().from(matchRequests)).toEqual([]);
});
