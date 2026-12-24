import { REVIEW_WINDOW_MS, type EventDetailDto, type MeDto, type RewindReleaseDto, type MatchReviewDto, type PlayerProfileDto, type PlayersDto, type SkillAnswers } from '@altynka/core';
import { eq } from 'drizzle-orm';
import { communities, events, signups, users } from '../../src/db/schema';
import { createEvent, joinEvent } from '../../src/domain/events';
import { refreshCrowns } from '../../src/domain/awards';
import { reviewedMatch, vote } from '../domain/awardsFixture';
import { continueRewindReleases, publishRewind, REWIND_RELEASE_BATCH } from '../../src/domain/rewindRelease';
import { apiRequest, db, seedUser } from '../helpers';
import { setupApiWorld, teardownApiWorld, type ApiWorld } from './setup';

let w: ApiWorld;
const skills: SkillAnswers = { teamwork: 6, dribbling: 6, technique: 6, shooting: 6, stamina: 6, physical: 6, passing: 6, defending: 6 };
beforeEach(async () => {
  w = await setupApiWorld(); w.clock.now = Date.UTC(2026, 10, 5, 15);
  for (const id of [w.player.id, w.org.id, w.admin.id, 10, 11, 12]) w.tg.members.add(id);
});
afterEach(teardownApiWorld);
const request = (path: string, as = w.player, body?: unknown, method = body === undefined ? 'GET' : 'POST') =>
  apiRequest(path, { as, body, method, at: w.clock.now });

async function playedMatch() {
  const eventId = await createEvent({ db: db(), now: w.clock.now - 3600000, sync: w.sync }, { communityId: w.communityId, date: '2026-11-05', comment: null, createdBy: w.orgUserId });
  await db().update(events).set({ protocolVersion: 0, status: 'scheduled', startTime: '19:00', durationHours: 1 }).where(eq(events.id, eventId));
  const extra = await Promise.all([10, 11, 12].map(tgId => seedUser(`Партнёр ${tgId}`, { tgId, communityId: w.communityId })));
  const people = [w.playerUserId, w.orgUserId, ...extra.map(u => u.id)];
  const roster = await db().insert(signups).values(people.map((userId, seq) => ({ eventId, userId, seq: seq + 1, createdAt: 1 }))).returning();
  return { eventId, roster, extra };
}

test('skills require all eight integer answers and produce the same rating in public and own profiles', async () => {
  expect((await request('/api/me/skills', w.player, { teamwork: 6 }, 'PUT')).status).toBe(400);
  expect((await request('/api/me/skills', w.player, { ...skills, passing: 10.5 }, 'PUT')).status).toBe(400);
  expect((await request('/api/me/skills', w.player, skills, 'PUT')).status).toBe(200);
  const profile = await (await request(`/api/players/${w.playerUserId}`)).json() as PlayerProfileDto;
  expect(profile.rating).toMatchObject({ value: 6, initial: 6, selfAssessment: skills, matchesCount: 0 });
  expect(await (await request('/api/me')).json()).toMatchObject({ rating: { value: 6 } });
  expect((await request('/api/me/skills', w.player, skills, 'PUT')).status).toBe(200);
  expect((await request('/api/me/skills', w.player, { ...skills, teamwork: 10 }, 'PUT')).status).toBe(409);
  const list = await (await request('/api/players')).json() as PlayersDto;
  expect(list.groups.map(g => g.community.id)).toEqual([w.communityId]);
  expect(list.groups[0].players.find(p => p.userId === w.playerUserId)?.rating.value).toBe(6);
  expect(JSON.stringify(list)).not.toMatch(/kaspiPhone|tgId|notificationsEnabled/);
});

test('only organizer confirms actual participants once; billing is independent', async () => {
  const { eventId, roster } = await playedMatch();
  const path = `/api/events/${eventId}/finish`;
  const body = { participantSignupIds: roster.slice(0, 4).map(s => s.id) };
  expect((await request(path, w.player, body)).status).toBe(403);
  expect((await request(path, w.org, { participantSignupIds: [999999] })).status).toBe(400);
  expect((await request(path, w.org, body)).status).toBe(200);
  expect((await request(path, w.org, body)).status).toBe(200);
  expect((await request(path, w.org, { participantSignupIds: roster.map(s => s.id) })).status).toBe(409);
  expect((await db().select().from(events).where(eq(events.id, eventId)))[0].status).toBe('scheduled');
  expect((await request(`/api/events/${eventId}/cancel`, w.org, {})).status).toBe(409);
});

