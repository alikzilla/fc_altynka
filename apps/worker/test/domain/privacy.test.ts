import { env } from 'cloudflare:test';
import { eq } from 'drizzle-orm';
import { activity, pollVotes, postPolls, postSaves, storyViews, teamMatches, matchRequests, wantedAds, wantedResponses, availabilityDays, billLines, bills, communities, blocks, comments, media, userPostReactions, userPosts, events, feedPosts, feedReactions, follows, joinRequests, matchParticipants, memberships, playerVotes, reports, signups, skillAssessments, users } from '../../src/db/schema';
import { addMembers, createEvent, joinEvent } from '../../src/domain/events';
import { DELETED_NAME, deleteMyData } from '../../src/domain/privacy';
import { claimInvite, createInvite } from '../../src/domain/invites';
import { FakeSync } from '../fakes/fakeSync';
import { db, seedCommunity, seedUser, setMemberProfile } from '../helpers';
import { reviewedMatch, vote } from './awardsFixture';

const NOW = Date.UTC(2026, 10, 24, 12);
let communityId: number;
let sync: FakeSync;
const deps = () => ({ db: db(), now: NOW, sync });
const userRow = async (id: number) => (await db().select().from(users).where(eq(users.id, id)))[0];

beforeEach(async () => { communityId = (await seedCommunity()).id; sync = new FakeSync(); });

async function player(name: string, tgId: number) {
  const u = await seedUser(name, { communityId, tgId });
  await setMemberProfile(u.id, { lastName: 'Сатпаев', username: `${name.toLowerCase()}_tg`, kaspiPhone: '+77071234567', photoUrl: 'https://t.me/i/p.jpg', playingPosition: 'forward', dominantFoot: 'left', notificationsEnabled: true, pmAvailable: true, profileCompletedAt: 1 });
  return u;
}

test('the profile is wiped and detached from Telegram; the next sign-in starts from scratch', async () => {
  const u = await player('Тимур', 501);
  await env.DB.prepare('INSERT INTO skill_assessments(user_id, teamwork, dribbling, technique, shooting, stamina, physical, passing, defending, created_at) VALUES (?,5,5,5,5,5,5,5,5,0)').bind(u.id).run();
  await db().insert(availabilityDays).values({ userId: u.id, date: '2026-11-25', status: 'yes', parts: '[]', updatedAt: 0 } as never);
  await db().update(memberships).set({ reigningMvp: true }).where(eq(memberships.userId, u.id));
  expect(await deleteMyData(deps(), u.id)).toEqual({ kind: 'deleted' });
  const row = await userRow(u.id);
  expect(row).toMatchObject({
    tgId: -u.id, firstName: DELETED_NAME, displayName: DELETED_NAME, lastName: null, username: null, kaspiPhone: null, photoUrl: null,
    playingPosition: null, dominantFoot: null, notificationsEnabled: false, pmAvailable: false, profileCompletedAt: null, deletedAt: NOW,
  });
  expect(await db().select().from(skillAssessments)).toEqual([]);
  expect(await db().select().from(availabilityDays)).toEqual([]);
  // Gone from the group lists, kept for history.
  expect((await db().select().from(memberships).where(eq(memberships.userId, u.id)))[0]).toMatchObject({ active: false, injured: false, reigningMvp: false });
  // Telegram ID 501 is free again: a new sign-in gets a new, empty profile.
  const fresh = await seedUser('Новый', { tgId: 501 });
  expect(fresh.id).not.toBe(u.id);
});

test('deleting twice is harmless', async () => {
  const u = await player('Тимур', 501);
  await deleteMyData(deps(), u.id);
  expect(await deleteMyData(deps(), u.id)).toEqual({ kind: 'deleted' });
  expect(await deleteMyData(deps(), 999_999)).toEqual({ kind: 'not_found' });
});

test('upcoming signups are cancelled through the queue, so the reserve moves up and the group message refreshes', async () => {
  const u = await player('Тимур', 501);
  const other = await player('Арман', 502);
  const ev = await createEvent({ db: db(), now: NOW, sync }, { communityId, createdBy: other.id, date: '2099-12-31', comment: null });
  await db().update(events).set({ baseLimit: 1 }).where(eq(events.id, ev));
  await joinEvent(deps(), ev, u.id);
  await joinEvent(deps(), ev, other.id);
  sync.calls = [];
  await deleteMyData(deps(), u.id);
  const mine = (await db().select().from(signups).where(eq(signups.userId, u.id)))[0];
  expect(mine.leftAt).toBe(NOW);
  expect(sync.calls.some(c => c.eventId === ev)).toBe(true);
});

