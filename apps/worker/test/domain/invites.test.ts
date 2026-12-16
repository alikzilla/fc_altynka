import { eq } from 'drizzle-orm';
import { INVITE_TTL_MS, MAX_GUESTS_PER_PLAYER } from '@altynka/core';
import { signups } from '../../src/db/schema';
import { addGuest, createEvent, joinEvent, loadQueue, type Deps } from '../../src/domain/events';
import { claimInvite, createInvite, expireDueInvites, expireInvites, invitePreview, nextInviteExpiry } from '../../src/domain/invites';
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
const row = async (id: number) => (await d.db.select().from(signups).where(eq(signups.id, id)))[0];
type Created = Extract<Awaited<ReturnType<typeof createInvite>>, { token: string }>;
const invite = async (ev: number, by: number, name = 'Ержан') => (await createInvite(d, ev, by, name, { unlimited: false })) as Created;

test('an invite takes a place right away and the friend claims it under their profile', async () => {
  const ev = await seedEvent();
  const inviter = await seedUser('Игрок', { communityId });
  const friend = await seedUser('Друг');
  const r = await invite(ev, inviter.id);
  expect(r).toMatchObject({ kind: 'main', position: 1, expiresAt: d.now + INVITE_TTL_MS });
  expect(r.token).toMatch(/^[A-Za-z0-9_-]{22}$/);
  expect(d.sync.calls.at(-1)).toMatchObject({ eventId: ev, req: { parts: ['event'] } });
  expect(await invitePreview(d.db, r.token, d.now)).toMatchObject({ eventId: ev, inviterName: 'Игрок', state: 'open', expiresAt: r.expiresAt });
  expect(await claimInvite(d, r.token, friend.id)).toEqual({ kind: 'ok', eventId: ev });
  expect(await row(r.signupId)).toMatchObject({ userId: friend.id, guestName: null, inviteToken: null, inviteExpiresAt: null, invitedBy: inviter.id, leftAt: null });
  expect(await invitePreview(d.db, r.token, d.now)).toBeNull();
});

test('a second claim of the same link gets invite_used', async () => {
  const ev = await seedEvent();
  const inviter = await seedUser('Игрок', { communityId });
  const [a, b] = [await seedUser('Первый'), await seedUser('Второй')];
  const r = await invite(ev, inviter.id);
  const results = await Promise.all([claimInvite(d, r.token, a.id), claimInvite(d, r.token, b.id)]);
  expect(results.map(x => x.kind).sort()).toEqual(['invite_used', 'ok']);
});

test('the inviter opening their own link gets own_invite; an already signed up person keeps the invite unused', async () => {
  const ev = await seedEvent();
  const inviter = await seedUser('Игрок', { communityId });
  const member = await seedUser('Участник', { communityId });
  await joinEvent(d, ev, member.id);
  const r = await invite(ev, inviter.id);
  expect((await claimInvite(d, r.token, inviter.id)).kind).toBe('own_invite');
  expect(await claimInvite(d, r.token, member.id)).toEqual({ kind: 'already_signed_up', eventId: ev });
  expect((await row(r.signupId)).inviteToken).toBe(r.token);
});

test('an invite expires after ten minutes and the reserve moves up', async () => {
  const ev = await seedEvent();
  const players = await Promise.all(Array.from({ length: 10 }, (_, i) => seedUser(`Игрок${i + 1}`, { communityId })));
  for (const p of players.slice(0, 9)) await joinEvent(d, ev, p.id);
  const r = await invite(ev, players[0].id);
  await joinEvent(d, ev, players[9].id);
  const reserveId = (await loadQueue(d.db, ev)).reserve[0].id;
  expect(await nextInviteExpiry(d.db, ev)).toBe(r.expiresAt);
  d.now += INVITE_TTL_MS - 1;
  expect(await expireInvites(d, ev)).toBeNull();
  d.now += 1;
  expect(await expireInvites(d, ev)).toEqual([{ kind: 'promoted', signupIds: [reserveId] }]);
  expect((await row(r.signupId)).leftAt).toBe(r.expiresAt);
  expect(await expireInvites(d, ev)).toBeNull();
  expect(await nextInviteExpiry(d.db, ev)).toBeNull();
  expect(await invitePreview(d.db, r.token, d.now)).toMatchObject({ state: 'expired' });
});

test('claiming after the deadline expires the invite at once', async () => {
  const ev = await seedEvent();
  const players = await Promise.all(Array.from({ length: 10 }, (_, i) => seedUser(`Игрок${i + 1}`, { communityId })));
  for (const p of players.slice(0, 9)) await joinEvent(d, ev, p.id);
  const r = await invite(ev, players[0].id);
  await joinEvent(d, ev, players[9].id);
  d.now += INVITE_TTL_MS;
  expect(await claimInvite(d, r.token, (await seedUser('Друг')).id)).toEqual({ kind: 'invite_expired', eventId: ev });
  expect((await row(r.signupId)).leftAt).toBe(r.expiresAt);
  expect(d.sync.calls.at(-1)!.req.notices).toEqual([{ kind: 'promoted', signupIds: [(await loadQueue(d.db, ev)).main.at(-1)!.id] }]);
});

test('a player invites at most three friends, an organizer more', async () => {
  const ev = await seedEvent();
  const inviter = await seedUser('Игрок', { communityId });
  await addGuest(d, ev, inviter.id, 'Старый');
  for (let i = 1; i < MAX_GUESTS_PER_PLAYER; i++) expect((await invite(ev, inviter.id, `Друг${i}`)).token).toBeTruthy();
  expect(await createInvite(d, ev, inviter.id, 'Лишний', { unlimited: false })).toEqual({ kind: 'guest_limit' });
  for (let i = 0; i < MAX_GUESTS_PER_PLAYER + 1; i++) expect((await createInvite(d, ev, organizerId, `Гость${i}`, { unlimited: true })).kind).toBe('main');
});

test('an outsider cannot invite and a missing link is not found', async () => {
  const ev = await seedEvent();
  const outsider = await seedUser('Чужой');
  expect(await createInvite(d, ev, outsider.id, 'Друг', { unlimited: false })).toEqual({ kind: 'not_found' });
  expect((await claimInvite(d, 'AAAAAAAAAAAAAAAAAAAAAA', outsider.id)).kind).toBe('not_found');
});

test('the cron releases overdue invites of every match and syncs each', async () => {
  const [a, b] = [await seedEvent(), await seedEvent()];
  const inviter = await seedUser('Игрок', { communityId });
  await invite(a, inviter.id);
  await invite(b, inviter.id);
  d.sync.calls = [];
  expect(await expireDueInvites(d)).toBe(0);
  d.now += INVITE_TTL_MS;
  expect(await expireDueInvites(d)).toBe(2);
  expect(d.sync.calls.map(c => c.eventId).sort()).toEqual([a, b].sort());
  expect(await expireDueInvites(d)).toBe(0);
});
