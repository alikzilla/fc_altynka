import { FUTURE_START, futureDate, futureTime } from '../futureClock';
import { env, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { eq } from 'drizzle-orm';
import { communities, events, matchParticipants, users } from '../../src/db/schema';
import { closeBill, markPaid, upsertBill } from '../../src/domain/bills';
import { addGuest, cancelEvent, createEvent, getEvent, joinEvent, leaveEvent, loadQueue, scheduleEvent } from '../../src/domain/events';
import { finishMatch, submitReview } from '../../src/domain/ratings';
import { __setTgClientForTests, TgForbidden, TgRateLimited } from '../../src/telegram/client';
import { CONGRATULATIONS_FROM } from '../../src/sync/automatic';
import { nextDeliveryTime } from '../../src/sync/automaticTime';
import { FakeSync } from '../fakes/fakeSync';
import { FakeTg } from '../fakes/fakeTg';
import { setMemberProfile, localUser, db, seedCommunity, seedUser } from '../helpers';

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const START = FUTURE_START; // 10:00 Алматы
const KICKOFF = futureTime('16:00:00');
let now: number;
let tg: FakeTg;
let clock: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  now = START;
  clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  tg = new FakeTg(); __setTgClientForTests(tg);
});
afterEach(() => { clock.mockRestore(); __setTgClientForTests(null); });

async function world() {
  const community = await seedCommunity();
  const org = await seedUser('Организатор', { tgId: 101, communityId: community.id, role: 'organizer' });
  const payer = await seedUser('Тимур', { tgId: 501, communityId: community.id });
  await setMemberProfile(payer.id, { notificationsEnabled: true, pmAvailable: true, kaspiPhone: '+77071234567' });
  await setMemberProfile(org.id, { kaspiPhone: '+77071234567' });
  tg.members.add(101); tg.members.add(501);
  const d = { db: db(), get now() { return now; }, sync: new FakeSync() };
  const ev = await createEvent(d, { communityId: community.id, date: futureDate(), comment: null, createdBy: org.id });
  await d.db.update(events).set({protocolVersion:0}).where(eq(events.id,ev));
  await joinEvent(d, ev, org.id); await joinEvent(d, ev, payer.id);
  await scheduleEvent(d, ev, { startTime: '21:00', durationHours: 1, place: 'Шанырак' });
  const stub = env.EVENT_SYNC.get(env.EVENT_SYNC.idFromName(`event:${ev}`));
  const alarm = () => runInDurableObject(stub, (_i, s) => s.storage.getAlarm());
  const flush = () => runDurableObjectAlarm(stub);
  const matchSync = async () => { await stub.request(ev, { parts: ['event'] }); await flush(); };
  const personal = () => tg.sent.filter(m => m.chatId === payer.tgId);
  const reminders = () => personal().filter(m => m.html.includes('Напоминание об оплате'));
  async function bill() {
    now = KICKOFF;
    const ids = (await loadQueue(db(), ev)).main.map(s => s.id);
    const r = await upsertBill(d, ev, { receiverUserId: org.id, fieldAmount: 4000, extras: [], participantSignupIds: ids });
    if (r.kind !== 'ok') throw new Error(r.kind);
    await stub.request(ev, { parts: ['bill', 'event'] }); await flush();
    return r.billId;
  }
  async function finish() {
    now = KICKOFF + HOUR;
    const ids = (await loadQueue(db(), ev)).main.map(s => s.id);
    expect(await finishMatch(d, (await getEvent(db(), ev))!, org.id, ids)).toBe('ok');
    const req = d.sync.calls.at(-1)!;
    expect(req.req).toEqual({ parts: [], review: true });
    await stub.request(ev, req.req); await flush();
  }
  return { community, org, payer, d, ev, stub, alarm, flush, matchSync, personal, reminders, bill, finish };
}