test('an open bill where the person receives the money blocks deletion; their own debt does not', async () => {
  const receiver = await player('Тимур', 501);
  const debtor = await player('Арман', 502);
  const ev = await createEvent({ db: db(), now: NOW, sync }, { communityId, createdBy: receiver.id, date: '2026-11-20', comment: null });
  const [bill] = await db().insert(bills).values({ eventId: ev, receiverUserId: receiver.id, fieldAmount: 20000, share: 10000, createdAt: 0 }).returning();
  await db().insert(billLines).values([{ billId: bill.id, userId: receiver.id, units: 1, amount: 10000 }, { billId: bill.id, userId: debtor.id, units: 1, amount: 10000 }] as never);
  expect(await deleteMyData(deps(), receiver.id)).toEqual({ kind: 'receiver_open_bill' });
  expect((await userRow(receiver.id)).deletedAt).toBeNull();
  // The debtor leaves; the unpaid line stays, under the anonymous name.
  expect(await deleteMyData(deps(), debtor.id)).toEqual({ kind: 'deleted' });
  expect(await db().select().from(billLines).where(eq(billLines.userId, debtor.id))).toHaveLength(1);
  // Once the bill is closed, the receiver can leave too.
  await db().update(bills).set({ status: 'closed' }).where(eq(bills.id, bill.id));
  expect(await deleteMyData(deps(), receiver.id)).toEqual({ kind: 'deleted' });
});

test('match history keeps the numbers but loses the name: participants, roster and game protocol', async () => {
  const u = await player('Тимур', 501);
  const a = await player('Арман', 502);
  const b = await player('Данияр', 503);
  const ev = await reviewedMatch(communityId, [u.id, a.id, b.id], { names: { [u.id]: 'Тимур С.', [a.id]: 'Арман', [b.id]: 'Данияр' } });
  await db().update(events).set({ gameStateJson: JSON.stringify({ teamCount: 3, roster: [{ signupId: 1, userId: u.id, name: 'Тимур С.', team: 0 }, { signupId: 2, userId: a.id, name: 'Арман', team: 1 }], games: [] }) }).where(eq(events.id, ev.id));
  await vote(ev.id, a.id, { [u.id]: 8, [b.id]: 6 });
  await deleteMyData(deps(), u.id);
  const names = await db().select({ userId: matchParticipants.userId, name: matchParticipants.name }).from(matchParticipants).where(eq(matchParticipants.eventId, ev.id));
  expect(names.find(n => n.userId === u.id)?.name).toBe(DELETED_NAME);
  expect(names.find(n => n.userId === a.id)?.name).toBe('Арман');
  const review = await env.DB.prepare('SELECT roster_json FROM match_reviews WHERE event_id = ?').bind(ev.id).first<{ roster_json: string }>();
  expect(JSON.parse(review!.roster_json).map((r: { name: string }) => r.name)).toEqual([DELETED_NAME, 'Арман', 'Данияр']);
  const state = JSON.parse((await db().select().from(events).where(eq(events.id, ev.id)))[0].gameStateJson!);
  expect(state.roster.map((r: { name: string }) => r.name)).toEqual([DELETED_NAME, 'Арман']);
  // Anonymous ratings of others stay intact.
  expect(await db().select().from(playerVotes).where(eq(playerVotes.recipientId, b.id))).toHaveLength(1);
});