test('reviews accept only actual participants, no self vote, duplicate target or guest identity', async () => {
  const { eventId, roster, extra } = await playedMatch();
  await request(`/api/events/${eventId}/finish`, w.org, { participantSignupIds: roster.slice(0, 4).map(s => s.id) });
  const path = `/api/events/${eventId}/review`;
  const review = { scores: [{ userId: w.playerUserId, score: 8 }], gameScore: null, skipped: false };
  expect((await request(path, w.player, review)).status).toBe(400);
  expect((await request(path, { id: extra[2].tgId, first_name: 'Резерв' }, review)).status).toBe(403);
  expect((await request(path, w.org, { ...review, scores: [...review.scores, ...review.scores] })).status).toBe(400);
  expect((await request(path, w.org, { ...review, scores: [{ userId: 99999, score: 8 }] })).status).toBe(400);
  expect((await request(path, w.org, { ...review, scores: [] })).status).toBe(400);
  expect((await request(path, w.org, { ...review, scores: [], gameScore: 7 })).status).toBe(200);
});

test('submission is final and identical concurrent retries are idempotent', async () => {
  const { eventId, roster } = await playedMatch();
  await request(`/api/events/${eventId}/finish`, w.org, { participantSignupIds: roster.map(s => s.id) });
  const path = `/api/events/${eventId}/review`;
  const body = { scores: [{ userId: w.playerUserId, score: 8 }], gameScore: 9, skipped: false };
  const retries = await Promise.all([request(path, w.org, body), request(path, w.org, body)]);
  expect(retries.map(r => r.status)).toEqual([200, 200]);
  expect((await request(path, w.org, { ...body, gameScore: 5 })).status).toBe(409);
  const own = await (await request(path, w.org)).json() as MatchReviewDto;
  expect(own.state).toBe('submitted');
  expect(own.ownSubmission).toEqual(body);
  const other = await (await request(path, w.player)).json() as MatchReviewDto;
  expect(other.ownSubmission).toBeNull();
  expect(other.participants.every(p => p.score === null)).toBe(true);
  expect(other.gameScore).toBeNull();
});

test('results publish only after 72 hours with three distinct votes and change the team rating', async () => {
  const { eventId, roster, extra } = await playedMatch();
  await request('/api/me/skills', w.player, skills, 'PUT');
  await request(`/api/events/${eventId}/finish`, w.org, { participantSignupIds: roster.map(s => s.id) });
  const path = `/api/events/${eventId}/review`;
  const body = { scores: [{ userId: w.playerUserId, score: 8 }], gameScore: 9, skipped: false };
  for (const as of [w.org, ...extra.slice(0, 2).map(u => ({ id: u.tgId, first_name: u.firstName }))]) {
    expect((await request(path, as, body)).status).toBe(200);
  }
  w.clock.now += REVIEW_WINDOW_MS - 1;
  expect(await (await request(`/api/players/${w.playerUserId}`)).json()).toMatchObject({ rating: { value: 6, matchesCount: 0 } });
  w.clock.now += 1;
  const result = await (await request(path)).json() as MatchReviewDto;
  expect(result.state).toBe('closed');
  expect(result.gameScore).toBe(9);
  expect(result.participants.find(p => p.userId === w.playerUserId)?.score).toBe(8);
  expect((await request(path, w.player, { scores: [{ userId: w.orgUserId, score: 5 }], gameScore: null, skipped: false })).status).toBe(409);
  const profile = await (await request(`/api/players/${w.playerUserId}`)).json() as PlayerProfileDto;
  expect(profile.rating).toMatchObject({ value: 6.5, matchesCount: 1 });
  expect(profile.history[0]).toMatchObject({ eventId, score: 8 });
  expect(JSON.stringify(profile)).not.toMatch(/author|scores|payload|kaspi|tgId|votes/);
});

