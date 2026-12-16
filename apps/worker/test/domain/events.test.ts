import { eq } from 'drizzle-orm';
import { events, signups } from '../../src/db/schema';
import {
  addGuest, addMembers, cancelEvent, createEvent, joinEvent, leaveEvent, loadQueue, moveEvent, removeSignup, scheduleEvent,
  type Deps,
} from '../../src/domain/events';
import { MAX_GUESTS_PER_PLAYER } from '@altynka/core';
import { FakeSync } from '../fakes/fakeSync';
import { db, seedCommunity, seedUser } from '../helpers';

let d: Deps & { sync: FakeSync };
let communityId: number;
let organizerId: number;

beforeEach(async () => {
  d = { db: db(), now: 1_000_000, sync: new FakeSync() };
  communityId = (await seedCommunity()).id;
  organizerId = (await seedUser('Орг', { communityId, role: 'organizer' })).id;
});

const seedEvent = () => createEvent(d, { communityId, date: '2026-11-07', comment: null, createdBy: organizerId });
const seedUsers = (n: number) => Promise.all(Array.from({ length: n }, (_, i) => seedUser(`Игрок${i + 1}`, { communityId })));
const lastReq = () => d.sync.calls.at(-1)!.req;

test('createEvent requests the event message and a personal announcement', async () => {
  const ev = await seedEvent();
  expect(d.sync.calls).toEqual([{ eventId: ev, req: { parts: ['event'], notices: [{ kind: 'announced' }] } }]);
});

test('11th joiner lands in reserve, positions are 1-based', async () => {
  const ev = await seedEvent();
  const us = await seedUsers(11);
  for (const u of us.slice(0, 10)) expect((await joinEvent(d, ev, u.id)).kind).toBe('main');
  expect(await joinEvent(d, ev, us[10].id)).toEqual({ kind: 'reserve', position: 1, restored: false });
});

test('join twice keeps one signup', async () => {
  const ev = await seedEvent();
  const [u] = await seedUsers(1);
  await joinEvent(d, ev, u.id);
  expect(await joinEvent(d, ev, u.id)).toEqual({ kind: 'already', position: 1, inMain: true });
  expect((await loadQueue(d.db, ev)).main).toHaveLength(1);
});

test('concurrent joins get unique consecutive seqs', async () => {
  const ev = await seedEvent();
  const us = await seedUsers(15);
  await Promise.all(us.map(u => joinEvent(d, ev, u.id)));
  const q = await loadQueue(d.db, ev);
  expect([...q.main, ...q.reserve].map(s => s.seq).sort((a, b) => a - b)).toEqual(
    Array.from({ length: 15 }, (_, i) => i + 1),
  );
});

test('concurrent double tap by the same user keeps one signup', async () => {
  const ev = await seedEvent();
  const [u] = await seedUsers(1);
  const r = await Promise.all([joinEvent(d, ev, u.id), joinEvent(d, ev, u.id)]);
  expect(r.map(x => x.kind).sort()).toEqual(['already', 'main']);
  expect((await loadQueue(d.db, ev)).main).toHaveLength(1);
});

test('leaving main promotes first reservist and emits notice', async () => {
  const ev = await seedEvent();
  const us = await seedUsers(11);
  for (const u of us) await joinEvent(d, ev, u.id);
  expect(await leaveEvent(d, ev, us[0].id)).toEqual({ kind: 'left' });
  const q = await loadQueue(d.db, ev);
  expect(q.main.map(s => s.userId)).toContain(us[10].id);
  expect(lastReq().notices).toEqual([{ kind: 'promoted', signupIds: [q.main.at(-1)!.id] }]);
});

test('leave when not signed up', async () => {
  const ev = await seedEvent();
  const [u] = await seedUsers(1);
  expect(await leaveEvent(d, ev, u.id)).toEqual({ kind: 'not_in' });
});

test('rejoin within 2 minutes restores the old place, later goes to the end', async () => {
  const ev = await seedEvent();
  const us = await seedUsers(3);
  for (const u of us) await joinEvent(d, ev, u.id);
  await leaveEvent(d, ev, us[0].id);
  expect(await joinEvent({ ...d, now: d.now + 60_000 }, ev, us[0].id)).toEqual({ kind: 'main', position: 1, restored: true });
  await leaveEvent({ ...d, now: d.now + 70_000 }, ev, us[0].id);
  expect(await joinEvent({ ...d, now: d.now + 300_000 }, ev, us[0].id)).toEqual({ kind: 'main', position: 3, restored: false });
});