test('posts about the person disappear; other posts lose the name, whole words only', async () => {
  const u = await player('Тимур', 501);
  const a = await player('Арман', 502);
  const ev = await reviewedMatch(communityId, [u.id, a.id], { names: { [u.id]: 'Тимур С.', [a.id]: 'Арман' } });
  const post = (o: Partial<typeof feedPosts.$inferInsert> & { slot: string }): typeof feedPosts.$inferInsert => ({ communityId, eventId: ev.id, kind: 'hat_trick', variant: 0, text: '', createdAt: 0, ...o });
  await db().insert(feedPosts).values([
    post({ slot: 'about', userId: u.id, text: 'Тимур С. забил три', highlightsJson: '["Тимур С."]' }),
    post({ slot: 'ceremony', userId: null, text: 'MVP — Тимур С., лучший пас — Арман. Тимуровцы рады.', highlightsJson: '["Тимур С.","Арман"]', payloadJson: JSON.stringify([{ award: 'mvp', userId: u.id, title: 'MVP', text: 'Тимур С. лучший' }]) }),
  ]);
  await db().insert(feedReactions).values([{ eventId: ev.id, slot: 'about', userId: a.id, reaction: 'fire' as never, createdAt: 0 }, { eventId: ev.id, slot: 'ceremony', userId: u.id, reaction: 'fire' as never, createdAt: 0 }]);
  await deleteMyData(deps(), u.id);
  const left = await db().select().from(feedPosts);
  expect(left.map(p => p.slot)).toEqual(['ceremony']);
  expect(left[0].text).toBe(`MVP — ${DELETED_NAME}, лучший пас — Арман. Тимуровцы рады.`);
  expect(JSON.parse(left[0].highlightsJson)).toEqual([DELETED_NAME, 'Арман']);
  expect(JSON.parse(left[0].payloadJson!)[0].text).toBe(`${DELETED_NAME} лучший`);
  // Reactions on the removed post and the person's own reactions are gone.
  expect(await db().select().from(feedReactions)).toEqual([]);
});

test('no new post is written about a deleted person when the votes close', async () => {
  const { publishClosedVotes } = await import('../../src/domain/feed');
  const [u, a, b, c] = [await player('Тимур', 501), await player('Арман', 502), await player('Данияр', 503), await player('Ерлан', 504)];
  const ev = await reviewedMatch(communityId, [u.id, a.id, b.id, c.id], { closesAt: NOW - 1 });
  // Тимур is the best rated, Арман second.
  await vote(ev.id, a.id, { [u.id]: 10, [b.id]: 7 });
  await vote(ev.id, b.id, { [u.id]: 10, [a.id]: 8 });
  await vote(ev.id, c.id, { [u.id]: 10, [a.id]: 8 });
  await vote(ev.id, u.id, { [a.id]: 8 });
  await deleteMyData(deps(), u.id);
  await publishClosedVotes(deps(), [communityId]);
  const top = (await db().select().from(feedPosts)).filter(p => p.kind === 'top_rated');
  expect(top.map(p => p.userId)).toEqual([a.id]);
});

test('deleting the adder clears added_by on signups they made', async () => {
  const adder = await player('Тимур', 601);
  const added = await player('Айдос', 602);
  const ev = await createEvent(deps(), { communityId, date: '2026-11-28', comment: null, createdBy: adder.id });
  await addMembers(deps(), ev, adder.id, [added.id]);
  expect(await deleteMyData(deps(), adder.id)).toEqual({ kind: 'deleted' });
  const [row] = await db().select().from(signups).where(eq(signups.userId, added.id));
  expect(row).toMatchObject({ leftAt: null, addedBy: null });
});

test('deleting an inviter releases their pending invite like leaving; accepted guests stay; their join requests are gone', async () => {
  const inviter = await player('Тимур', 701);
  const ev = await createEvent(deps(), { communityId, date: '2026-11-28', comment: null, createdBy: inviter.id });
  const others = await Promise.all(Array.from({ length: 9 }, (_, i) => player(`Игрок${i}`, 710 + i)));
  for (const p of others) await joinEvent(deps(), ev, p.id);
  const pending = await createInvite(deps(), ev, others[0].id, 'Ержан', { unlimited: false });
  const accepted = await createInvite(deps(), ev, inviter.id, 'Данияр', { unlimited: false });
  const mine = await createInvite(deps(), ev, inviter.id, 'Мади', { unlimited: false });
  if (!('token' in accepted) || !('token' in mine) || !('token' in pending)) throw new Error('no invite');
  const guest = await seedUser('Данияр', { tgId: 799 });
  await claimInvite(deps(), accepted.token, guest.id);
  expect(mine.kind).toBe('reserve');
  await db().insert(joinRequests).values({ communityId, userId: inviter.id, eventId: ev, status: 'pending', createdAt: NOW });
  sync.calls = [];
  expect(await deleteMyData(deps(), inviter.id)).toEqual({ kind: 'deleted' });
  const rows = await db().select().from(signups).where(eq(signups.eventId, ev));
  expect(rows.find(s => s.id === mine.signupId)!.leftAt).toBe(NOW);
  expect(rows.find(s => s.id === accepted.signupId)).toMatchObject({ userId: guest.id, invitedBy: inviter.id, leftAt: null });
  expect(rows.find(s => s.id === pending.signupId)!.leftAt).toBeNull();
  expect(await db().select().from(joinRequests).where(eq(joinRequests.userId, inviter.id))).toEqual([]);
  expect(sync.calls.some(c => c.eventId === ev)).toBe(true);
});

