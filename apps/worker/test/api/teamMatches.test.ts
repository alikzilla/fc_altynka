import type { ActivityDto, EventDetailDto, LeagueDto, TeamLeagueDto, TeamMatchesDto } from '@altynka/core';
import { eq } from 'drizzle-orm';
import { communities, events, teamMatches, users } from '../../src/db/schema';
import { deleteMyData } from '../../src/domain/privacy';
import { confirmStaleResults } from '../../src/domain/teamMatches';
import { FakeSync } from '../fakes/fakeSync';
import { apiRequest, db, seedUser } from '../helpers';
import { setupApiWorld, teardownApiWorld, type ApiWorld } from './setup';

let w: ApiWorld;
let rivalId: number;
let rivalOrgId: number;
const rivalOrg = { id: 3003, first_name: 'Капитан' };
type As = { id: number; first_name: string };

beforeEach(async () => {
  w = await setupApiWorld();
  await db().update(communities).set({ public: true, city: 'Алматы' }).where(eq(communities.id, w.communityId));
  const [rival] = await db().insert(communities).values({ tgChatId: -100600, title: 'Жетысу', public: true, city: 'Алматы' }).returning();
  rivalId = rival.id;
  rivalOrgId = (await seedUser('Капитан', { communityId: rival.id, tgId: 3003, role: 'organizer' })).id;
  w.tg.chatMembers.set(-100600, new Set([3003]));
  w.tg.members.add(3003);
  await db().update(users).set({ pmAvailable: true, notificationsEnabled: true });
});
afterEach(teardownApiWorld);

const get = async <T>(path: string, as: As) => { const r = await apiRequest(path, { as }); return { status: r.status, body: await r.json() as T }; };
const send = (method: string, path: string, as: As, body?: unknown) => apiRequest(path, { method, as, body });
const challenge = (patch: object = {}) => send('POST', '/api/team-matches', w.org, { fromCommunityId: w.communityId, toCommunityId: rivalId, date: '2026-11-14', startTime: '20:00', place: 'Школа Аксай', message: 'Сыграем?', ...patch });

test('a challenge goes to the rival organizers; accepting opens signups in both groups', async () => {
  expect((await send('POST', '/api/team-matches', w.player, { fromCommunityId: w.communityId, toCommunityId: rivalId, date: '2026-11-14', startTime: null, place: null, message: '' })).status).toBe(403);
  expect((await challenge({ toCommunityId: w.communityId })).status).toBe(409);
  expect((await challenge({ date: '2026-11-01' })).status).toBe(400);
  const r = await challenge();
  expect(r.status).toBe(201);
  const { id } = await r.json() as { id: number };
  expect((await challenge()).status).toBe(409);
  expect(w.tg.sent.filter(m => m.chatId === 3003).at(-1)?.html).toContain('<b>Футбол</b> вызывает вас на матч');
  expect((await get<ActivityDto>('/api/activity', rivalOrg)).body.items[0]).toMatchObject({ kind: 'challenge', target: { kind: 'team_match', id } });
  expect((await get<TeamMatchesDto>('/api/team-matches', w.org)).body.outgoing).toEqual([expect.objectContaining({ id, side: 'home', status: 'pending' })]);
  const incoming = (await get<TeamMatchesDto>('/api/team-matches', rivalOrg)).body.incoming;
  expect(incoming).toEqual([expect.objectContaining({ id, side: 'away', home: { id: w.communityId, title: 'Футбол', city: 'Алматы' }, message: 'Сыграем?' })]);
  // Вызвавший не принимает свой вызов.
  expect((await send('POST', `/api/team-matches/${id}/decision`, w.org, { accept: true })).status).toBe(403);
  const accepted = await send('POST', `/api/team-matches/${id}/decision`, rivalOrg, { accept: true });
  expect((await accepted.json() as TeamMatchesDto).upcoming).toEqual([expect.objectContaining({ id, status: 'accepted', myEventId: expect.any(Number) })]);
  const [row] = await db().select().from(teamMatches);
  const evs = await db().select().from(events).where(eq(events.teamMatchId, id));
  expect(evs.map(e => [e.communityId, e.date, e.startTime, e.place, e.status]).sort()).toEqual([
    [w.communityId, '2026-11-14', '20:00', 'Школа Аксай', 'collecting'], [rivalId, '2026-11-14', '20:00', 'Школа Аксай', 'collecting']].sort());
  expect(evs.find(e => e.communityId === w.communityId)?.comment).toBe('Матч против команды «Жетысу». Сыграем?');
  expect([row.homeEventId, row.awayEventId].sort()).toEqual(evs.map(e => e.id).sort());
  expect(w.tg.sent.filter(m => m.chatId === 2001).at(-1)?.html).toContain('приняли вызов');
  // Страница матча группы знает соперника.
  const ev = (await get<EventDetailDto>(`/api/events/${row.homeEventId}`, w.player)).body;
  expect(ev.teamMatchId).toBe(id);
  expect((await get<{ rival: unknown }>(`/api/events/${row.homeEventId}/rival`, w.player)).body.rival).toMatchObject({ rival: { title: 'Жетысу' }, side: 'home', score: null });
  // Повторное принятие ничего не создаёт.
  expect((await send('POST', `/api/team-matches/${id}/decision`, rivalOrg, { accept: true })).status).toBe(409);
  expect(await db().select().from(events).where(eq(events.teamMatchId, id))).toHaveLength(2);
});

