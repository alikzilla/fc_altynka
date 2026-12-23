import type { DiscoverDto, FeedDto, MeDto, PlayerProfileDto, TeamPageDto } from '@altynka/core';
import { eq } from 'drizzle-orm';
import { communities, feedPosts, follows, memberships, reports, users } from '../../src/db/schema';
import { resolveReport, restoreReport } from '../../src/domain/safety';
import { playerProfile } from '../../src/domain/ratings';
import { apiRequest, db, seedUser } from '../helpers';
import { setupApiWorld, teardownApiWorld, type ApiWorld } from './setup';

let w: ApiWorld;
const stranger = { id: 3003, first_name: 'Чужой' };
let strangerId: number;
beforeEach(async () => {
  w = await setupApiWorld();
  strangerId = (await seedUser('Чужой', { tgId: 3003 })).id;
});
afterEach(teardownApiWorld);

type As = { id: number; first_name: string };
const get = async <T>(path: string, as: As) => { const r = await apiRequest(path, { as }); return { status: r.status, body: await r.json() as T }; };
const send = (method: string, path: string, as: As, body?: unknown) => apiRequest(path, { method, as, body });
const openProfile = (as: As) => send('PATCH', '/api/me', as, { profileVisibility: 'public' });
const openTeam = () => send('PATCH', `/api/communities/${w.communityId}/visibility`, w.admin, { public: true });

/** Пост группы о людях `people`; `null` — пост старше миграции 0031. */
async function post(text: string, people: number[] | null): Promise<number> {
  const created = await send('POST', '/api/events', w.org, { date: '2026-11-07', communityId: w.communityId });
  const { id: eventId } = await created.json() as { id: number };
  const [row] = await db().insert(feedPosts).values({
    communityId: w.communityId, eventId, kind: 'winner', slot: `test-${text}`, variant: 0, text, highlightsJson: '[]',
    userId: null, createdAt: w.clock.now + 1000, peopleJson: people === null ? null : JSON.stringify(people),
  } as never).returning();
  return row.id;
}

test('nothing opens by itself: a stranger sees no profile, no team, nothing in search', async () => {
  expect((await get('/api/players/' + w.playerUserId, stranger)).status).toBe(404);
  expect((await get(`/api/teams/${w.communityId}`, stranger)).status).toBe(404);
  expect((await get<DiscoverDto>('/api/discover?q=Игр', stranger)).body).toEqual({ players: [], teams: [] });
  const me = (await get<MeDto>('/api/me', w.player)).body;
  expect(me.social).toEqual({ profileVisibility: 'groups', moderationHidden: false, teams: [] });
  expect((await get<MeDto>('/api/me', w.admin)).body.social?.teams).toEqual([{ id: w.communityId, title: 'Футбол', public: false, moderationHidden: false }]);
});

test('without the flag a stranger sees no profile even when it is open', async () => {
  await openProfile(w.player);
  expect(await playerProfile(db(), w.playerUserId, strangerId, w.clock.now, false)).toBeNull();
  expect(await playerProfile(db(), w.playerUserId, strangerId, w.clock.now, true)).not.toBeNull();
});

test('an open profile is the same profile sheet without the private parts', async () => {
  expect((await openProfile(w.player)).status).toBe(200);
  // After the player's own request: signed initData without a username would clear it.
  await db().update(users).set({ username: 'igrok_tg' }).where(eq(users.id, w.playerUserId));
  await db().update(memberships).set({ injured: true }).where(eq(memberships.userId, w.playerUserId));
  const seen = await get<PlayerProfileDto>('/api/players/' + w.playerUserId, stranger);
  expect(seen.status).toBe(200);
  expect(seen.body).toMatchObject({ displayName: 'Игрок', telegramUsername: null, injured: false, history: [] });
  expect(seen.body.social).toEqual({ followers: 0, following: false, canFollow: true, stranger: true, openTeams: [] });
  // A teammate still sees what the group sees.
  const peer = (await get<PlayerProfileDto>('/api/players/' + w.playerUserId, w.org)).body;
  expect(peer).toMatchObject({ telegramUsername: 'igrok_tg', injured: true });
  expect(peer.social).toMatchObject({ stranger: false, canFollow: true });
  // Own profile carries no follow block.
  expect((await get<PlayerProfileDto>('/api/players/' + w.playerUserId, w.player)).body.social).toBeUndefined();
});

