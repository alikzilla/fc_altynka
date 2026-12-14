import { eq } from 'drizzle-orm';
import { users } from '../../src/db/schema';
import { bindCommunity, effectiveRole, ensureMembership, getCommunity, refreshCommunityTitles, upsertTgUser } from '../../src/domain/members';
import { FakeTg } from '../fakes/fakeTg';
import { db, seedCommunity } from '../helpers';

test('upsertTgUser sets default display name once and never overwrites a custom one', async () => {
  const a = await upsertTgUser(db(), { id: 7, first_name: 'Дамир', last_name: 'Касымов' }, 1);
  expect(a.displayName).toBe('Дамир К.');
  await db().update(users).set({ displayName: 'Дамир-вратарь' }).where(eq(users.id, a.id));
  const b = await upsertTgUser(db(), { id: 7, first_name: 'Дамир', last_name: 'Новый' }, 2);
  expect(b.displayName).toBe('Дамир-вратарь');
  expect(b.lastName).toBe('Новый');
});

test('ensureMembership creates player with level 5; global owner ID grants no rights', async () => {
  const c = await seedCommunity();
  const user = await upsertTgUser(db(), { id: 1, first_name: 'Админ' }, 1);
  const m = await ensureMembership(db(), c.id, user.id);
  expect(m).toMatchObject({ role: 'player', level: 5 });
  expect(await ensureMembership(db(), c.id, user.id)).toMatchObject({ role: 'player', level: 5 });
  expect(effectiveRole({ ADMIN_TG_ID: '1' }, user, m)).toBe('player');
  expect(effectiveRole({ ADMIN_TG_ID: '999' }, user, { ...m, telegramAdmin: true })).toBe('admin');
  expect(effectiveRole({ ADMIN_TG_ID: '999' }, user, m)).toBe('player');
});

test('a new user keeps the plain Telegram name, no numbering', async () => {
  const a = await upsertTgUser(db(), { id: 7, first_name: 'Данияр' }, 1);
  const b = await upsertTgUser(db(), { id: 8, first_name: 'данияр' }, 1);
  expect(a.displayName).toBe('Данияр');
  expect(b.displayName).toBe('данияр');
});

test('hourly title refresh takes the current Telegram title and skips groups the bot no longer sees', async () => {
  const a = await seedCommunity();
  const b = await bindCommunity(db(), -100600, 'Старая');
  const tg = new FakeTg();
  tg.titles.set(-100500, 'Алтынка по средам');
  const hour = Date.UTC(2026, 11, 14, 10, 0);
  expect(await refreshCommunityTitles(db(), tg, hour + 7 * 60_000)).toBe(0);
  expect((await getCommunity(db(), a.id))!.title).toBe('Футбол');
  expect(await refreshCommunityTitles(db(), tg, hour + 60_000)).toBe(1);
  expect((await getCommunity(db(), a.id))!.title).toBe('Алтынка по средам');
  expect((await getCommunity(db(), b.id))!.title).toBe('Старая');
});