test('schedule 2h promotes 11-15 in one notice; back to 1h demotes them', async () => {
  const ev = await seedEvent();
  const us = await seedUsers(16);
  for (const u of us) await joinEvent(d, ev, u.id);
  expect(await scheduleEvent(d, ev, { startTime: '21:00', durationHours: 2, place: 'Шанырак' })).toBe('ok');
  const n = lastReq().notices!;
  expect(n).toContainEqual({ kind: 'scheduled' });
  expect(n.find(x => x.kind === 'promoted')).toMatchObject({ signupIds: expect.any(Array) });
  expect((n.find(x => x.kind === 'promoted') as { signupIds: number[] }).signupIds).toHaveLength(5);
  expect((await loadQueue(d.db, ev)).main).toHaveLength(15);
  const [row] = await d.db.select().from(events).where(eq(events.id, ev));
  expect(row).toMatchObject({ status: 'scheduled', startTime: '21:00', durationHours: 2, place: 'Шанырак', baseLimit: 15 });
  await scheduleEvent(d, ev, { startTime: '21:00', durationHours: 1, place: 'Шанырак' });
  expect((lastReq().notices!.find(x => x.kind === 'demoted') as { signupIds: number[] }).signupIds).toHaveLength(5);
});

test('saving the same schedule again emits no notice; editing carries the original details', async () => {
  const ev = await seedEvent();
  const first = { startTime: '21:00', durationHours: 1 as const, place: 'Поле' };
  await scheduleEvent(d, ev, first);
  const calls = d.sync.calls.length;
  await scheduleEvent(d, ev, first);
  expect(d.sync.calls).toHaveLength(calls);
  await scheduleEvent(d, ev, { ...first, startTime: '22:00' });
  expect(lastReq().notices).toContainEqual({ kind: 'scheduled', previous: { date: '2026-11-07', ...first } });
});


test('moving a collecting match changes only the day and tells what it was', async () => {
  const ev = await seedEvent();
  const [u] = await seedUsers(1);
  await joinEvent(d, ev, u.id);
  expect(await moveEvent(d, ev, '2026-11-08')).toBe('ok');
  const [row] = await d.db.select().from(events).where(eq(events.id, ev));
  expect(row).toMatchObject({ date: '2026-11-08', status: 'collecting', startTime: null });
  expect(lastReq()).toEqual({ parts: ['event'], notices: [{ kind: 'scheduled', previous: { date: '2026-11-07', startTime: null, durationHours: null, place: null } }] });
  expect((await loadQueue(d.db, ev)).main.map(s => s.userId)).toEqual([u.id]);
  const calls = d.sync.calls.length;
  expect(await moveEvent(d, ev, '2026-11-08')).toBe('ok');
  expect(d.sync.calls).toHaveLength(calls);
});

test('a scheduled match moves with its time; past days and started or cancelled matches are refused', async () => {
  const ev = await seedEvent();
  await scheduleEvent(d, ev, { startTime: '21:00', durationHours: 1, place: 'Поле' });
  const late = { ...d, now: Date.parse('2026-11-07T15:30:00Z') }; // 21:30 в Алматы
  expect(await moveEvent(late, ev, '2026-11-06')).toBe('past_date');
  expect(await moveEvent(d, ev, '2026-11-14')).toBe('ok');
  expect(lastReq().notices).toEqual([{ kind: 'scheduled', previous: { date: '2026-11-07', startTime: '21:00', durationHours: 1, place: 'Поле' } }]);
  const [row] = await d.db.select().from(events).where(eq(events.id, ev));
  expect(row).toMatchObject({ date: '2026-11-14', startTime: '21:00', status: 'scheduled' });
  const other = await seedEvent();
  await scheduleEvent(d, other, { startTime: '20:00', durationHours: 1, place: null });
  expect(await moveEvent({ ...d, now: Date.parse('2026-11-07T10:00:00Z') }, other, '2026-11-07')).toBe('ok');
  await d.db.update(events).set({ date: '2026-11-08' }).where(eq(events.id, other));
  // Сегодня, но время начала уже прошло.
  expect(await moveEvent({ ...d, now: Date.parse('2026-11-07T16:00:00Z') }, other, '2026-11-07')).toBe('past_start');
  await cancelEvent(d, other);
  expect(await moveEvent(d, other, '2026-11-21')).toBe('closed');
  expect(await moveEvent(d, 9999, '2026-11-21')).toBe('not_found');
});

