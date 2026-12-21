import { eq } from 'drizzle-orm';
import { MENTIONS_PER_MESSAGE, mention, mentionMessages } from '../../src/bot/mentions';
import { memberships, users } from '../../src/db/schema';
import { createEvent, joinEvent } from '../../src/domain/events';
import { __setTgClientForTests } from '../../src/telegram/client';
import { FakeSync } from '../fakes/fakeSync';
import { FakeTg } from '../fakes/fakeTg';
import { db, seedCommunity, seedUser } from '../helpers';
import { groupCommand, makeTestBot } from './helpers';

const CHAT = -100500;
let tg: FakeTg;
let communityId: number;

const sent = (t: ReturnType<typeof makeTestBot>) => t.calls.filter(c => c.method === 'sendMessage').map(c => c.payload);
const deps = () => ({ db: db(), now: 1, sync: new FakeSync() });

afterEach(() => __setTgClientForTests(null));

beforeEach(async () => {
  tg = new FakeTg(); __setTgClientForTests(tg);
  communityId = (await seedCommunity()).id;
  const org = await seedUser('Орг', { communityId, role: 'organizer', tgId: 501 });
  tg.members.add(501);
  await db().update(users).set({ username: 'org_501' }).where(eq(users.id, org.id));
});

async function player(name: string, tgId: number, username?: string) {
  const u = await seedUser(name, { communityId, tgId });
  if (username) await db().update(users).set({ username }).where(eq(users.id, u.id));
  tg.members.add(tgId);
  return u;
}

test('mention uses @username, otherwise a profile link with an escaped name', () => {
  expect(mention({ tgId: 7, username: 'arman', displayName: 'Арман' })).toBe('@arman');
  expect(mention({ tgId: 7, username: null, displayName: 'A<b>' })).toBe('<a href="tg://user?id=7">A&lt;b&gt;</a>');
});

test('a long list is split into several messages, the header goes first', () => {
  const people = Array.from({ length: 5 }, (_, i) => ({ tgId: i, username: `p${i}`, displayName: '' }));
  expect(mentionMessages('H', people, 2)).toEqual(['H\n\n@p0 @p1', '@p2 @p3', '@p4']);
});

test('/all mentions every active member except the caller, with the note', async () => {
  await player('Арман', 601, 'arman');
  await player('Берик', 602);
  const gone = await player('Ушёл', 603, 'gone');
  await db().update(memberships).set({ active: false }).where(eq(memberships.userId, gone.id));
  const t = makeTestBot();
  await t.bot.handleUpdate(groupCommand(501, '/all Сегодня в 20:00', CHAT));
  const [msg] = sent(t);
  expect(msg.chat_id).toBe(CHAT);
  expect(msg.parse_mode).toBe('HTML');
  expect(msg.text).toContain('Общий сбор');
  expect(msg.text).toContain('Сегодня в 20:00');
  expect(msg.text).toContain('@arman');
  expect(msg.text).toContain('<a href="tg://user?id=602">Берик</a>');
  expect(msg.text).not.toContain('@gone');
  expect(msg.text).not.toContain('@org_501');
});

test('/signed and /unsigned split members by the nearest match', async () => {
  const a = await player('Арман', 601, 'arman');
  await player('Берик', 602, 'berik');
  const hurt = await player('Травма', 603, 'hurt');
  await db().update(memberships).set({ injured: true }).where(eq(memberships.userId, hurt.id));
  const org = (await db().select().from(users).where(eq(users.tgId, 501)))[0];
  const ev = await createEvent(deps(), { communityId, date: '2026-12-10', comment: null, createdBy: org.id });
  await createEvent(deps(), { communityId, date: '2026-12-20', comment: null, createdBy: org.id });
  await joinEvent(deps(), ev, a.id);

  const t = makeTestBot();
  await t.bot.handleUpdate(groupCommand(501, '/signed', CHAT));
  await t.bot.handleUpdate(groupCommand(501, '/unsigned', CHAT));
  const [signed, unsigned] = sent(t);
  expect(signed.text).toContain('Записавшимся на матч · четверг, 10 декабря');
  expect(signed.text).toContain('@arman');
  expect(signed.text).not.toContain('@berik');
  expect(unsigned.text).toContain('Ещё не записались');
  expect(unsigned.text).toContain('@berik');
  expect(unsigned.text).not.toContain('@arman');
  expect(unsigned.text).not.toContain('@hurt');
  expect(unsigned.reply_markup).toEqual({ inline_keyboard: [[{ text: 'Иду', callback_data: `j:${ev}` }]] });
});

test('/signed without an active match says so', async () => {
  await player('Арман', 601, 'arman');
  const t = makeTestBot();
  await t.bot.handleUpdate(groupCommand(501, '/signed', CHAT));
  expect(sent(t).map(m => m.text)).toEqual(['Активных матчей нет.']);
});

test('Telegram notifies only the first five mentions, so each message carries at most five', async () => {
  expect(MENTIONS_PER_MESSAGE).toBe(5);
  for (let i = 0; i < 12; i++) await player(`Игрок ${String(i).padStart(2, '0')}`, 700 + i, `p${i}`);
  const t = makeTestBot();
  await t.bot.handleUpdate(groupCommand(501, '/all', CHAT));
  const texts = sent(t).map(m => String(m.text));
  expect(texts).toHaveLength(3);
  expect(texts.map(text => (text.match(/@p\d+/g) ?? []).length)).toEqual([5, 5, 2]);
  expect(texts[0]).toContain('Общий сбор');
});

test('a regular player can call everyone too', async () => {
  await player('Арман', 601, 'arman');
  await player('Берик', 602, 'berik');
  const t = makeTestBot();
  await t.bot.handleUpdate(groupCommand(601, '/all', CHAT));
  const [msg] = sent(t);
  expect(msg.text).toContain('@berik');
  expect(msg.text).toContain('@org_501');
  expect(msg.text).not.toContain('@arman');
});

test('someone who is not in the group cannot call players', async () => {
  await player('Арман', 601, 'arman');
  const t = makeTestBot();
  await t.bot.handleUpdate(groupCommand(888, '/all', CHAT));
  expect(sent(t).map(m => m.text)).toEqual(['Звать игроков могут участники группы.']);
});

test('a Telegram flood limit stops the list instead of failing the update', async () => {
  for (let i = 0; i < 12; i++) await player(`Игрок ${String(i).padStart(2, '0')}`, 700 + i, `p${i}`);
  const t = makeTestBot();
  let n = 0;
  t.bot.api.config.use(async (prev, method, payload, signal) => {
    if (method === 'sendMessage' && ++n === 2) return { ok: false, error_code: 429, description: 'Too Many Requests: retry after 30', parameters: { retry_after: 30 } } as never;
    return prev(method, payload, signal);
  });
  await expect(t.bot.handleUpdate(groupCommand(501, '/all', CHAT))).resolves.toBeUndefined();
  expect(n).toBe(2);
});

test('a group admin who is not an organizer can call everyone', async () => {
  await player('Админ', 601, 'admin');
  tg.admins.add(601);
  await player('Берик', 602, 'berik');
  const t = makeTestBot();
  await t.bot.handleUpdate(groupCommand(601, '/all', CHAT));
  expect(sent(t)[0].text).toContain('@berik');
});

test('commands in an unbound group are ignored', async () => {
  const t = makeTestBot();
  await t.bot.handleUpdate(groupCommand(501, '/all', -100777));
  expect(sent(t)).toEqual([]);
});
