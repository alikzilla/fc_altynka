import { teamApiRoute } from './team-fixture';
import { test, expect, type Page } from './fixtures';
import AxeBuilder from '@axe-core/playwright';

/** Synthetic data: a guest's match that has started, and an organizer's join request; 40-letter names without spaces. */
const long = (w: string) => `${w}${'Длинноеимя'.repeat(4)}`.slice(0, 40);
const group = { id: 1, title: long('Группа') };
const row = (id: number, name: string, userId: number, extra: object = {}) => ({ id, seq: id, name, userId, guestOfName: null, invitedByUserId: null, ...extra });
const match = { id: 7, date: '2026-11-01', serverNow: Date.now(), status: 'scheduled', startTime: '10:00', durationHours: 2, place: long('Арена'), limit: 10, mainCount: 2, reserveCount: 0, my: 'main',
  main: [row(1, long('Алихан'), 2), row(2, long('Ержан'), 50, { invitedByName: long('Алихан') })], reserve: [], teams: null, bill: null, comment: null, community: group, viewerRole: 'player',
  guest: { joinRequest: 'none', canInvite: true } };
const request = { kind: 'join_request', id: 'join:3', requestId: 3, userId: 50, name: long('Данияр'), photoUrl: null, community: group };

async function setup(page: Page, theme: string, as: 'guest' | 'organizer') {
  const posts: string[] = [];
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(`window.__opened=[];window.Telegram={WebApp:{initData:'',initDataUnsafe:{},ready(){},expand(){},openLink(){},openTelegramLink(u){window.__opened.push(u)},BackButton:{show(){},hide(){},onClick(){},offClick(){}}}}`);
  await page.route('https://telegram.org/**', r => r.fulfill({ body: '' }));
  await teamApiRoute(page, r => {
    const path = new URL(r.request().url()).pathname;
    if (r.request().method() !== 'GET') posts.push(path);
    if (path === '/api/me') return r.fulfill({ json: as === 'guest'
      ? { userId: 50, displayName: 'Ержан', profileCompleted: true, theme, communities: [], guestMatches: [{ eventId: 7, date: '2026-11-01', startTime: '10:00', status: 'scheduled', community: group }] }
      : { userId: 1, displayName: 'Орг', profileCompleted: true, theme, communities: [{ ...group, role: 'organizer' }], guestMatches: [] } });
    if (path === '/api/notifications') return r.fulfill({ json: { tasks: as === 'organizer' ? [request] : [] } });
    if (path === '/api/events/7/join-request') return r.fulfill({ json: { link: 'https://t.me/+join-1' } });
    if (path === '/api/join-requests/3/approve') return r.fulfill({ json: { ok: true } });
    if (path === '/api/events') return r.fulfill({ json: { active: [], past: [] } });
    if (path === '/api/feed') return r.fulfill({ json: { posts: [] } });
    return r.fulfill({ json: match });
  });
  return posts;
}
const axe = async (page: Page) => expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);

for (const theme of ['dark', 'light']) for (const width of [320, 390]) {
  test(`a guest asks to join after the match at ${width}px in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    const posts = await setup(page, theme, 'guest');
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Ты гость' })).toBeVisible();
    await page.getByRole('link', { name: new RegExp(long('Группа')) }).click();
    await expect(page.getByRole('heading', { name: 'Понравилось?' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Добавить' })).toHaveCount(0);
    await axe(page);
    if (process.env.GUEST_SHOTS) await page.screenshot({ path: `artifacts/guest-match-${width}-${theme}.png`, fullPage: true });
    await page.getByRole('button', { name: 'Хочу в группу' }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)).toEqual(['https://t.me/+join-1']);
    expect(posts).toEqual(['/api/events/7/join-request']);
  });

  test(`an organizer accepts a join request at ${width}px in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    const posts = await setup(page, theme, 'organizer');
    await page.goto('/notifications');
    await expect(page.getByRole('heading', { name: 'Заявка в группу' })).toBeVisible();
    await axe(page);
    if (process.env.GUEST_SHOTS) await page.screenshot({ path: `artifacts/join-request-${width}-${theme}.png` });
    await page.getByRole('button', { name: 'Принять' }).click();
    await expect.poll(() => posts).toEqual(['/api/join-requests/3/approve']);
  });
}