test('two votes stay private, explicit skip is final, and no response is never a zero', async () => {
  const { eventId, roster, extra } = await playedMatch();
  await request(`/api/events/${eventId}/finish`, w.org, { participantSignupIds: roster.map(s => s.id) });
  const path = `/api/events/${eventId}/review`;
  const body = { scores: [{ userId: w.playerUserId, score: 1 }], gameScore: 1, skipped: false };
  await request(path, w.org, body);
  await request(path, { id: extra[0].tgId, first_name: extra[0].firstName }, body);
  const skip = { scores: [], gameScore: null, skipped: true };
  expect((await request(path, w.player, skip)).status).toBe(200);
  expect((await request(path, w.player, { ...skip, gameScore: 6, skipped: false })).status).toBe(409);
  w.clock.now += REVIEW_WINDOW_MS;
  const profile = await (await request(`/api/players/${w.playerUserId}`)).json() as PlayerProfileDto;
  expect(profile.rating.value).toBe(5);
  expect(profile.history[0].score).toBeNull();
  expect((await (await request(path)).json() as MatchReviewDto).gameScore).toBeNull();
});

test('results open as soon as every participant has answered, a skip counts as an answer', async () => {
  const { eventId, roster, extra } = await playedMatch();
  await request('/api/me/skills', w.player, skills, 'PUT');
  await request(`/api/events/${eventId}/finish`, w.org, { participantSignupIds: roster.slice(0, 4).map(s => s.id) });
  const path = `/api/events/${eventId}/review`;
  const body = { scores: [{ userId: w.playerUserId, score: 8 }], gameScore: 9, skipped: false, awardsSkipped: true };
  const partners = extra.slice(0, 2).map(u => ({ id: u.tgId, first_name: u.firstName }));
  for (const as of [w.org, ...partners]) expect((await request(path, as, body)).status).toBe(200);
  expect((await (await request(path)).json() as MatchReviewDto).state).toBe('open');
  w.clock.now += 60_000;
  const last = await (await request(path, w.player, { scores: [], gameScore: null, skipped: true })).json() as MatchReviewDto;
  expect(last.state).toBe('closed');
  expect(last.closesAt).toBe(w.clock.now);
  expect(last.participants.find(p => p.userId === w.playerUserId)?.score).toBe(8);
  expect(await (await request(`/api/players/${w.playerUserId}`)).json()).toMatchObject({ rating: { value: 6.5, matchesCount: 1 } });
});

test('organizer sees who answered and can close the review early; players cannot', async () => {
  const { eventId, roster, extra } = await playedMatch();
  await request(`/api/events/${eventId}/finish`, w.org, { participantSignupIds: roster.map(s => s.id) });
  const path = `/api/events/${eventId}/review`;
  const body = { scores: [{ userId: w.playerUserId, score: 8 }], gameScore: 9, skipped: false };
  const partners = extra.map(u => ({ id: u.tgId, first_name: u.firstName }));
  for (const as of partners) expect((await request(path, as, body)).status).toBe(200);
  const seen = await (await request(path, w.org)).json() as MatchReviewDto;
  expect(seen.canClose).toBe(true);
  expect(seen.participants.filter(p => p.voted).map(p => p.userId).sort()).toEqual(extra.map(u => u.id).sort());
  expect(seen.participants.every(p => p.score === null)).toBe(true);
  const hidden = await (await request(path, w.player)).json() as MatchReviewDto;
  expect(hidden.canClose).toBe(false);
  expect(JSON.stringify(hidden)).not.toMatch(/voted/);
  expect((await request(`${path}/close`, w.player, {})).status).toBe(403);
  w.clock.now += 60_000;
  const closed = await (await request(`${path}/close`, w.org, {})).json() as MatchReviewDto;
  expect(closed).toMatchObject({ state: 'closed', closesAt: w.clock.now, canClose: false, gameScore: 9 });
  expect(closed.participants.find(p => p.userId === w.playerUserId)?.score).toBe(8);
  expect(JSON.stringify(closed)).not.toMatch(/voted/);
  expect((await request(`${path}/close`, w.org, {})).status).toBe(200);
  expect((await (await request(path, w.org)).json() as MatchReviewDto).closesAt).toBe(closed.closesAt);
  expect((await request(path, w.org, body)).status).toBe(409);
});