test('closed teams cannot be challenged; declining and withdrawing close the challenge', async () => {
  await db().update(communities).set({ public: false }).where(eq(communities.id, rivalId));
  expect((await challenge()).status).toBe(404);
  await db().update(communities).set({ public: true }).where(eq(communities.id, rivalId));
  const { id } = await (await challenge()).json() as { id: number };
  await send('POST', `/api/team-matches/${id}/decision`, rivalOrg, { accept: false });
  expect((await db().select().from(teamMatches))[0].status).toBe('declined');
  expect(w.tg.sent.filter(m => m.chatId === 2001).at(-1)?.html).toContain('отказались');
  const second = await (await challenge()).json() as { id: number };
  expect((await send('POST', `/api/team-matches/${second.id}/cancel`, rivalOrg)).status).toBe(409);
  expect((await send('POST', `/api/team-matches/${second.id}/cancel`, w.org)).status).toBe(200);
  expect((await get<TeamMatchesDto>('/api/team-matches', rivalOrg)).body.incoming).toEqual([]);
});

async function playedMatch() {
  const { id } = await (await challenge()).json() as { id: number };
  await send('POST', `/api/team-matches/${id}/decision`, rivalOrg, { accept: true });
  return id;
}

test('score: too early refused; one side reports, the other confirms; ratings move', async () => {
  const id = await playedMatch();
  expect((await send('POST', `/api/team-matches/${id}/score`, w.org, { home: 5, away: 3 })).status).toBe(409);
  w.clock.now = Date.parse('2026-11-14T17:00:00Z');
  expect((await send('POST', `/api/team-matches/${id}/score`, w.player, { home: 5, away: 3 })).status).toBe(404);
  expect((await send('POST', `/api/team-matches/${id}/score`, w.org, { home: 5, away: 3 })).status).toBe(200);
  expect(w.tg.sent.filter(m => m.chatId === 3003).at(-1)?.html).toContain('Соперник ввёл счёт Футбол 5:3 Жетысу');
  expect((await get<TeamMatchesDto>('/api/team-matches', rivalOrg)).body.played[0]).toMatchObject({ status: 'reported', homeReport: [5, 3], awayReport: null, canReport: true });
  await send('POST', `/api/team-matches/${id}/score`, rivalOrg, { home: 5, away: 3 });
  expect((await get<TeamMatchesDto>('/api/team-matches', w.org)).body.played[0]).toMatchObject({ status: 'confirmed', score: [5, 3], canReport: false });
  const table = (await get<LeagueDto>('/api/league?city=Алматы', w.player)).body;
  expect(table.rows.map(r => [r.team.title, r.place, r.played, r.won, r.lost, r.goalsFor, r.goalsAgainst, r.points])).toEqual([
    ['Футбол', 1, 1, 1, 0, 5, 3, 3], ['Жетысу', 2, 1, 0, 1, 3, 5, 0]]);
  expect(table.rows[0].rating).toBeGreaterThan(1000);
  expect(table.rows[0].rating + table.rows[1].rating).toBe(2000);
  const page = (await get<TeamLeagueDto>(`/api/teams/${rivalId}/league`, w.player)).body;
  expect(page).toMatchObject({ place: 2, played: 1, lost: 1, recent: [{ id, score: [5, 3], side: null }] });
  expect((await get<{ rival: { score: unknown } }>(`/api/events/${(await db().select().from(teamMatches))[0].homeEventId}/rival`, w.player)).body.rival.score).toEqual([5, 3]);
});

test('different scores are disputed and do not count; a matching fix confirms', async () => {
  const id = await playedMatch();
  w.clock.now = Date.parse('2026-11-14T17:00:00Z');
  await send('POST', `/api/team-matches/${id}/score`, w.org, { home: 5, away: 3 });
  await send('POST', `/api/team-matches/${id}/score`, rivalOrg, { home: 3, away: 5 });
  expect((await db().select().from(teamMatches))[0].status).toBe('disputed');
  expect((await get<LeagueDto>('/api/league?city=Алматы', w.player)).body.rows.every(r => r.played === 0)).toBe(true);
  await send('POST', `/api/team-matches/${id}/score`, w.org, { home: 3, away: 5 });
  expect((await db().select().from(teamMatches))[0].status).toBe('confirmed');
});

test('an unanswered score counts after 72 hours', async () => {
  const id = await playedMatch();
  w.clock.now = Date.parse('2026-11-14T17:00:00Z');
  await send('POST', `/api/team-matches/${id}/score`, rivalOrg, { home: 1, away: 1 });
  expect(await confirmStaleResults({ db: db(), now: w.clock.now + 71 * 3_600_000, sync: new FakeSync() })).toBe(0);
  expect(await confirmStaleResults({ db: db(), now: w.clock.now + 73 * 3_600_000, sync: new FakeSync() })).toBe(1);
  expect((await db().select().from(teamMatches))[0].status).toBe('confirmed');
});

test('«Удалить мои данные» keeps the match without its author', async () => {
  await playedMatch();
  await deleteMyData({ db: db(), now: w.clock.now, sync: new FakeSync() }, w.orgUserId);
  expect((await db().select().from(teamMatches))[0]).toMatchObject({ createdBy: null, status: 'accepted', decidedBy: rivalOrgId });
});
