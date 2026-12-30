import { eq } from 'drizzle-orm';
import { events, matchReviews } from '../../src/db/schema';
import { addMembers, getEvent, joinEvent, leaveEvent } from '../../src/domain/events';
import { startGameSession } from '../../src/domain/gameStart';
import { upsertBill } from '../../src/domain/bills';
import { listEvents } from '../../src/domain/eventView';
import { AUTO_CLOSE_DELAY_MS, FINISH_REMINDER_DELAY_MS, followUpMatches } from '../../src/domain/matchFollowup';
import type { FakeSync } from '../fakes/fakeSync';
import { seedUser } from '../helpers';
import { gameFixture } from './gameFixture';

// gameFixture: 8 ноября 2026, 20:00–22:00 по Алматы = 15:00–17:00 UTC.
const KICKOFF = Date.parse('2026-11-08T15:00:00Z');
const END = Date.parse('2026-11-08T17:00:00Z');
const notices = (sync: FakeSync) => sync.calls.flatMap(c => c.req.notices ?? []);

test('after kickoff a match nobody started is closed for players joining or leaving, the organizer still adds people', async () => {
  const w = await gameFixture(2);
  const late = await seedUser('Опоздал', { communityId: w.community.id });
  const extra = await seedUser('Друг', { communityId: w.community.id });
  w.d.now = KICKOFF + 60_000;
  expect(await joinEvent(w.d, w.eventId, late.id)).toEqual({ kind: 'closed' });
  expect(await leaveEvent(w.d, w.eventId, w.people[1].id)).toEqual({ kind: 'closed' });
  expect((await addMembers(w.d, w.eventId, w.people[1].id, [extra.id])).kind).toBe('closed');
  expect((await addMembers(w.d, w.eventId, w.actorId, [extra.id], { manager: true })).kind).toBe('ok');
  // Удаление данных выводит из записи и после начала.
  expect(await leaveEvent(w.d, w.eventId, w.people[2].id, { afterKickoff: true })).toEqual({ kind: 'left' });
});

test('a fee can be set without a started session once the slot is over, and the match moves to the past', async () => {
  const w = await gameFixture(2);
  const input = { receiverUserId: w.actorId, receiverKaspiPhone: '+77071234567', fieldAmount: 12000, extras: [], participantSignupIds: w.ids };
  w.d.now = END - 60_000;
  expect((await upsertBill(w.d, w.eventId, input, w.actorId)).kind).toBe('not_started');
  w.d.now = END + 60_000;
  expect((await upsertBill(w.d, w.eventId, input, w.actorId)).kind).toBe('ok');
  const list = await listEvents(w.d.db, [w.community], w.actorId, w.d.now);
  expect(list.active.map(e => e.id)).not.toContain(w.eventId);
  expect(list.past.map(e => e.id)).toContain(w.eventId);
});

test('an hour after the slot the organizer gets one reminder, a day later the unstarted match is archived', async () => {
  const w = await gameFixture(2);
  const sync = w.d.sync as FakeSync;
  w.d.now = END + FINISH_REMINDER_DELAY_MS - 1;
  expect((await followUpMatches(w.d)).reminded).toBe(0);
  w.d.now = END + FINISH_REMINDER_DELAY_MS;
  expect((await followUpMatches(w.d)).reminded).toBe(1);
  expect((await followUpMatches(w.d)).reminded).toBe(0);
  expect(notices(sync).filter(n => n.kind === 'finish_reminder')).toHaveLength(1);
  w.d.now = END + AUTO_CLOSE_DELAY_MS;
  expect(await followUpMatches(w.d)).toMatchObject({ closed: 1 });
  expect((await getEvent(w.d.db, w.eventId))!.status).toBe('closed');
  const list = await listEvents(w.d.db, [w.community], w.actorId, w.d.now);
  expect(list.past.map(e => e.id)).toContain(w.eventId);
  // Взнос по закрытому так матчу всё ещё выставляется.
  expect((await upsertBill(w.d, w.eventId, { receiverUserId: w.actorId, receiverKaspiPhone: '+77071234567', fieldAmount: 12000, extras: [], participantSignupIds: w.ids }, w.actorId)).kind).toBe('ok');
});

test('a started session left open is finished a day after the slot and opens the review', async () => {
  const w = await gameFixture(2);
  w.d.now = KICKOFF;
  await startGameSession(w.d, w.eventId, w.actorId, { requestId: 'start', expectedRevision: 0 });
  w.d.now = END + AUTO_CLOSE_DELAY_MS;
  expect(await followUpMatches(w.d)).toMatchObject({ finished: 1 });
  expect((await getEvent(w.d.db, w.eventId))!.completedAt).not.toBeNull();
  expect(await w.d.db.select().from(matchReviews).where(eq(matchReviews.eventId, w.eventId))).toHaveLength(1);
});

test('a session that ended more than a week ago is not finished by itself', async () => {
  const w = await gameFixture(2);
  w.d.now = KICKOFF;
  await startGameSession(w.d, w.eventId, w.actorId, { requestId: 'start', expectedRevision: 0 });
  w.d.now = END + 8 * 24 * 3600_000;
  expect(await followUpMatches(w.d)).toMatchObject({ finished: 0 });
  expect((await getEvent(w.d.db, w.eventId))!.completedAt).toBeNull();
});

test('a signup without a time is cancelled silently a day after its date', async () => {
  const w = await gameFixture(2);
  await w.d.db.update(events).set({ status: 'collecting', startTime: null, durationHours: null }).where(eq(events.id, w.eventId));
  const sync = w.d.sync as FakeSync;
  const before = sync.calls.length;
  w.d.now = Date.parse('2026-11-09T19:00:00Z') + AUTO_CLOSE_DELAY_MS;
  expect(await followUpMatches(w.d)).toMatchObject({ cancelled: 1, reminded: 0 });
  expect((await getEvent(w.d.db, w.eventId))!.status).toBe('cancelled');
  expect(sync.calls.slice(before).flatMap(c => c.req.notices ?? [])).toEqual([]);
});

test('leaving the main roster less than a day before kickoff tells the organizer, with published teams noted', async () => {
  const w = await gameFixture(2);
  const sync = w.d.sync as FakeSync;
  w.d.now = KICKOFF - 3 * 3600_000;
  expect(await leaveEvent(w.d, w.eventId, w.people[3].id)).toEqual({ kind: 'left' });
  expect(notices(sync)).toContainEqual({ kind: 'late_leave', userId: w.people[3].id, teamsPublished: true });
});

test('leaving earlier than a day before kickoff is not reported', async () => {
  const w = await gameFixture(2);
  const sync = w.d.sync as FakeSync;
  w.d.now = KICKOFF - 25 * 3600_000;
  expect(await leaveEvent(w.d, w.eventId, w.people[3].id)).toEqual({ kind: 'left' });
  expect(notices(sync).some(n => n.kind === 'late_leave')).toBe(false);
});