test('upcoming, cancelled and pre-migration matches cannot be finished', async () => {
  const { eventId, roster } = await playedMatch();
  const body = { participantSignupIds: roster.map(s => s.id) };
  await db().update(events).set({ startTime: '23:00' }).where(eq(events.id, eventId));
  expect((await request(`/api/events/${eventId}/finish`, w.org, body)).status).toBe(409);
  await db().update(events).set({ status: 'cancelled' }).where(eq(events.id, eventId));
  expect((await request(`/api/events/${eventId}/finish`, w.org, body)).status).toBe(409);
  const [legacy] = await db().insert(events).values({ communityId: w.communityId, date: '2026-11-05', status: 'scheduled', startTime: '19:00', durationHours: 1, createdBy: w.orgUserId, createdAt: 0 }).returning();
  expect((await request(`/api/events/${legacy.id}/finish`, w.org, body)).status).toBe(409);
});

test('public player profiles are scoped to the community', async () => {
  const outsider = await seedUser('В другой группе', { tgId: 888 });
  expect((await request(`/api/players/${outsider.id}`)).status).toBe(404);
  expect((await request('/api/players', w.player)).status).toBe(200);
});

test('saved teams freeze ratings while future generations get the current rating', async () => {
  const { eventId, roster } = await playedMatch();
  await db().update(events).set({ startTime: '23:00' }).where(eq(events.id, eventId));
  const teams = [roster.slice(0, 3).map(s => s.id), roster.slice(3).map(s => s.id)];
  expect((await request(`/api/events/${eventId}/teams`, w.org, { teamCount: 2, teams, guestLevels: {} }, 'PUT')).status).toBe(200);
  await request('/api/me/skills', w.player, skills, 'PUT');
  const detail = await (await request(`/api/events/${eventId}`, w.org)).json() as { main: { userId: number; level: number }[]; teams: { ratingSnapshot: Record<number, number> } };
  expect(detail.main.find(p => p.userId === w.playerUserId)?.level).toBe(6);
  expect(detail.teams.ratingSnapshot[roster[0].id]).toBe(5);
  const savedRatings = detail.teams.ratingSnapshot;
  expect((await request(`/api/events/${eventId}/teams`, w.org, { teamCount: 2, teams, guestLevels: {}, refreshRatings: false, ratingSnapshot: savedRatings }, 'PUT')).status).toBe(200);
  const afterRepublish = await (await request(`/api/events/${eventId}`, w.org)).json() as typeof detail;
  expect(afterRepublish.teams.ratingSnapshot[roster[0].id]).toBe(5);
  expect((await request(`/api/events/${eventId}/teams`, w.org, { teamCount: 2, teams, guestLevels: {}, refreshRatings: true, ratingSnapshot: savedRatings }, 'PUT')).status).toBe(409);
  expect((await request(`/api/events/${eventId}/teams`, w.org, { teamCount: 2, teams, guestLevels: {}, refreshRatings: true, ratingSnapshot: { ...savedRatings, [roster[0].id]: 6 } }, 'PUT')).status).toBe(200);
  const regenerated = await (await request(`/api/events/${eventId}`, w.org)).json() as typeof detail;
  expect(regenerated.teams.ratingSnapshot[roster[0].id]).toBe(6);
});

test('tasks request the skills once and reviews only for eligible unsubmitted participants', async () => {
  const tasks = async () => (await (await request('/api/notifications')).json() as { tasks: { kind: string }[] }).tasks;
  expect((await tasks()).some(t => t.kind === 'skills')).toBe(true);
  await request('/api/me/skills', w.player, skills, 'PUT');
  expect((await tasks()).some(t => t.kind === 'skills')).toBe(false);
  const { eventId, roster } = await playedMatch();
  await request(`/api/events/${eventId}/finish`, w.org, { participantSignupIds: roster.map(s => s.id) });
  expect((await tasks()).some(t => t.kind === 'review')).toBe(true);
  await request(`/api/events/${eventId}/review`, w.player, { scores: [], gameScore: null, skipped: true });
  expect((await tasks()).some(t => t.kind === 'review')).toBe(false);
});

test('guests are frozen as participants but cannot receive votes or lend their inviter an extra vote', async () => {
  const { eventId, roster } = await playedMatch();
  const [guest] = await db().insert(signups).values({ eventId, userId: null, guestName: 'Друг', invitedBy: w.playerUserId, seq: 6, createdAt: 1 }).returning();
  expect((await request(`/api/events/${eventId}/finish`, w.org, { participantSignupIds: [...roster.map(s => s.id), guest.id] })).status).toBe(200);
  const review = await (await request(`/api/events/${eventId}/review`)).json() as MatchReviewDto;
  expect(review.participants).toHaveLength(5);
  expect(review.participants.some(p => p.name === 'Друг')).toBe(false);
  expect((await request(`/api/events/${eventId}/review`, w.player, { authorId: w.orgUserId, scores: [], gameScore: 7, skipped: false })).status).toBe(400);
});