test('deleting a guest removes their join requests and the decider mark of others', async () => {
  const org = await player('Орг', 801);
  const guest = await seedUser('Ержан', { tgId: 802 });
  const other = await seedUser('Мади', { tgId: 803 });
  await db().insert(joinRequests).values([
    { communityId, userId: guest.id, status: 'pending', createdAt: NOW },
    { communityId, userId: other.id, status: 'declined', createdAt: NOW, decidedBy: org.id, decidedAt: NOW },
  ]);
  await deleteMyData(deps(), guest.id);
  await deleteMyData(deps(), org.id);
  expect(await db().select({ userId: joinRequests.userId, decidedBy: joinRequests.decidedBy }).from(joinRequests)).toEqual([{ userId: other.id, decidedBy: null }]);
});

test('social: follows, blocks and reports of the person go, both ways; the profile is closed again', async () => {
  const u = await player('Тимур', 501);
  const other = await seedUser('Дамир', { communityId, tgId: 502 });
  const third = await seedUser('Бекзат', { tgId: 503 });
  await db().update(users).set({ profileVisibility: 'public' }).where(eq(users.id, u.id));
  await db().insert(follows).values([
    { followerId: u.id, targetKind: 'community', targetId: communityId, createdAt: 0 },
    { followerId: other.id, targetKind: 'user', targetId: u.id, createdAt: 0 },
    { followerId: other.id, targetKind: 'user', targetId: third.id, createdAt: 0 },
  ]);
  await db().insert(blocks).values([{ blockerId: u.id, blockedId: third.id, createdAt: 0 }, { blockerId: third.id, blockedId: u.id, createdAt: 0 }]);
  await db().insert(reports).values([
    { reporterId: u.id, targetKind: 'user', targetId: third.id, reason: 'spam', createdAt: 0 },
    { reporterId: third.id, targetKind: 'user', targetId: u.id, reason: 'abuse', createdAt: 0 },
    { reporterId: third.id, targetKind: 'user', targetId: other.id, reason: 'abuse', createdAt: 0 },
  ]);
  expect(await deleteMyData(deps(), u.id)).toEqual({ kind: 'deleted' });
  expect((await userRow(u.id)).profileVisibility).toBe('groups');
  expect(await db().select().from(follows)).toEqual([{ followerId: other.id, targetKind: 'user', targetId: third.id, createdAt: 0 }]);
  expect(await db().select().from(blocks)).toEqual([]);
  expect((await db().select().from(reports)).map(r => r.targetId)).toEqual([other.id]);
});

test('own content: posts and photos go, team posts stay without the author, comments become anonymous', async () => {
  const u = await player('Тимур', 601);
  const other = await player('Ерлан', 602);
  const [own] = await db().insert(userPosts).values({ authorUserId: u.id, audience: 'groups', text: 'Мой пост', createdAt: 1 }).returning();
  const [team] = await db().insert(userPosts).values({ authorUserId: u.id, communityId, audience: 'groups', text: 'Пост команды', createdAt: 1 }).returning();
  const [theirs] = await db().insert(userPosts).values({ authorUserId: other.id, audience: 'groups', text: 'Пост Ерлана', createdAt: 1 }).returning();
  await db().insert(media).values([{ ownerUserId: u.id, key: 'a'.repeat(32), width: 1, height: 1, size: 1, data: 'AA==', postId: own.id, createdAt: 1 },
    { ownerUserId: u.id, key: 'b'.repeat(32), width: 1, height: 1, size: 1, data: 'AA==', createdAt: 1 }]);
  await db().insert(comments).values({ targetKind: 'user_post', targetId: theirs.id, authorUserId: u.id, text: 'Привет', createdAt: 1 });
  await db().insert(userPostReactions).values({ postId: theirs.id, userId: u.id, reaction: 'fire', createdAt: 1 });
  await db().insert(activity).values([{ userId: other.id, kind: 'comment', actorUserId: u.id, targetKind: 'user_post', targetId: theirs.id, createdAt: 1 },
    { userId: u.id, kind: 'follow', actorUserId: other.id, targetKind: 'user', targetId: other.id, createdAt: 1 }]);
  await deleteMyData(deps(), u.id);
  const posts = await db().select().from(userPosts);
  expect(posts.find(p => p.id === own.id)).toMatchObject({ deletedAt: NOW, text: '' });
  expect(posts.find(p => p.id === team.id)).toMatchObject({ authorUserId: null, text: 'Пост команды', deletedAt: null });
  expect(await db().select().from(media)).toEqual([]);
  expect((await db().select().from(comments))[0]).toMatchObject({ authorUserId: null, text: '', deletedAt: NOW });
  expect(await db().select().from(userPostReactions)).toEqual([]);
  expect(await db().select().from(activity)).toEqual([]);
});

