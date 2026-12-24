import { teamApiRoute } from './team-fixture';
import { test, expect, type Page } from './fixtures';
import AxeBuilder from '@axe-core/playwright';
import { todayAlmaty } from '../../packages/core/src';

/** Synthetic data: 40-letter names without spaces; Telegram's share sheet is a stub that records what it was given. */
const today = todayAlmaty(new Date());
const long = (w: string) => `${w}${'Длинноеимя'.repeat(4)}`.slice(0, 40);
const TOKEN = 'Abcdefghijklmnopqrs_-1';
const me = { id: 1, seq: 1, name: 'Игрок', userId: 2, guestOfName: null, invitedByUserId: null };
const pending = { id: 9, seq: 2, name: long('Друг'), userId: null, guestOfName: 'Игрок', invitedByUserId: 2, invite: { expiresAt: Date.now() + 9 * 60_000 } };
const match = (main: unknown[], extra: object = {}) => ({ id: 7, date: today, serverNow: Date.now(), status: 'collecting', startTime: null, durationHours: null, place: null, limit: 10, mainCount: main.length, reserveCount: 0, my: 'main', main, reserve: [], teams: null, bill: null, comment: null, community: { id: 1, title: long('Группа') }, viewerRole: 'player', ...extra });

async function setup(page: Page, theme: string, communities: unknown[]) {
  const posts: { path: string; body: unknown }[] = [];
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(`window.__shared=[];window.Telegram={WebApp:{initData:'',initDataUnsafe:{},ready(){},expand(){},openLink(){},openTelegramLink(){},isVersionAtLeast(){return true},shareMessage(id,cb){window.__shared.push(id);cb&&cb(true)},requestWriteAccess(cb){cb(true)},BackButton:{show(){},hide(){},onClick(){},offClick(){}}}}`);
  await page.route('https://telegram.org/**', r => r.fulfill({ body: '' }));
  await teamApiRoute(page, r => {
    const path = new URL(r.request().url()).pathname;
    if (r.request().method() !== 'GET') posts.push({ path, body: r.request().postDataJSON() });
    if (path === '/api/me') return r.fulfill({ json: { userId: 2, displayName: 'Игрок', role: 'player', profileCompleted: true, theme, communities, guestMatches: [], notifications: { enabled: false, available: false } } });
    if (path === '/api/notifications') return r.fulfill({ json: { tasks: [] } });
    if (path === '/api/events/7/invites') return r.fulfill({ json: { kind: 'main', position: 2, signupId: 9, expiresAt: Date.now() + 600_000, link: `https://t.me/bot/app?startapp=i${TOKEN}`, text: 'Пошли играть', preparedMessageId: 'prep-1' } });
    if (path === '/api/events/7/guests') return r.fulfill({ json: { kind: 'main', position: 3, signupId: 10 } });
    if (path === `/api/invites/${TOKEN}`) return r.fulfill({ json: { eventId: 7, date: today, startTime: '21:00', place: long('Арена'), communityId: 1, communityTitle: long('Группа'), inviterName: long('Алихан'), expiresAt: Date.now() + 8 * 60_000, state: 'open' } });
    if (path === `/api/invites/${TOKEN}/claim`) return r.fulfill({ json: { eventId: 7 } });
    if (path === '/api/events') return r.fulfill({ json: { active: [match([me])], past: [] } });
    return r.fulfill({ json: communities.length ? match([me, pending]) : match([{ ...pending, userId: 2, invite: undefined, guestOfName: null, invitedByName: 'Игрок' }], { guest: { joinRequest: 'none', canInvite: true } }) });
  });
  return posts;
}
const axe = async (page: Page) => expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);

for (const theme of ['dark', 'light']) for (const width of [320, 390]) {
  test(`a player invites a friend by link at ${width}px in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    const posts = await setup(page, theme, [{ id: 1, title: long('Группа'), role: 'player' }]);
    await page.goto('/event/7');
    await expect(page.getByText(/ждём ответа, \d+ мин/)).toBeVisible();
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await page.getByRole('button', { name: 'Друга по ссылке' }).click();
    const sheet = page.getByRole('dialog', { name: 'Привести друга' });
    await sheet.getByLabel('Имя друга').fill(long('Данияр').slice(0, 24));
    await axe(page);
    if (process.env.INVITE_SHOTS) await page.screenshot({ path: `artifacts/invite-sheet-${width}-${theme}.png` });
    await sheet.getByRole('button', { name: 'Пригласить' }).click();
    await expect(sheet).toBeHidden();
    expect(posts).toEqual([{ path: '/api/events/7/invites', body: { name: long('Данияр').slice(0, 24) } }]);
    expect(await page.evaluate(() => (window as unknown as { __shared: string[] }).__shared)).toEqual(['prep-1']);
  });

  test(`a player adds a guest without Telegram by name at ${width}px in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    const posts = await setup(page, theme, [{ id: 1, title: long('Группа'), role: 'player' }]);
    await page.goto('/event/7');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await page.getByRole('button', { name: 'Гостя по имени' }).click();
    const sheet = page.getByRole('dialog', { name: 'Записать гостя' });
    await sheet.getByLabel('Имя гостя').fill(long('Ержан').slice(0, 24));
    await axe(page);
    await sheet.getByRole('button', { name: 'Записать' }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByText('Гость в основе, №3')).toBeVisible();
    expect(posts).toEqual([{ path: '/api/events/7/guests', body: { name: long('Ержан').slice(0, 24) } }]);
    expect(await page.evaluate(() => (window as unknown as { __shared: string[] }).__shared)).toEqual([]);
  });

  test(`a guest without groups accepts the invite at ${width}px in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    const posts = await setup(page, theme, []);
    await page.goto(`/invite/${TOKEN}`);
    await expect(page.getByRole('switch', { name: 'Напоминания о матче' })).toBeChecked();
    await expect(page.getByText(/Место держим ещё \d+ мин/)).toBeVisible();
    await axe(page);
    if (process.env.INVITE_SHOTS) await page.screenshot({ path: `artifacts/invite-accept-${width}-${theme}.png` });
    await page.getByRole('button', { name: 'Иду' }).click();
    await expect(page).toHaveURL('/event/7');
    expect(posts).toEqual([{ path: `/api/invites/${TOKEN}/claim`, body: { notify: true } }]);
  });
}