test('finish and review endpoints do not reveal or mutate another community event', async () => {
  const [community] = await db().insert(communities).values({ tgChatId: -999, title: 'Другая группа' }).returning();
  // Nobody of this world is in that chat (FakeTg would otherwise fall back to the default member set).
  w.tg.chatMembers.set(-999, new Set()); w.tg.chatAdmins.set(-999, new Set());
  const id = await createEvent({ db: db(), now: w.clock.now, sync: w.sync }, { communityId: community.id, date: '2026-11-05', comment: null, createdBy: w.orgUserId });
  expect((await request(`/api/events/${id}/review`)).status).toBe(404);
  expect((await request(`/api/events/${id}/finish`, w.org, { participantSignupIds: [1] })).status).toBe(404);
  expect((await request(`/api/events/${id}/review`, w.player, { scores: [], gameScore: 7, skipped: false })).status).toBe(404);
});

test('a first survey after rated games replaces only the initial estimate', async () => {
  const { eventId, roster, extra } = await playedMatch();
  await request(`/api/events/${eventId}/finish`, w.org, { participantSignupIds: roster.map(s => s.id) });
  for (const as of [w.org, ...extra.slice(0, 2).map(u => ({ id: u.tgId, first_name: u.firstName }))]) {
    await request(`/api/events/${eventId}/review`, as, { scores: [{ userId: w.playerUserId, score: 8 }], gameScore: null, skipped: false });
  }
  w.clock.now += REVIEW_WINDOW_MS;
  expect(await (await request('/api/me')).json()).toMatchObject({ rating: { value: 5.8, initial: 5, matchesCount: 1 } });
  await request('/api/me/skills', w.player, skills, 'PUT');
  expect(await (await request('/api/me')).json()).toMatchObject({ rating: { value: 6.5, initial: 6, matchesCount: 1 } });
});
test('a peer in the same group sees the pinned achievement on the sports profile', async () => {
  expect((await request(`/api/players/${w.playerUserId}`, w.org)).status).toBe(200);
  expect(await (await request(`/api/players/${w.playerUserId}`, w.org)).json()).toMatchObject({ pinnedAchievement: null });
  expect((await request('/api/me', w.player, { pinnedAchievement: 'winner' }, 'PATCH')).status).toBe(200);
  expect(await (await request(`/api/players/${w.playerUserId}`, w.org)).json()).toMatchObject({ pinnedAchievement: 'winner' });
});

test('statistics list only the groups of the viewer', async () => {
  const [foreign] = await db().insert(communities).values({ tgChatId: -777, title: 'Чужая' }).returning();
  const stranger = await seedUser('Чужой', { communityId: foreign.id });
  const state = (userId: number) => JSON.stringify({ teamCount: 2, roster: [{ signupId: 1, userId, name: 'x', teamIndex: 0 }], initialPair: [0, 1], currentPair: [0, 1], receipts: [], finishParticipants: null,
    games: [{ id: 'g1', sequence: 1, pair: [0, 1], score: [1, 0], scorers: [{ signupId: 1, goals: 1 }], assists: [], firstRestTeamIndex: null, recordedAt: 1, recordedBy: userId, updatedAt: 1, updatedBy: userId }] });
  await db().insert(events).values([
    { communityId: w.communityId, date: '2026-11-01', status: 'closed', protocolVersion: 1, startedAt: 1, gameStateJson: state(w.playerUserId), createdBy: w.orgUserId, createdAt: 1 },
    { communityId: foreign.id, date: '2026-11-01', status: 'closed', protocolVersion: 1, startedAt: 1, gameStateJson: state(stranger.id), createdBy: stranger.id, createdAt: 1 },
  ]);
  const res = await request('/api/statistics');
  expect(res.status).toBe(200);
  const body = await res.json<import('@altynka/core').LeaderboardDto>();
  expect(body.groups).toHaveLength(1);
  expect(body.groups[0].community.id).toBe(w.communityId);
  expect(body.groups[0].players).toMatchObject([{ userId: w.playerUserId, games: 1, goals: 1, wins: 1, assistsTracked: true }]);
});

