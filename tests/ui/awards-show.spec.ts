import { expect, test, type Page } from './fixtures';
import AxeBuilder from '@axe-core/playwright';

const LONG = 'Константинопольский-Задунайский';
const who = (userId: number, name: string) => ({ userId, name, photoUrl: null });
const stats = (goals: number, assists: number) => ({ games: 7, goals, assists, wins: 5, draws: 1, losses: 1, assistsTracked: true });
const review = {
  state: 'closed', canFinish: false, completedAt: Date.parse('2026-12-24T20:00:00+05:00'), closesAt: 2, serverNow: 3, gameScore: 8.4, ownSubmission: null,
  participants: [
    { ...who(2, 'Дамир'), score: 7.8, stats: stats(0, 0) }, { ...who(3, LONG), score: 7.1, stats: stats(1, 2) }, { ...who(4, 'Ернар'), score: 7.4, stats: stats(0, 4) },
    { ...who(5, 'Тимур'), score: 8.1, stats: stats(4, 1) }, { ...who(6, 'Арман'), score: 8.9, stats: stats(5, 3) }, { ...who(7, 'Санжар'), score: 7.9, stats: stats(2, 2) },
  ],
  awards: {
    goalkeeper: { winners: [who(2, 'Дамир')], votes: 5 },
    defender: { winners: [who(3, LONG), who(7, 'Санжар')], votes: 3 },
    midfielder: { winners: [who(4, 'Ернар')], votes: 4 },
    forward: { winners: [who(5, 'Тимур')], votes: 4 },
    mvp: { winners: [who(6, 'Арман')], votes: 6, points: 81, contenders: [{ ...who(5, 'Тимур'), points: 60, place: 2 }, { ...who(3, LONG), points: 37, place: 3 }] },
  },
};

async function mockApi(page: Page, theme = 'dark') {
  await page.route('https://telegram.org/**', r => r.fulfill({ body: '' }));
  await page.route('**/api/**', r => {
    const path = new URL(r.request().url()).pathname;
    if (path === '/api/me') return r.fulfill({ json: { userId: 1, displayName: 'Алихан', profileCompleted: true, kaspiPhone: null, communities: [{ id: 1, title: 'Футбол по субботам', role: 'player' }], notifications: { enabled: false, available: true }, theme } });
    if (path === '/api/events') return r.fulfill({ json: { active: [], past: [] } });
    if (path === '/api/notifications') return r.fulfill({ json: { tasks: [] } });
    if (path === '/api/events/8/review') return r.fulfill({ json: review });
    return r.fulfill({ json: {} });
  });
}
const shots = process.env.AWARDS_SHOTS;

for (const [width, theme] of [[320, 'dark'], [390, 'light']] as const) test(`the review opens the announcement; every step fits ${width}px ${theme}`, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width, height: 700 });
  await mockApi(page, theme);
  await page.goto('/event/8/review');
  const banner = page.getByRole('link', { name: 'Начать объявление' });
  await expect(banner).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/${width}-review.png` });
  await banner.click();
  await expect(page).toHaveURL('/event/8/awards');
  const show = page.locator('[aria-roledescription="карточка"]');
  await expect(show.getByRole('heading', { name: 'Лучшие игроки матча' })).toBeVisible();
  const titles: string[] = [];
  for (let i = 0; ; i++) {
    titles.push(await show.getByRole('heading').first().innerText());
    if (shots) await page.screenshot({ path: `${shots}/${width}-${String(i).padStart(2, '0')}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // Карточка целиком на экране, кнопки под ней видны без прокрутки.
    const nav = await page.locator('.award-show-nav').boundingBox();
    expect(nav!.y + nav!.height).toBeLessThanOrEqual(700);
    const next = page.getByRole('button', { name: /^(Открыть|Дальше)$/ }).last();
    if (!await next.count()) break;
    await next.click();
  }
  expect(titles).toEqual(['Лучшие игроки матча', 'Лучший вратарь', 'Дамир', 'Лучший защитник', `${LONG} и Санжар`, 'Лучший полузащитник', 'Ернар',
    'Лучший нападающий', 'Тимур', '3-е место', LONG, '2-е место', 'Тимур', 'MVP матча', 'Арман', 'Лучшие матча']);
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
  await page.getByRole('link', { name: 'Готово' }).click();
  await expect(page).toHaveURL('/event/8/review');
});

test('a tap on the right opens the name, then moves on; a tap on the left goes back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await mockApi(page);
  await page.goto('/event/8/awards');
  const card = page.locator('[aria-roledescription="карточка"]');
  await expect(card).toHaveAttribute('aria-label', '1 из 9');
  const box = (await card.boundingBox())!;
  const tap = (x: number) => page.mouse.click(box.x + box.width * x, box.y + box.height / 2);
  await tap(.8);
  await expect(card.getByRole('heading', { name: 'Лучший вратарь' })).toBeVisible();
  await tap(.8);
  await expect(card.getByRole('heading', { name: 'Дамир' })).toBeVisible();
  await tap(.8);
  await expect(card).toHaveAttribute('aria-label', '3 из 9');
  await tap(.1);
  await expect(card.getByRole('heading', { name: 'Дамир' })).toBeVisible();
  await page.getByRole('link', { name: 'Назад' }).click();
  await expect(page).toHaveURL('/event/8/review');
});
