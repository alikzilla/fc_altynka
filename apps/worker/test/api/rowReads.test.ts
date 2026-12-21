import { todayAlmaty, type EventDetailDto, type GameLiveDto, type PlayersDto } from '@altynka/core';
import { eq } from 'drizzle-orm';
import { setDepsFactoryForTests } from '../../src/api/routes';
import { getDb } from '../../src/db/client';
import { events, signups } from '../../src/db/schema';
import { refreshCrowns } from '../../src/domain/awards';
import { createEvent, joinEvent } from '../../src/domain/events';
import { publishTeams, saveTeams } from '../../src/domain/teams';
import { reviewedMatch, vote } from '../domain/awardsFixture';
import { recordingD1, touching } from '../fakes/recordingD1';
import { apiRequest, db, seedUser } from '../helpers';
import { setupApiWorld, teardownApiWorld, type ApiWorld } from './setup';

// D1 bills rows read: these reads run on every match card, players list and every few seconds on the game screen.
let w: ApiWorld;
let rec: ReturnType<typeof recordingD1>;
beforeEach(async () => {
  w = await setupApiWorld();
  rec = recordingD1();
  setDepsFactoryForTests(() => ({ db: getDb(rec.d1), now: w.clock.now, sync: w.sync }));
});
afterEach(teardownApiWorld);

const request = (path: string, as = w.player) => apiRequest(path, { as, at: w.clock.now });
const d = () => ({ db: db(), now: w.clock.now, sync: w.sync });

async function upcomingMatch() {
  const eventId = await createEvent(d(), { communityId: w.communityId, date: todayAlmaty(new Date(w.clock.now)), comment: null, createdBy: w.orgUserId });
  await joinEvent(d(), eventId, w.playerUserId);
  await joinEvent(d(), eventId, w.orgUserId);
  return eventId;
}

test('the match card and the players list read the crown flag, not the votes of past matches', async () => {
  const extra = await Promise.all([10, 11].map(tgId => seedUser(`Партнёр ${tgId}`, { tgId, communityId: w.communityId })));
  const past = await reviewedMatch(w.communityId, [w.playerUserId, w.orgUserId, ...extra.map(u => u.id)], { closesAt: w.clock.now - 3600000 });
  for (const voter of extra) await vote(past.id, voter.id, { [w.playerUserId]: 8 }, { mvp: w.playerUserId });
  await refreshCrowns(db(), w.clock.now);
  const eventId = await upcomingMatch();
  rec.reset();

  const detail = await (await request(`/api/events/${eventId}`, w.org)).json() as EventDetailDto;
  expect(detail.main.map(s => [s.userId, s.reigningMvp ?? false])).toEqual([[w.playerUserId, true], [w.orgUserId, false]]);
  const list = await (await request('/api/players')).json() as PlayersDto;
  expect(list.groups[0].players.find(p => p.userId === w.playerUserId)?.reigningMvp).toBe(true);

  expect(touching(rec.statements, 'award_votes')).toEqual([]);
  expect(touching(rec.statements, 'player_votes')).toEqual([]);
});

test('the game screen poll reads the match row and the access check, nothing else', async () => {
  const eventId = await upcomingMatch();
  await db().update(events).set({ status: 'scheduled', startTime: '20:00', durationHours: 2 }).where(eq(events.id, eventId));
  const rows = await db().select().from(signups).where(eq(signups.eventId, eventId));
  await saveTeams(d(), eventId, { teamCount: 2, teams: rows.map(p => [p.id]), guestLevels: {} });
  await publishTeams(d(), eventId);
  await apiRequest(`/api/events/${eventId}/games/start`, { as: w.org, at: w.clock.now, method: 'POST', body: { requestId: 'start', expectedRevision: 0 } });
  rec.reset();

  const live = await (await request(`/api/events/${eventId}/games`)).json() as GameLiveDto;
  expect(live).toMatchObject({ protocol: { state: 'playing', currentPair: [0, 1], canRecord: false }, serverNow: w.clock.now });
  for (const table of ['signups', 'team_assignments', 'match_reviews', 'match_scores', 'award_votes', 'player_votes', 'skill_assessments', 'bills', 'venues']) {
    expect(touching(rec.statements, table), table).toEqual([]);
  }
});

test('a live score write reads no more than a timer write: the match row and the access check', async () => {
  const eventId = await upcomingMatch();
  await db().update(events).set({ status: 'scheduled', startTime: '20:00', durationHours: 2 }).where(eq(events.id, eventId));
  const rows = await db().select().from(signups).where(eq(signups.eventId, eventId));
  await saveTeams(d(), eventId, { teamCount: 2, teams: rows.map(p => [p.id]), guestLevels: {} });
  await publishTeams(d(), eventId);
  await apiRequest(`/api/events/${eventId}/games/start`, { as: w.org, at: w.clock.now, method: 'POST', body: { requestId: 'start', expectedRevision: 0 } });
  const reads = () => rec.statements.filter(s => /^\s*select/i.test(s));
  const put = (path: string, body: object) => apiRequest(`/api/events/${eventId}/games/${path}`, { as: w.org, at: w.clock.now, method: 'PUT', body });

  rec.reset();
  expect((await request(`/api/events/${eventId}/games`, w.org)).status).toBe(200);
  const poll = reads();
  rec.reset();
  expect((await put('timer', { gameSequence: 1, durationSec: 360, startedAt: w.clock.now, pausedAt: null, pausedMs: 0, updatedAt: w.clock.now })).status).toBe(200);
  const timer = reads();
  rec.reset();
  expect((await put('live', { gameSequence: 1, updatedAt: w.clock.now, runs: [[{ signupId: rows[0].id, assist: null, goals: 1 }], []] })).status).toBe(200);
  const live = reads();

  expect(live.length).toBeLessThanOrEqual(timer.length);
  expect(live.filter(s => !poll.includes(s))).toEqual([]);
});
