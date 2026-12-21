import { and, eq } from 'drizzle-orm';
import { communities, joinRequests, memberships } from '../../src/db/schema';
import { createEvent, type Deps } from '../../src/domain/events';
import { claimInvite, createInvite } from '../../src/domain/invites';
import { __setTgClientForTests } from '../../src/telegram/client';
import { FakeSync } from '../fakes/fakeSync';
import { FakeTg } from '../fakes/fakeTg';
import { db, seedCommunity, seedUser, setMemberProfile } from '../helpers';
import { groupCommand, joinRequest, makeTestBot, memberChanged } from './helpers';

let tg: FakeTg;
let communityId: number;
let guestId: number;
let orgTg: number;

beforeEach(async () => {
  tg = new FakeTg();
  __setTgClientForTests(tg);
  const d: Deps = { db: db(), now: Date.now(), sync: new FakeSync() };
  communityId = (await seedCommunity()).id;
  const org = await seedUser('Орг', { communityId, role: 'organizer', tgId: 2001 });
  orgTg = org.tgId;
  await setMemberProfile(org.id, { pmAvailable: true, notificationsEnabled: true });
  const ev = await createEvent(d, { communityId, date: '2099-01-01', comment: null, createdBy: org.id });
  const inv = await createInvite(d, ev, org.id, 'Ержан', { unlimited: true });
  if (!('token' in inv)) throw new Error(inv.kind);
  guestId = (await seedUser('Ержан', { tgId: 3001 })).id;
  await claimInvite(d, inv.token, guestId);
});
afterEach(() => __setTgClientForTests(null));

const requestRow = async () => (await db().select().from(joinRequests).where(eq(joinRequests.userId, guestId)))[0];

test('chat_join_request from a known guest becomes pending and organizers get a message', async () => {
  const t = makeTestBot();
  await t.bot.handleUpdate(joinRequest(3001));
  expect(await requestRow()).toMatchObject({ communityId, status: 'pending' });
  const dm = tg.sent.filter(m => m.chatId === orgTg);
  expect(dm.map(m => m.html)).toEqual([expect.stringContaining('Ержан хочет в Футбол')]);
  expect(JSON.stringify(dm[0].keyboard)).toContain('Открыть заявку');
});

test("a stranger's request is left alone", async () => {
  const t = makeTestBot();
  await seedUser('Чужой', { tgId: 3002 });
  await t.bot.handleUpdate(joinRequest(3002));
  await t.bot.handleUpdate(joinRequest(3003));
  expect(await db().select().from(joinRequests)).toEqual([]);
  expect(tg.sent).toEqual([]);
});

test('chat_member for a known user creates the membership and closes the pending request', async () => {
  const t = makeTestBot();
  await t.bot.handleUpdate(joinRequest(3001));
  await t.bot.handleUpdate(memberChanged(3001, 'member'));
  const [m] = await db().select().from(memberships).where(and(eq(memberships.communityId, communityId), eq(memberships.userId, guestId)));
  expect(m).toMatchObject({ active: true });
  expect((await requestRow()).status).toBe('approved');
});

test('/bind warns when the bot cannot add members and remembers the right', async () => {
  const t = makeTestBot();
  await t.bot.handleUpdate(groupCommand(1, '/bind', -100500));
  const replies = t.calls.filter(c => c.method === 'sendMessage').map(c => String(c.payload.text));
  expect(replies.some(r => r.includes('Добавлять участников'))).toBe(true);
  expect((await db().select().from(communities).where(eq(communities.id, communityId)))[0].canInvite).toBe(false);
  t.rights.canInvite = true;
  await t.bot.handleUpdate(groupCommand(1, '/bind', -100500));
  expect((await db().select().from(communities).where(eq(communities.id, communityId)))[0].canInvite).toBe(true);
});