test('guest queues like a player; inviter or organizer can remove, others cannot', async () => {
  const ev = await seedEvent();
  const [inviter, stranger] = await seedUsers(2);
  await joinEvent(d, ev, inviter.id);
  const g = await addGuest(d, ev, inviter.id, 'Ержан');
  expect(g).toMatchObject({ kind: 'main', position: 2 });
  const gid = (g as { signupId: number }).signupId;
  expect(await removeSignup(d, gid, { userId: stranger.id, role: 'player' })).toBe('forbidden');
  expect(await removeSignup(d, gid, { userId: inviter.id, role: 'player' })).toBe('ok');
  const g2 = (await addGuest(d, ev, inviter.id, 'Ержан')) as { signupId: number };
  expect(await removeSignup(d, g2.signupId, { userId: organizerId, role: 'organizer' })).toBe('ok');
});

test('player cannot remove another player, organizer can', async () => {
  const ev = await seedEvent();
  const [a, b] = await seedUsers(2);
  await joinEvent(d, ev, a.id);
  const sid = (await loadQueue(d.db, ev)).main[0].id;
  expect(await removeSignup(d, sid, { userId: b.id, role: 'player' })).toBe('forbidden');
  expect(await removeSignup(d, sid, { userId: organizerId, role: 'organizer' })).toBe('ok');
  expect((await loadQueue(d.db, ev)).main).toHaveLength(0);
});

test('list is frozen once status is billing', async () => {
  const ev = await seedEvent();
  const [a, b] = await seedUsers(2);
  await joinEvent(d, ev, a.id);
  await d.db.update(events).set({ status: 'billing' }).where(eq(events.id, ev));
  expect(await joinEvent(d, ev, b.id)).toEqual({ kind: 'closed' });
  expect(await leaveEvent(d, ev, a.id)).toEqual({ kind: 'closed' });
  expect(await addGuest(d, ev, a.id, 'Гость')).toEqual({ kind: 'closed' });
});

test('cancel emits cancelled notice', async () => {
  const ev = await seedEvent();
  expect(await cancelEvent(d, ev)).toBe('ok');
  expect(lastReq()).toEqual({ parts: ['event'], notices: [{ kind: 'cancelled' }] });
  expect(await cancelEvent(d, ev)).toBe('closed');
  expect(await joinEvent(d, 9999, organizerId)).toEqual({ kind: 'not_found' });
});

test('the same guest added twice by one inviter is kept once, even on a double tap', async () => {
  const ev = await seedEvent();
  const [inviter, other] = await seedUsers(2);
  expect(await addGuest(d, ev, inviter.id, 'Ержан')).toMatchObject({ kind: 'main' });
  expect(await addGuest(d, ev, inviter.id, 'Ержан')).toEqual({ kind: 'duplicate' });
  const both = await Promise.all([addGuest(d, ev, inviter.id, 'Асет'), addGuest(d, ev, inviter.id, 'Асет')]);
  expect(both.filter(r => r.kind === 'duplicate')).toHaveLength(1);
  expect(await addGuest(d, ev, other.id, 'Ержан')).toMatchObject({ kind: 'main' });
  expect((await loadQueue(d.db, ev)).main.map(s => s.guestName)).toEqual(['Ержан', 'Асет', 'Ержан']);
});

test('a player brings at most MAX_GUESTS_PER_PLAYER friends; a removed guest frees the slot; organizers are not limited', async () => {
  const ev = await seedEvent();
  const [inviter] = await seedUsers(1);
  for (let i = 1; i <= MAX_GUESTS_PER_PLAYER; i++) expect(await addGuest(d, ev, inviter.id, `Друг${i}`)).toMatchObject({ kind: 'main' });
  const calls = d.sync.calls.length;
  expect(await addGuest(d, ev, inviter.id, 'Лишний')).toEqual({ kind: 'guest_limit' });
  // Nothing was queued and nobody got a "moved to reserve" message.
  expect(d.sync.calls).toHaveLength(calls);
  const first = (await loadQueue(d.db, ev)).main.find(s => s.guestName === 'Друг1')!;
  expect(await removeSignup(d, first.id, { userId: inviter.id, role: 'player' })).toBe('ok');
  expect(await addGuest(d, ev, inviter.id, 'Лишний')).toMatchObject({ kind: 'main' });
  for (let i = 1; i <= MAX_GUESTS_PER_PLAYER + 2; i++) expect((await addGuest(d, ev, organizerId, `Гость${i}`, { unlimited: true })).kind).not.toBe('guest_limit');
});