test('chemistry lists only the groups of the viewer', async () => {
  const [foreign] = await db().insert(communities).values({ tgChatId: -778, title: 'Чужая' }).returning();
  const res = await request('/api/statistics/chemistry');
  expect(res.status).toBe(200);
  const body = await res.json<import('@altynka/core').ChemistryDto>();
  expect(body.groups.map(g => g.community.id)).toEqual([w.communityId]);
  expect(body.groups.map(g => g.community.id)).not.toContain(foreign.id);
  expect(body.all).toEqual({ links: [], trios: [], duels: [] });
});

test('the players list and a peer profile carry the saved Telegram photo', async () => {
  await db().update(users).set({ photoUrl: 'https://t.me/i/userpic/org.jpg' }).where(eq(users.id, w.orgUserId));
  const list = await (await request('/api/players')).json<PlayersDto>();
  expect(list.groups[0].players.find(p => p.userId === w.orgUserId)?.photoUrl).toBe('https://t.me/i/userpic/org.jpg');
  expect(list.groups[0].players.find(p => p.userId === w.playerUserId)?.photoUrl).toBeNull();
  const profile = await (await request(`/api/players/${w.orgUserId}`)).json<PlayerProfileDto>();
  expect(profile.photoUrl).toBe('https://t.me/i/userpic/org.jpg');
});

test('the match roster carries the Telegram photo of players', async () => {
  await db().update(users).set({ photoUrl: 'https://t.me/i/userpic/org.jpg' }).where(eq(users.id, w.orgUserId));
  const { eventId } = await playedMatch();
  const detail = await (await request(`/api/events/${eventId}`)).json<import('@altynka/core').EventDetailDto>();
  expect(detail.main.find(s => s.userId === w.orgUserId)?.photoUrl).toBe('https://t.me/i/userpic/org.jpg');
  expect(detail.main.find(s => s.userId === w.playerUserId)?.photoUrl).toBeNull();
});

test('review accepts a body without awards (old mini app) and with picks, rejects an unknown award and a malformed ballot', async () => {
  const { eventId, roster, extra } = await playedMatch();
  await request(`/api/events/${eventId}/finish`, w.org, { participantSignupIds: roster.map(s => s.id) });
  const path = `/api/events/${eventId}/review`;
  const body = { scores: [{ userId: w.playerUserId, score: 8 }], gameScore: null, skipped: false };
  expect((await request(path, w.org, body)).status).toBe(200);
  expect((await request(path, { id: extra[0].tgId, first_name: 'Партнёр' }, { ...body, awards: { captain: w.playerUserId } })).status).toBe(400);
  // The MVP ballot is full: three places out of four candidates; position awards stay a single pick.
  const ballot = [w.playerUserId, w.orgUserId, extra[1].id];
  for (const awards of [{ mvp: [] }, { mvp: [1, 2, 3, 4] }, { forward: [w.playerUserId] }, { mvp: w.playerUserId }, { mvp: ballot.slice(0, 2) }]) {
    expect((await request(path, { id: extra[0].tgId, first_name: 'Партнёр' }, { ...body, awards })).status).toBe(400);
  }
  expect((await request(path, { id: extra[0].tgId, first_name: 'Партнёр' }, { scores: [], gameScore: null, skipped: true, awards: { mvp: w.playerUserId } })).status).toBe(400);
  const picked = await request(path, { id: extra[0].tgId, first_name: 'Партнёр' }, { ...body, awards: { mvp: ballot } });
  expect(picked.status).toBe(200);
  const own = await picked.json() as MatchReviewDto;
  expect(own.ownSubmission?.awards).toEqual({ mvp: ballot });
  expect(own.awards).toBeNull();
});