test('find: city cleared, ads closed without the author, responses and match requests removed', async () => {
  const u = await player('Тимур', 701);
  const other = await player('Ерлан', 702);
  await db().update(users).set({ city: 'Алматы' }).where(eq(users.id, u.id));
  const eventId = await createEvent(deps(), { communityId, date: '2026-11-28', comment: null, createdBy: other.id });
  const [mine] = await db().insert(wantedAds).values({ kind: 'player', authorUserId: u.id, city: 'Алматы', text: 'Ищу команду', createdAt: 1, expiresAt: NOW + 1000 }).returning();
  const [theirs] = await db().insert(wantedAds).values({ kind: 'player', authorUserId: other.id, city: 'Алматы', text: 'Ищу команду тоже', createdAt: 1, expiresAt: NOW + 1000 }).returning();
  await db().insert(wantedResponses).values({ adId: theirs.id, userId: u.id, createdAt: 1 });
  await db().insert(matchRequests).values({ eventId, userId: u.id, status: 'pending', createdAt: 1 });
  await deleteMyData(deps(), u.id);
  expect((await userRow(u.id)).city).toBeNull();
  const ads = await db().select().from(wantedAds);
  expect(ads.find(a => a.id === mine.id)).toMatchObject({ authorUserId: null, text: '', closedAt: NOW });
  expect(ads.find(a => a.id === theirs.id)).toMatchObject({ authorUserId: other.id, closedAt: null });
  expect(await db().select().from(wantedResponses)).toEqual([]);
  expect(await db().select().from(matchRequests)).toEqual([]);
});

test('team matches stay with the teams; the organizer who created, decided or reported is forgotten', async () => {
  const u = await player('Тимур', 801);
  const [rival] = await db().insert(communities).values({ tgChatId: -100801, title: 'Соперник' }).returning();
  await db().insert(teamMatches).values({ homeCommunityId: communityId, awayCommunityId: rival.id, status: 'confirmed', date: '2026-11-20', createdBy: u.id, createdAt: 1,
    decidedBy: u.id, reportedBy: u.id, homeReportHome: 2, homeReportAway: 1 });
  await deleteMyData(deps(), u.id);
  expect((await db().select().from(teamMatches))[0]).toMatchObject({ createdBy: null, decidedBy: null, reportedBy: null, status: 'confirmed', homeReportHome: 2 });
});

test('social mechanics: own story goes with its views; poll votes, saves and story views of the person go; their poll stays counted without them', async () => {
  const u = await player('Тимур', 611);
  const other = await player('Ерлан', 612);
  const [story] = await db().insert(userPosts).values({ authorUserId: u.id, audience: 'groups', text: 'История', createdAt: 1, expiresAt: NOW + 1000 }).returning();
  const [poll] = await db().insert(userPosts).values({ authorUserId: other.id, audience: 'groups', text: 'Во сколько?', createdAt: 1 }).returning();
  const [theirStory] = await db().insert(userPosts).values({ authorUserId: other.id, audience: 'groups', text: 'Их история', createdAt: 1, expiresAt: NOW + 1000 }).returning();
  await db().insert(postPolls).values({ postId: poll.id, optionsJson: '["19:00","20:00"]' });
  await db().insert(pollVotes).values([{ postId: poll.id, userId: u.id, option: 0, createdAt: 1 }, { postId: poll.id, userId: other.id, option: 1, createdAt: 1 }]);
  await db().insert(postSaves).values({ userId: u.id, postId: poll.id, createdAt: 1 });
  await db().insert(storyViews).values([{ postId: theirStory.id, userId: u.id, viewedAt: 1 }, { postId: story.id, userId: other.id, viewedAt: 1 }]);
  await deleteMyData(deps(), u.id);
  expect((await db().select().from(userPosts)).find(p => p.id === story.id)).toMatchObject({ deletedAt: NOW, text: '' });
  expect(await db().select().from(storyViews)).toEqual([]);
  expect(await db().select().from(postSaves)).toEqual([]);
  expect((await db().select().from(pollVotes)).map(v => v.userId)).toEqual([other.id]);
});