test('only the Telegram admin of the group opens the team', async () => {
  expect((await send('PATCH', `/api/communities/${w.communityId}/visibility`, w.player, { public: true })).status).toBe(403);
  expect((await send('PATCH', `/api/communities/${w.communityId}/visibility`, w.org, { public: true })).status).toBe(403);
  expect((await send('PATCH', `/api/communities/${w.communityId}/visibility`, stranger, { public: true })).status).toBe(404);
  expect((await openTeam()).status).toBe(200);
  await openProfile(w.player);
  const page = await get<TeamPageDto>(`/api/teams/${w.communityId}`, stranger);
  expect(page.status).toBe(200);
  expect(page.body).toMatchObject({ community: { id: w.communityId, title: 'Футбол' }, member: false, hiddenPlayers: 2, followers: 0 });
  expect(page.body.players.map(p => p.name)).toEqual(['Игрок']);
  expect((await get<TeamPageDto>(`/api/teams/${w.communityId}`, w.org)).body).toMatchObject({ member: true, hiddenPlayers: 0 });
  expect((await get<DiscoverDto>('/api/discover?q=фут', stranger)).body.teams).toEqual([{ id: w.communityId, title: 'Футбол', players: 3, following: false }]);
  expect((await get<DiscoverDto>('/api/discover?q=игрок', stranger)).body.players.map(p => p.name)).toEqual(['Игрок']);
  expect((await get<DiscoverDto>('/api/discover?q=и', stranger)).body).toEqual({ players: [], teams: [] });
});

test('follow only what is open; the following tab hides posts naming closed profiles and guests', async () => {
  expect((await send('PUT', `/api/follows/community/${w.communityId}`, stranger)).status).toBe(404);
  expect((await send('PUT', `/api/follows/user/${w.playerUserId}`, stranger)).status).toBe(404);
  await openTeam();
  expect((await send('PUT', `/api/follows/community/${w.communityId}`, stranger)).status).toBe(200);
  expect((await send('PUT', `/api/follows/user/${strangerId}`, stranger)).status).toBe(404);
  const aboutPlayer = await post('Игрок забил', [w.playerUserId]);
  await post('Гость забил', [0]);
  await post('Старый пост', null);
  const tab = async () => (await get<FeedDto>('/api/feed?tab=following', stranger)).body.posts.map(p => p.text);
  expect(await tab()).not.toContain('Игрок забил');
  await openProfile(w.player);
  expect(await tab()).toContain('Игрок забил');
  expect(await tab()).not.toContain('Гость забил');
  expect(await tab()).not.toContain('Старый пост');
  // A follower outside the group reacts like anyone else.
  expect((await send('PUT', `/api/feed/${aboutPlayer}/reaction`, stranger, { reaction: 'fire' })).status).toBe(200);
  // Closing the profile keeps the follow, but the posts about the player go away.
  await send('PATCH', '/api/me', w.player, { profileVisibility: 'groups' });
  expect(await tab()).not.toContain('Игрок забил');
  expect((await send('PUT', `/api/feed/${aboutPlayer}/reaction`, stranger, { reaction: 'good' })).status).toBe(404);
  // Following a player brings their posts from open teams only.
  await send('DELETE', `/api/follows/community/${w.communityId}`, stranger);
  await openProfile(w.player);
  await send('PUT', `/api/follows/user/${w.playerUserId}`, stranger);
  expect(await tab()).toEqual(['Игрок забил']);
  await send('PATCH', `/api/communities/${w.communityId}/visibility`, w.admin, { public: false });
  expect(await tab()).toEqual([]);
  expect((await get<PlayerProfileDto>('/api/players/' + w.playerUserId, stranger)).body.social).toMatchObject({ followers: 1, following: true });
});

test('a block closes the open profile both ways but changes nothing inside a shared group', async () => {
  await openProfile(w.player);
  await openProfile(stranger);
  await send('PUT', `/api/follows/user/${w.playerUserId}`, stranger);
  expect((await send('PUT', `/api/blocks/${strangerId}`, w.player)).status).toBe(200);
  expect(await db().select().from(follows)).toEqual([]);
  expect((await get('/api/players/' + w.playerUserId, stranger)).status).toBe(404);
  expect((await get('/api/players/' + strangerId, w.player)).status).toBe(404);
  expect((await send('PUT', `/api/follows/user/${w.playerUserId}`, stranger)).status).toBe(404);
  expect((await get<DiscoverDto>('/api/discover?q=Игрок', stranger)).body.players).toEqual([]);
  expect((await get<{ blocked: { userId: number }[] }>('/api/blocks', w.player)).body.blocked.map(b => b.userId)).toEqual([strangerId]);
  // Same group: a block is no reason to break signups, rosters or the profile sheet.
  await send('PUT', `/api/blocks/${w.orgUserId}`, w.player);
  expect((await get('/api/players/' + w.playerUserId, w.org)).status).toBe(200);
  await send('DELETE', `/api/blocks/${strangerId}`, w.player);
  expect((await get('/api/players/' + w.playerUserId, stranger)).status).toBe(200);
});