test('late awards: an answer without the award step adds picks through /review/awards', async () => {
  const { eventId, roster, extra } = await playedMatch();
  await request(`/api/events/${eventId}/finish`, w.org, { participantSignupIds: roster.map(s => s.id) });
  const path = `/api/events/${eventId}/review`;
  const partner = { id: extra[0].tgId, first_name: 'Партнёр' };
  expect((await request(`${path}/awards`, partner, { awards: { mvp: w.playerUserId } })).status).toBe(409);
  const sent = await (await request(path, partner, { scores: [{ userId: w.playerUserId, score: 8 }], gameScore: null, skipped: false })).json() as MatchReviewDto;
  expect(sent).toMatchObject({ state: 'submitted', canAddAwards: true });
  expect((await request(`${path}/awards`, partner, { awards: { captain: w.playerUserId } })).status).toBe(400);
  expect((await request(`${path}/awards`, partner, { awards: { mvp: w.playerUserId }, skipped: true })).status).toBe(400);
  const ballot = [w.playerUserId, w.orgUserId, extra[1].id];
  expect((await request(`${path}/awards`, partner, { awards: { mvp: [extra[0].id, w.orgUserId, extra[1].id] } })).status).toBe(400);
  // A part-filled ballot is refused: four candidates, three places.
  expect((await request(`${path}/awards`, partner, { awards: { mvp: w.playerUserId } })).status).toBe(400);
  const added = await request(`${path}/awards`, partner, { awards: { mvp: ballot } });
  expect(added.status).toBe(200);
  expect(await added.json()).toMatchObject({ canAddAwards: false, ownSubmission: { awards: { mvp: ballot } } });
  expect((await request(`${path}/awards`, partner, { awards: { mvp: w.orgUserId } })).status).toBe(409);
  const org = await (await request(path, w.org)).json() as MatchReviewDto;
  expect(org.participants.find(p => p.userId === extra[0].id)).toMatchObject({ voted: true });
  expect(org.participants.find(p => p.userId === extra[0].id)?.awardsPending).toBeUndefined();
});

test('the reigning MVP is flagged in the players list, the profile and a match lineup', async () => {
  const extra = await Promise.all([10, 11].map(tgId => seedUser(`Партнёр ${tgId}`, { tgId, communityId: w.communityId })));
  const ev = await reviewedMatch(w.communityId, [w.playerUserId, w.orgUserId, ...extra.map(u => u.id)], { closesAt: w.clock.now - 3600000 });
  for (const voter of extra) await vote(ev.id, voter.id, { [w.playerUserId]: 8 }, { mvp: w.playerUserId });
  await refreshCrowns(db(), w.clock.now); // крон, после закрытия голосования
  const list = await (await request('/api/players')).json() as PlayersDto;
  const players = list.groups[0].players;
  expect(players.find(p => p.userId === w.playerUserId)?.reigningMvp).toBe(true);
  expect(players.find(p => p.userId === w.orgUserId)?.reigningMvp).toBe(false);
  expect(await (await request(`/api/players/${w.playerUserId}`, w.org)).json()).toMatchObject({ reigningMvp: true });
  expect(await (await request(`/api/players/${w.orgUserId}`)).json()).toMatchObject({ reigningMvp: false });
  const next = await createEvent({ db: db(), now: w.clock.now, sync: w.sync }, { communityId: w.communityId, date: '2026-11-12', comment: null, createdBy: w.orgUserId });
  await joinEvent({ db: db(), now: w.clock.now, sync: w.sync }, next, w.playerUserId);
  await joinEvent({ db: db(), now: w.clock.now, sync: w.sync }, next, w.orgUserId);
  const detail = await (await request(`/api/events/${next}`)).json() as EventDetailDto;
  expect(detail.main.map(s => [s.userId, s.reigningMvp ?? false])).toEqual([[w.playerUserId, true], [w.orgUserId, false]]);
});

test('the year recap is personal and only for this or past years', async () => {
  await publishRewind(db(), 2026, w.clock.now);
  expect((await request('/api/rewind/2027')).status).toBe(404);
  expect((await request('/api/rewind/20x6')).status).toBe(404);
  const res = await request('/api/rewind/2026');
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ year: 2026, meetings: 0, archetype: 'heart', groups: [{ community: { id: w.communityId } }] });
});