describe('addMembers', () => {
  test('records two groupmates in pick order with added_by and one sync', async () => {
    const ev = await seedEvent();
    const [actor, b, c] = await seedUsers(3);
    await joinEvent(d, ev, actor.id);
    const calls = d.sync.calls.length;
    const r = await addMembers(d, ev, actor.id, [c.id, b.id]);
    if (r.kind !== 'ok') throw new Error(r.kind);
    expect(r.skipped).toEqual([]);
    const q = await loadQueue(d.db, ev);
    const byUser = new Map(q.main.map(s => [s.userId, s]));
    expect(byUser.get(c.id)!.seq).toBeLessThan(byUser.get(b.id)!.seq);
    expect([byUser.get(c.id)!.addedBy, byUser.get(b.id)!.addedBy]).toEqual([actor.id, actor.id]);
    expect(r.added).toEqual([
      { userId: c.id, signupId: byUser.get(c.id)!.id, kind: 'main', position: 2 },
      { userId: b.id, signupId: byUser.get(b.id)!.id, kind: 'main', position: 3 },
    ]);
    expect(d.sync.calls).toHaveLength(calls + 1);
    expect(lastReq().notices).toContainEqual({ kind: 'added', signupIds: [byUser.get(c.id)!.id, byUser.get(b.id)!.id], byUserId: actor.id });
  });

  test('skips the already signed up, outsiders and the actor', async () => {
    const ev = await seedEvent();
    const [actor, b] = await seedUsers(2);
    const outsider = await seedUser('Чужой');
    await joinEvent(d, ev, b.id);
    const calls = d.sync.calls.length;
    expect(await addMembers(d, ev, actor.id, [b.id, outsider.id, actor.id])).toEqual({ kind: 'ok', added: [], skipped: [
      { userId: b.id, reason: 'already_signed_up' }, { userId: outsider.id, reason: 'not_found' }, { userId: actor.id, reason: 'self' },
    ] });
    expect(d.sync.calls).toHaveLength(calls);
  });

  test('concurrent addMembers for the same person keep one signup', async () => {
    const ev = await seedEvent();
    const [a1, a2, target] = await seedUsers(3);
    const rs = await Promise.all([addMembers(d, ev, a1.id, [target.id]), addMembers(d, ev, a2.id, [target.id])]);
    const all = rs.flatMap(r => r.kind === 'ok' ? [...r.added.map(() => 'added'), ...r.skipped.map(x => x.reason)] : [r.kind]);
    expect(all.sort()).toEqual(['added', 'already_signed_up']);
    expect((await loadQueue(d.db, ev)).main).toHaveLength(1);
  });

  test('a member who just left is restored to the old place when added', async () => {
    const ev = await seedEvent();
    const [actor, target, other] = await seedUsers(3);
    await joinEvent(d, ev, target.id);
    await joinEvent(d, ev, other.id);
    const seq = (await loadQueue(d.db, ev)).main[0].seq;
    await leaveEvent(d, ev, target.id);
    await addMembers({ ...d, now: d.now + 60_000 }, ev, actor.id, [target.id]);
    const row = (await loadQueue(d.db, ev)).main.find(s => s.userId === target.id)!;
    expect([row.seq, row.addedBy]).toEqual([seq, actor.id]);
  });

  test('the adder removes the added player like a leave; others cannot', async () => {
    const ev = await seedEvent();
    await scheduleEvent(d, ev, { startTime: '21:00', durationHours: 1, place: null });
    const players = await seedUsers(11);
    const [actor, stranger] = await seedUsers(2);
    const r = await addMembers(d, ev, actor.id, [players[0].id]);
    for (const u of players.slice(1)) await joinEvent(d, ev, u.id);
    const sid = (r as { added: { signupId: number }[] }).added[0].signupId;
    expect(await removeSignup(d, sid, { userId: stranger.id, role: 'player' })).toBe('forbidden');
    expect(await removeSignup(d, sid, { userId: actor.id, role: 'player' })).toBe('ok');
    const [row] = await d.db.select().from(signups).where(eq(signups.id, sid));
    expect(row.leftAt).toBe(d.now);
    expect(lastReq().notices).toContainEqual({ kind: 'promoted', signupIds: [expect.any(Number)] });
  });

  test('a closed match returns closed', async () => {
    const ev = await seedEvent();
    const [actor, b] = await seedUsers(2);
    await cancelEvent(d, ev);
    expect(await addMembers(d, ev, actor.id, [b.id])).toEqual({ kind: 'closed' });
  });
});