test('match alarm wakes two hours before kickoff, groups guests, and delivers once per recipient', async () => {
  const w = await world();
  await addGuest(w.d, w.ev, w.payer.id, '<Друг>');
  await w.matchSync();
  expect(await w.alarm()).toBe(KICKOFF - 2 * HOUR);
  expect(w.personal()).toHaveLength(0);
  now = KICKOFF - 2 * HOUR;
  await w.flush(); await w.matchSync();
  expect(w.personal()).toHaveLength(1);
  expect(w.personal()[0].html).toContain('Скоро матч');
  expect(w.personal()[0].html).toContain('21:00');
  expect(w.personal()[0].html).toContain('Шанырак');
  expect(w.personal()[0].html).toContain('&lt;Друг&gt;');
  expect(await w.alarm()).toBe(KICKOFF);
});

test.each(['left', 'reserve', 'disabled', 'unavailable', 'not_member', 'cancelled', 'started'] as const)('match reminder skips %s without a group fallback or busy alarm', async reason => {
  const w = await world(); await w.matchSync();
  if (reason === 'left') await leaveEvent(w.d, w.ev, w.payer.id);
  if (reason === 'reserve') await db().update(events).set({ baseLimit: 1 }).where(eq(events.id, w.ev));
  if (reason === 'disabled') await setMemberProfile(w.payer.id, { notificationsEnabled: false });
  if (reason === 'unavailable') await setMemberProfile(w.payer.id, { pmAvailable: false });
  if (reason === 'not_member') tg.members.delete(w.payer.tgId);
  if (reason === 'cancelled') await cancelEvent(w.d, w.ev);
  now = reason === 'started' ? KICKOFF : KICKOFF - 2 * HOUR;
  await w.flush();
  expect(w.personal()).toHaveLength(0);
  expect(tg.sent.some(m => m.chatId < 0 && m.html.includes('Скоро матч'))).toBe(false);
  const next = await w.alarm();
  expect(next === null || next > now).toBe(true);
});

test('rescheduling replaces the reminder deadline and a late scheduled match notifies before kickoff', async () => {
  const w = await world(); await w.matchSync();
  await scheduleEvent(w.d, w.ev, { startTime: '23:00', durationHours: 1, place: 'Новое поле' });
  await w.matchSync();
  expect(await w.alarm()).toBe(KICKOFF);
  now = KICKOFF + HOUR;
  await w.flush();
  expect(w.personal()).toHaveLength(1);
  expect(w.personal()[0].html).toContain('23:00');
  expect(w.personal()[0].html).toContain('Новое поле');
});

test('automatic payment reminders start after 24h, respect quiet hours, and stop after three successful sends', async () => {
  const w = await world(); await w.bill();
  // Bill created at 21:00: first reminder is deferred to 10:00 the day after tomorrow.
  expect(await w.alarm()).toBe(futureTime('05:00:00',2));
  for (let i = 0; i < 3; i++) {
    now = (await w.alarm())!; await w.flush();
    expect(w.reminders()).toHaveLength(i + 1);
    await w.stub.request(w.ev, { parts: ['bill'] }); await w.flush();
    expect(w.reminders()).toHaveLength(i + 1);
  }
  expect(await w.alarm()).toBeNull();
});

test('manual reminder postpones the automatic delivery for a full 24 hours', async () => {
  const w = await world(); const billId = await w.bill();
  const due = (await w.alarm())!;
  now = due - HOUR;
  await w.stub.request(w.ev, { parts: [], notices: [{ kind: 'reminder', billId }] }); await w.flush();
  expect(w.reminders()).toHaveLength(1);
  expect(await w.alarm()).toBe(futureTime('05:00:00',3));
  now = due; await w.flush();
  expect(w.reminders()).toHaveLength(1);
});

test.each(['paid', 'closed', 'disabled', 'unavailable', 'not_member'] as const)('automatic payment stops when %s and never falls back to group', async reason => {
  const w = await world(); const billId = await w.bill();
  const due = (await w.alarm())!;
  if (reason === 'paid') await markPaid(w.d, billId, w.payer.id, w.payer.id);
  if (reason === 'closed') await closeBill(w.d, billId);
  if (reason === 'disabled') await setMemberProfile(w.payer.id, { notificationsEnabled: false });
  if (reason === 'unavailable') await setMemberProfile(w.payer.id, { pmAvailable: false });
  if (reason === 'not_member') tg.members.delete(w.payer.tgId);
  now = due; await w.flush();
  expect(w.reminders()).toHaveLength(0);
  expect(tg.sent.filter(m => m.html.includes('Напоминание об оплате'))).toHaveLength(0);
  expect(await w.alarm()).toBeNull();
});