test('a report reaches the app admin once, at most ten a day, and hiding closes the profile for strangers', async () => {
  await openProfile(w.player);
  const report = (id: number, extra: object = {}) => send('POST', '/api/reports', stranger, { target: 'user', id, reason: 'abuse', comment: 'Грубит <b>', ...extra });
  expect((await report(w.playerUserId)).status).toBe(200);
  expect((await report(w.playerUserId)).status).toBe(200);
  expect(await db().select().from(reports)).toHaveLength(1);
  expect(w.tg.sent).toHaveLength(1);
  expect(w.tg.sent[0].chatId).toBe(1);
  expect(w.tg.sent[0].html).toContain('Причина: Оскорбления');
  expect(w.tg.sent[0].html).toContain('Грубит &lt;b&gt;');
  expect(w.tg.sent[0].keyboard?.inline_keyboard[0].map(b => b.text)).toEqual(['Скрыть', 'Отклонить']);
  expect((await report(strangerId)).status).toBe(404);
  expect((await send('POST', '/api/reports', stranger, { target: 'user', id: w.playerUserId, reason: 'nope' })).status).toBe(400);

  const [saved] = await db().select().from(reports);
  await resolveReport({ db: db(), now: w.clock.now, sync: w.sync }, saved.id, 'hide', w.orgUserId);
  expect((await get('/api/players/' + w.playerUserId, stranger)).status).toBe(404);
  expect((await get('/api/players/' + w.playerUserId, w.org)).status).toBe(200);
  expect((await get<MeDto>('/api/me', w.player)).body.social).toMatchObject({ profileVisibility: 'public', moderationHidden: true });
  expect((await openProfile(w.player)).status).toBe(409);
  await restoreReport({ db: db(), now: w.clock.now, sync: w.sync }, saved.id);
  expect((await get('/api/players/' + w.playerUserId, stranger)).status).toBe(200);

  // Ten a day; a report with «block» also blocks.
  for (let i = 0; i < 9; i++) {
    const u = await seedUser(`Спамер ${i}`);
    expect((await report(u.id)).status).toBe(200);
  }
  const last = await seedUser('Последний');
  expect((await report(last.id, { block: true })).status).toBe(429);
  expect((await get<{ blocked: { userId: number }[] }>('/api/blocks', stranger)).body.blocked.map(b => b.userId)).toEqual([last.id]);
});

test('hiding a reported team or post', async () => {
  await openTeam();
  const postId = await post('Пост', []);
  await send('POST', '/api/reports', stranger, { target: 'community', id: w.communityId, reason: 'spam' });
  await send('POST', '/api/reports', stranger, { target: 'post', id: postId, reason: 'other' });
  const [team, onPost] = await db().select().from(reports).orderBy(reports.id);
  expect(onPost).toMatchObject({ targetKind: 'post', targetSlot: 'test-Пост' });
  const d = { db: db(), now: w.clock.now, sync: w.sync };
  await resolveReport(d, onPost.id, 'hide', w.orgUserId);
  expect((await get<FeedDto>('/api/feed', w.player)).body.posts.map(p => p.text)).not.toContain('Пост');
  await resolveReport(d, team.id, 'hide', w.orgUserId);
  expect((await db().select().from(communities))[0]).toMatchObject({ public: true, moderationHidden: true });
  expect((await get(`/api/teams/${w.communityId}`, stranger)).status).toBe(404);
  expect((await openTeam()).status).toBe(409);
});

test('suggestions before typing: open teams and players outside my groups, minus what I already follow', async () => {
  expect((await get<DiscoverDto>('/api/discover/suggestions', stranger)).body).toEqual({ players: [], teams: [] });
  await openTeam();
  await openProfile(w.player);
  const fresh = (await get<DiscoverDto>('/api/discover/suggestions', stranger)).body;
  expect(fresh.teams.map(t => t.title)).toEqual(['Футбол']);
  expect(fresh.players.map(p => p.name)).toEqual(['Игрок']);
  // A member is not offered their own team or teammates: those are already in «Игроки».
  expect((await get<DiscoverDto>('/api/discover/suggestions', w.org)).body).toEqual({ players: [], teams: [] });

  await send('PUT', `/api/follows/community/${w.communityId}`, stranger);
  await send('PUT', `/api/follows/user/${w.playerUserId}`, stranger);
  expect((await get<DiscoverDto>('/api/discover/suggestions', stranger)).body).toEqual({ players: [], teams: [] });
  const mine = (await get<DiscoverDto>('/api/follows', stranger)).body;
  expect(mine.teams).toEqual([{ id: w.communityId, title: 'Футбол', players: 3, following: true }]);
  expect(mine.players.map(p => [p.name, p.following])).toEqual([['Игрок', true]]);

  // A profile closed again drops out of the list but the follow is kept.
  await send('PATCH', '/api/me', w.player, { profileVisibility: 'groups' });
  expect((await get<DiscoverDto>('/api/follows', stranger)).body.players).toEqual([]);
  expect(await db().select().from(follows).where(eq(follows.targetKind, 'user'))).toHaveLength(1);
});