test('the year recap stays with the app owner until «Опубликовать рекап», then reaches every player once', async () => {
  w.clock.now = Date.parse('2026-12-23T07:00:00Z');
  await db().update(users).set({ pmAvailable: true });
  const extra = await Promise.all(Array.from({ length: REWIND_RELEASE_BATCH + 2 }, (_, i) => seedUser(`Игрок ${i}`, { tgId: 3000 + i, communityId: w.communityId })));
  await db().update(users).set({ pmAvailable: true });
  // Переключатель уведомлений не мешает: сообщение раз в год. Не получает только тот, кому бот написать не может.
  await db().update(users).set({ notificationsEnabled: false }).where(eq(users.id, extra[1].id));
  await db().update(users).set({ pmAvailable: false }).where(eq(users.id, extra[0].id));
  const [group] = await db().select().from(communities).where(eq(communities.id, w.communityId));
  const recipients = 3 + extra.length - 1;

  // До публикации: ни баннера, ни итогов, ни кнопки — у всех, кроме владельца (ADMIN_TG_ID).
  expect((await (await request('/api/me')).json() as MeDto).rewind).toBeNull();
  expect((await request('/api/rewind/2026')).status).toBe(404);
  expect((await request('/api/rewind/2026/release')).status).toBe(404);
  expect((await request('/api/rewind/2026/release', w.player, { confirm: 'publish' })).status).toBe(404);
  expect((await (await request('/api/me', w.admin)).json() as MeDto).rewind).toEqual({ year: 2026, published: false, canPublish: true });
  expect((await request('/api/rewind/2026', w.admin)).status).toBe(200);
  expect(await (await request('/api/rewind/2026/release', w.admin)).json()).toEqual({ year: 2026, publishedAt: null, recipients, groups: 1, sent: 0, done: false });
  expect((await request('/api/rewind/2026/release', w.admin, {})).status).toBe(400);
  expect(w.tg.sent).toEqual([]);

  // Публикация: первая порция сразу, остальное — крон.
  const published = await (await request('/api/rewind/2026/release', w.admin, { confirm: 'publish' })).json() as RewindReleaseDto;
  expect(published).toMatchObject({ publishedAt: w.clock.now, recipients, sent: REWIND_RELEASE_BATCH, done: false });
  // Первым — пост в чат группы, потом личные сообщения.
  expect(w.tg.sent[0]).toMatchObject({ chatId: group.tgChatId });
  expect(w.tg.sent[0].html).toContain('У каждого свои итоги');
  expect(w.tg.sent[1].html).toContain('Вышел рекап 2026 года');
  expect(w.tg.sent[1].keyboard?.inline_keyboard[0][0]).toMatchObject({ text: 'Смотреть итоги года' });
  expect((await request('/api/rewind/2026/release', w.admin, { confirm: 'publish' })).status).toBe(409);
  await continueRewindReleases({ db: db(), tg: w.tg, env: { BOT_USERNAME: 'bot', MINIAPP_SHORT_NAME: 'app' } });
  await continueRewindReleases({ db: db(), tg: w.tg, env: { BOT_USERNAME: 'bot', MINIAPP_SHORT_NAME: 'app' } });
  const chats = w.tg.sent.map(m => m.chatId).filter(id => id !== group.tgChatId);
  expect(w.tg.sent.filter(m => m.chatId === group.tgChatId).length).toBe(1);
  expect(chats.length).toBe(recipients);
  expect(new Set(chats).size).toBe(recipients);
  expect(chats).not.toContain(3000);
  expect(await (await request('/api/rewind/2026/release', w.admin)).json()).toMatchObject({ sent: recipients, done: true });

  // После публикации итоги и баннер видны всем, кнопки больше нет.
  expect((await (await request('/api/me')).json() as MeDto).rewind).toEqual({ year: 2026, published: true, canPublish: false });
  expect((await request('/api/rewind/2026')).status).toBe(200);
  expect((await (await request('/api/me', w.admin)).json() as MeDto).rewind).toEqual({ year: 2026, published: true, canPublish: false });
});

test('a failed Telegram send stops the batch and the next cron run resumes without repeats', async () => {
  w.clock.now = Date.parse('2026-12-23T07:00:00Z');
  await db().update(users).set({ pmAvailable: true });
  await publishRewind(db(), 2026, w.clock.now);
  const [group] = await db().select().from(communities).where(eq(communities.id, w.communityId));
  const env = { BOT_USERNAME: 'bot', MINIAPP_SHORT_NAME: 'app' };
  const send = w.tg.sendMessage.bind(w.tg);
  let calls = 0;
  w.tg.sendMessage = async (chatId, html, o) => { if (++calls === 3) throw new Error('network'); return send(chatId, html, o); };
  await continueRewindReleases({ db: db(), tg: w.tg, env });
  expect(w.tg.sent.length).toBe(2);
  await continueRewindReleases({ db: db(), tg: w.tg, env });
  expect(w.tg.sent.map(m => m.chatId).sort((a, b) => a - b)).toEqual([group.tgChatId, 1, 2001, 2002].sort((a, b) => a - b));
});