test('a historical bill arms from current sync time instead of immediately notifying', async () => {
  const w = await world(); await w.bill();
  await runInDurableObject(w.stub, async (_i, s) => { await s.storage.deleteAll(); });
  now = futureTime('05:00:00',13);
  await w.stub.request(w.ev, { parts: ['bill'] }); await w.flush();
  expect(w.reminders()).toHaveLength(0);
  expect(await w.alarm()).toBe(now + DAY);
});

test('finish invites actual unsubmitted account participants once, with direct review link and deadline', async () => {
  const w = await world();
  await addGuest(w.d, w.ev, w.payer.id, 'Друг');
  await w.finish();
  expect(w.personal()).toHaveLength(0); // 22:00, wait until morning
  expect(await w.alarm()).toBe(futureTime('05:00:00',1));
  now = (await w.alarm())!; await w.flush();
  const invites = () => w.personal().filter(m => m.html.includes('Оцени игру'));
  expect(invites()).toHaveLength(1);
  expect(invites()[0].html).toContain(new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Almaty',day:'numeric',month:'long'}).format(new Date(futureTime('16:00:00',3))));
  expect(invites()[0].keyboard?.inline_keyboard[0][0]).toMatchObject({ text: 'Оценить игру', url: expect.stringContaining(`startapp=r${w.ev}`) });
  await w.stub.request(w.ev, { parts: [], review: true }); await w.flush();
  expect(invites()).toHaveLength(1);
  expect(await w.alarm()).toBe(futureTime('07:00:00',1));
});

test('two hours after the invitation a participant who has not answered gets one reminder', async () => {
  const w = await world();
  await w.finish();
  now = (await w.alarm())!; await w.flush();
  const reminders = () => w.personal().filter(m => m.html.includes('Опрос ждёт тебя'));
  expect(reminders()).toHaveLength(0);
  expect(await w.alarm()).toBe(now + 2 * HOUR);
  now += 2 * HOUR; await w.flush();
  expect(reminders()).toHaveLength(1);
  expect(reminders()[0].html).toContain('выбери MVP');
  expect(reminders()[0].keyboard?.inline_keyboard[0][0]).toMatchObject({ text: 'Пройти опрос', url: expect.stringContaining(`startapp=r${w.ev}`) });
  await w.stub.request(w.ev, { parts: [], review: true }); await w.flush();
  expect(reminders()).toHaveLength(1);
  expect(await w.alarm()).toBe(futureTime('17:00:00', 3)); // остаётся только будильник к закрытию опроса
});

test.each(['answered', 'closed', 'undelivered', 'stale'] as const)('no review reminder when %s', async reason => {
  const w = await world();
  await w.finish();
  now = (await w.alarm())!;
  if (reason === 'undelivered') tg.failNextWith = new TgForbidden('blocked');
  await w.flush();
  if (reason === 'answered') await submitReview(w.d, (await getEvent(db(), w.ev))!, w.payer.id, { scores: [], gameScore: null, skipped: true });
  if (reason === 'closed') await env.DB.prepare('UPDATE match_reviews SET closes_at = ? WHERE event_id = ?').bind(now + 1, w.ev).run();
  now += reason === 'stale' ? 3 * HOUR + 1 : 2 * HOUR;
  await w.stub.request(w.ev, { parts: [], review: true }); await w.flush();
  expect(w.personal().filter(m => m.html.includes('Опрос ждёт тебя'))).toHaveLength(0);
  // Пока опрос открыт, остаётся только будильник к его закрытию (поздравления с наградами).
  expect(await w.alarm()).toBe(reason === 'closed' ? null : futureTime('17:00:00', 3));
});

test.each(['submitted', 'skipped', 'expired', 'disabled', 'not_member'] as const)('review invitation skips %s and has no group fallback', async reason => {
  const w = await world(); await w.finish();
  if (reason === 'submitted' || reason === 'skipped') {
    await submitReview(w.d, (await getEvent(db(), w.ev))!, w.payer.id, { scores: [], gameScore: reason === 'skipped' ? null : 7, skipped: reason === 'skipped' });
  }
  if (reason === 'disabled') await setMemberProfile(w.payer.id, { notificationsEnabled: false });
  if (reason === 'not_member') tg.members.delete(w.payer.tgId);
  now = reason === 'expired' ? now + 3 * DAY : (await w.alarm())!;
  await w.flush();
  expect(w.personal()).toHaveLength(0);
  expect(tg.sent.some(m => m.chatId < 0 && m.html.includes('Оцени игру'))).toBe(false);
  // Пока опрос открыт, остаётся только будильник к его закрытию (поздравления с наградами).
  expect(await w.alarm()).toBe(reason === 'expired' ? null : futureTime('17:00:00', 3));
});

/** Ерлан и организатор отдают голоса MVP Тимуру: награда присуждена, когда опрос закрывается. */
async function awardWorld() {
  const w = await world();
  const erlan = await seedUser('Ерлан', { tgId: 502, communityId: w.community.id });
  await setMemberProfile(erlan.id, { notificationsEnabled: true, pmAvailable: true });
  tg.members.add(502);
  await joinEvent(w.d, w.ev, erlan.id);
  await w.finish();
  const ev = (await getEvent(db(), w.ev))!;
  const played = (await db().select().from(matchParticipants).where(eq(matchParticipants.eventId, w.ev))).flatMap(p => p.userId === null ? [] : [p.userId]);
  for (const voter of [w.org.id, erlan.id]) {
    // Полный бюллетень: Тимур первым, дальше остальные сыгравшие, кроме самого голосующего.
    const mvp = [w.payer.id, ...played.filter(id => id !== voter && id !== w.payer.id)].slice(0, 3);
    expect(await submitReview(w.d, ev, voter, { scores: [], gameScore: 7, skipped: false, awards: { mvp } })).toBe('ok');
  }
  const closesAt = futureTime('17:00:00', 3); // 72 часа после завершения, 22:00 по Алматы: тихие часы
  const congrats = () => w.personal().filter(m => m.html.includes('MVP матча — это ты'));
  return { ...w, erlan, closesAt, congrats };
}

test('award winners are congratulated once after voting closes, in delivery hours', async () => {
  const w = await awardWorld();
  now = w.closesAt;
  await w.stub.request(w.ev, { parts: [], review: true }); await w.flush();
  expect(w.congrats()).toHaveLength(0);
  expect(await w.alarm()).toBe(futureTime('05:00:00', 4));
  now = (await w.alarm())!; await w.flush();
  expect(w.congrats()).toHaveLength(1);
  expect(w.congrats()[0].html).toContain('За тебя проголосовали 2 партнёра — 30 очков в бюллетенях.');
  expect(w.congrats()[0].html).toContain('Новый уровень: «MVP», дерево.');
  expect(w.congrats()[0].keyboard?.inline_keyboard[0][0]).toMatchObject({ text: 'Посмотреть награды', url: expect.stringContaining(`startapp=e${w.ev}`) });
  await w.stub.request(w.ev, { parts: [], review: true }); await w.flush();
  expect(w.congrats()).toHaveLength(1);
  expect(tg.sent.filter(m => m.chatId === 502 && m.html.includes('это ты'))).toHaveLength(0);
  expect(await w.alarm()).toBeNull();
});

test('nothing is computed or sent before voting closes', async () => {
  const w = await awardWorld();
  now = w.closesAt - 1;
  await w.stub.request(w.ev, { parts: [], review: true }); await w.flush();
  expect(w.congrats()).toHaveLength(0);
  expect(await w.alarm()).toBe(w.closesAt);
});

test('an early close at night congratulates at 10:00 Almaty', async () => {
  const w = await awardWorld();
  // Тимур отвечает последним, чуть позже: опрос закрывается сразу, ночью.
  now += 60_000;
  expect(await submitReview(w.d, (await getEvent(db(), w.ev))!, w.payer.id, { scores: [], gameScore: null, skipped: true })).toBe('ok');
  expect(w.d.sync.calls.at(-1)!.req).toEqual({ parts: [], review: true });
  await w.stub.request(w.ev, w.d.sync.calls.at(-1)!.req); await w.flush();
  expect(w.congrats()).toHaveLength(0);
  expect(await w.alarm()).toBe(futureTime('05:00:00', 1));
  now = (await w.alarm())!; await w.flush();
  expect(w.congrats()).toHaveLength(1);
});

test('a late first wake after a daytime close still waits for delivery hours', async () => {
  const w = await awardWorld();
  // Опрос закрылся днём (15:00 по Алматы), а объект впервые проснулся только в 23:30.
  await env.DB.prepare('UPDATE match_reviews SET closes_at = ? WHERE event_id = ?').bind(futureTime('10:00:00', 3), w.ev).run();
  now = futureTime('18:30:00', 3);
  await w.stub.request(w.ev, { parts: [], review: true }); await w.flush();
  expect(w.congrats()).toHaveLength(0);
  expect(await w.alarm()).toBe(futureTime('05:00:00', 4));
  now = (await w.alarm())!; await w.flush();
  expect(w.congrats()).toHaveLength(1);
});

test('a vote that closed before the release gets no congratulation', async () => {
  const w = await awardWorld();
  // Опрос закрылся до выпуска поздравлений; объект просыпается в часы доставки в пределах суток.
  await env.DB.prepare('UPDATE match_reviews SET completed_at = ?, closes_at = ? WHERE event_id = ?').bind(CONGRATULATIONS_FROM - 73 * HOUR, CONGRATULATIONS_FROM - HOUR, w.ev).run();
  now = CONGRATULATIONS_FROM + 2 * HOUR;
  await w.stub.request(w.ev, { parts: [], review: true }); await w.flush();
  now = nextDeliveryTime(now) + HOUR; await w.flush();
  expect(w.congrats()).toHaveLength(0);
});

test.each(['disabled', 'unavailable', 'stale'] as const)('no congratulation when %s, and none in the group', async reason => {
  const w = await awardWorld();
  if (reason === 'disabled') await setMemberProfile(w.payer.id, { notificationsEnabled: false });
  if (reason === 'unavailable') await setMemberProfile(w.payer.id, { pmAvailable: false });
  now = reason === 'stale' ? w.closesAt + 25 * HOUR : futureTime('05:00:00', 4);
  await w.stub.request(w.ev, { parts: [], review: true }); await w.flush();
  expect(w.congrats()).toHaveLength(0);
  expect(tg.sent.some(m => m.chatId < 0 && m.html.includes('это ты'))).toBe(false);
});

test('automatic 429 persists retry_after and does not spend a successful payment attempt', async () => {
  const w = await world(); await w.bill(); now = (await w.alarm())!;
  tg.failNextWith = new TgRateLimited(90);
  await w.flush();
  expect(w.reminders()).toHaveLength(0);
  expect(await w.alarm()).toBe(now + 90_000);
  now += 90_000; await w.flush();
  expect(w.reminders()).toHaveLength(1);
  expect(await w.alarm()).toBe(now + DAY);
});

test('a blocked automatic private destination is terminal and never mentioned in the group', async () => {
  const w = await world(); await w.matchSync(); now = KICKOFF - 2 * HOUR;
  tg.failNextWith = new TgForbidden('blocked');
  await w.flush();
  expect(w.personal()).toHaveLength(0);
  expect((await db().select().from(users).where(eq(users.id, w.payer.id)))[0].pmAvailable).toBe(false);
  expect(await w.alarm()).toBe(KICKOFF);
});

test('rebinding the community never sends old automatic work to the new group', async () => {
  const w = await world(); await w.matchSync();
  await db().update(communities).set({ tgChatId: -999 }).where(eq(communities.id, w.community.id));
  now = KICKOFF - 2 * HOUR; await w.flush();
  expect(w.personal()).toHaveLength(0);
  expect(await w.alarm()).toBeNull();
});
