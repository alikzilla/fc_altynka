import { expect, test, type Page } from './fixtures';
import AxeBuilder from '@axe-core/playwright';
import { rewindOverlaps } from './rewind-overlap';

const person = (userId: number, displayName: string) => ({ userId, displayName, photoUrl: null });
const LONG = 'Константинопольский-Задунайский';
export const rewindFixture = {
  year: 2026, meetings: 34, games: 212, goals: 87, assists: 41, assistsTracked: true, wins: 118, draws: 31, losses: 63, winPercentage: 56, hatTricks: 9,
  months: [2, 3, 4, 3, 2, 1, 0, 2, 4, 5, 4, 4], busiestMonth: 9, favoriteWeekday: 2, favoriteVenue: { name: 'Арена «Алтынка» на Сатпаева', meetings: 21 },
  firstMeeting: { eventId: 1, date: '2026-01-07', place: 'Арена', goals: 2, assists: 1, games: 6, wins: 4 },
  bestMeeting: { eventId: 2, date: '2026-10-14', place: 'Арена «Алтынка» на Сатпаева', goals: 6, assists: 3, games: 7, wins: 6 },
  unbeatenRun: 11, bestScore: { eventId: 3, date: '2026-11-07', score: 8.7 }, averageScore: 7.4,
  awards: { mvp: 4, forward: 3, midfielder: 1, defender: 0, goalkeeper: 0 },
  teammates: [{ person: person(2, 'Дамир'), games: 120, wins: 70 }, { person: person(3, LONG), games: 98, wins: 51 }, { person: person(4, 'Ернар'), games: 77, wins: 40 }],
  assistedBy: { person: person(2, 'Дамир'), goals: 17 }, assistedTo: { person: person(3, LONG), goals: 12 },
  rival: { person: person(5, 'Тимур'), games: 31, wins: 10, draws: 4, losses: 17 },
  aheadOfPercent: 92, goalsPlace: 1, peers: 26, archetype: 'star',
  achievements: [{ id: 'scorer', title: 'Бомбардир', tier: 'gold', levels: 2 }, { id: 'mvp', title: 'MVP', tier: 'bronze', levels: 2 }],
  groups: [{ community: { id: 1, title: 'Футбол по субботам' }, meetings: 40, goals: 620, topScorer: { person: person(1, 'Алихан'), goals: 87 } },
    { community: { id: 2, title: 'Друзья с работы' }, meetings: 6, goals: 70, topScorer: { person: person(3, LONG), goals: 15 } }],
};
const empty = { ...rewindFixture, meetings: 0, games: 0, goals: 0, assists: 0, wins: 0, draws: 0, losses: 0, winPercentage: null, hatTricks: 0, months: Array(12).fill(0),
  busiestMonth: null, favoriteWeekday: null, favoriteVenue: null, firstMeeting: null, bestMeeting: null, unbeatenRun: 0, bestScore: null, averageScore: null,
  awards: { mvp: 0, forward: 0, midfielder: 0, defender: 0, goalkeeper: 0 }, teammates: [], assistedBy: null, assistedTo: null, rival: null,
  aheadOfPercent: null, goalsPlace: null, archetype: 'heart', achievements: [], groups: [] };

async function mockApi(page: Page, rewind: object, theme = 'dark', release: { year: number; published: boolean; canPublish: boolean } | null = { year: 2026, published: true, canPublish: false }) {
  await page.clock.setFixedTime(new Date('2026-12-23T12:00:00+05:00'));
  await page.route('https://telegram.org/**', r => r.fulfill({ body: '' }));
  // Обложка и плеер YouTube на карточке «Саундтрек года»: без сети, но через тот же CSP.
  await page.route('https://i.ytimg.com/**', r => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"/>' }));
  await page.route('https://www.youtube-nocookie.com/**', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>player</title><p>YouTube</p>' }));
  await page.route('**/api/**', r => {
    const path = new URL(r.request().url()).pathname;
    if (path === '/api/me') return r.fulfill({ json: { userId: 1, displayName: 'Алихан', profileCompleted: true, kaspiPhone: null, communities: [{ id: 1, title: 'Футбол по субботам', role: 'player' }], notifications: { enabled: false, available: true }, theme, rewind: release } });
    if (path === '/api/events') return r.fulfill({ json: { active: [], past: [] } });
    if (path === '/api/notifications') return r.fulfill({ json: { tasks: [] } });
    if (path === '/api/rewind/2026') return r.fulfill({ json: rewind });
    return r.fulfill({ json: {} });
  });
}
const axe = async (page: Page) => expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
const shots = process.env.REWIND_SHOTS;

for (const [width, theme] of [[320, 'dark'], [390, 'light']] as const) test(`the home banner opens the year stories; every card fits ${width}px ${theme}`, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width, height: 700 });
  await mockApi(page, rewindFixture, theme);
  await page.goto('/');
  await page.getByRole('link', { name: /Твой 2026 в футболе/ }).click();
  await expect(page).toHaveURL('/rewind/2026');
  const stories = page.getByRole('main', { name: 'Итоги 2026 года' });
  await expect(stories.getByText('Алихан, это твой футбольный год')).toBeVisible();
  // Без движения карточки не листаются сами.
  await expect(page.getByRole('button', { name: 'Пауза' })).toHaveCount(0);
  const titles: string[] = [];
  for (let i = 0; ; i++) {
    const card = stories.locator('[aria-roledescription="карточка"]');
    await expect(card.first()).toHaveAttribute('aria-label', new RegExp(`^${i + 1} из `));
    titles.push((await card.first().innerText()).split('\n')[0]);
    if (shots) await page.screenshot({ path: `${shots}/${width}-${theme}-${String(i).padStart(2, '0')}.png` });
    // Ничего не уходит за край экрана ни по горизонтали, ни под кнопки внизу.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // Ничего не накладывается: строки текста, кнопки, картинка, столбики колеса месяцев.
    expect.soft(await rewindOverlaps(page), titles.at(-1)).toEqual([]);
    const next = page.getByRole('button', { name: 'Следующая карточка' });
    if (!await next.count()) break;
    await next.click();
  }
  expect(titles.length).toBe(15);
  await axe(page);
  await expect(page.getByRole('button', { name: 'Поделиться' })).toBeVisible();
  await page.getByRole('button', { name: 'Смотреть заново' }).click();
  await expect(stories.locator('[aria-roledescription="карточка"]')).toHaveAttribute('aria-label', /^1 из 15/);
  await page.getByRole('button', { name: 'Закрыть итоги' }).click();
  await expect(page).toHaveURL('/');
});

test('taps move between cards, a hold pauses and Escape closes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await mockApi(page, rewindFixture);
  await page.goto('/rewind/2026');
  const card = page.locator('[aria-roledescription="карточка"]');
  await expect(card).toHaveAttribute('aria-label', '1 из 15');
  const box = (await card.boundingBox())!;
  await page.mouse.click(box.x + box.width * .8, box.y + box.height / 2);
  await expect(card).toHaveAttribute('aria-label', '2 из 15');
  await page.mouse.click(box.x + box.width * .1, box.y + box.height / 2);
  await expect(card).toHaveAttribute('aria-label', '1 из 15');
  await page.keyboard.press('ArrowRight');
  await expect(card).toHaveAttribute('aria-label', '2 из 15');
  await page.getByRole('button', { name: 'Пауза' }).click();
  await expect(page.getByRole('button', { name: 'Продолжить' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL('/');
});

test('music starts from «Смотреть», follows the mood of the cards and can be switched off', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await mockApi(page, rewindFixture);
  await page.goto('/');
  const tracks = new Set<string>();
  page.on('request', r => { const m = r.url().match(/\/audio\/(rewind-\w+)\.mp3/); if (m) tracks.add(m[1]); });
  await page.getByRole('link', { name: /Твой 2026 в футболе/ }).click();
  const stage = page.locator('.rewind-stage');
  await expect(stage).toHaveAttribute('data-music', 'open');
  await expect.poll(() => [...tracks].sort()).toEqual(['rewind-finale', 'rewind-hype', 'rewind-open', 'rewind-warm']);
  const go = (n: number) => page.keyboard.press(n > 0 ? 'ArrowRight' : 'ArrowLeft');
  await go(1);
  await expect(stage).toHaveAttribute('data-music', 'hype');
  for (let i = 0; i < 5; i++) await go(1);
  await expect(stage).toHaveAttribute('data-music', 'warm');
  // Быстро туда-обратно: музыка идёт за карточками и не останавливается.
  await go(-1); await go(1); await go(-1);
  await expect(stage).toHaveAttribute('data-music', 'hype');
  const playing = await page.evaluate(() => [...document.querySelectorAll('audio')].length);
  expect(playing).toBe(0); // элементы не в DOM: их держит модуль, а не разметка
  for (let i = 0; i < 20; i++) await go(1);
  await expect(stage).toHaveAttribute('data-music', 'finale');
  await expect(page.getByText(/Музыка: Kevin MacLeod «Movement Proposition»/)).toBeVisible();
  await page.getByRole('button', { name: 'Выключить музыку' }).click();
  await expect(stage).toHaveAttribute('data-music', 'off');
  await page.getByRole('button', { name: 'Включить музыку' }).click();
  await expect(stage).toHaveAttribute('data-music', 'finale');
  await page.getByRole('button', { name: 'Закрыть итоги' }).click();
  await expect(page).toHaveURL('/');
});

test('the soundtrack card plays Love Me Again from the chorus and stops the stories', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await mockApi(page, rewindFixture);
  await page.goto('/rewind/2026');
  const card = page.locator('[aria-roledescription="карточка"]');
  await expect(card).toHaveAttribute('aria-label', '1 из 15');
  for (let i = 1; i < 14; i++) await page.keyboard.press('ArrowRight');
  await expect(card).toHaveAttribute('aria-label', '14 из 15');
  await expect(card.getByRole('heading', { name: 'John Newman — Love Me Again' })).toBeVisible();
  await card.getByRole('button', { name: 'Включить клип «Love Me Again» с припева' }).click();
  // Касание обложки не листает, а сам клип останавливает автолистание.
  await expect(card).toHaveAttribute('aria-label', '14 из 15');
  const frame = card.locator('iframe');
  await expect(frame).toHaveAttribute('src', /^https:\/\/www\.youtube-nocookie\.com\/embed\/CfihYWRWRTQ\?start=45&autoplay=1/);
  const box = (await frame.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(200);
  expect(box.height).toBeGreaterThanOrEqual(200);
  await expect(page.frameLocator('.rewind-song iframe').getByText('YouTube')).toBeVisible();
  await page.waitForTimeout(7000);
  await expect(card).toHaveAttribute('aria-label', '14 из 15');
  await page.keyboard.press('ArrowRight');
  await expect(card).toHaveAttribute('aria-label', '15 из 15');
  await expect(page.locator('.rewind-song iframe')).toHaveCount(0);
});

test('a year without recorded games still has an intro and an ending', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await mockApi(page, empty);
  await page.goto('/rewind/2026?from=profile');
  await page.getByRole('button', { name: 'Следующая карточка' }).click();
  await expect(page.getByText('В 2026 году нет ни одной встречи с записанными играми')).toBeVisible();
  await page.getByRole('button', { name: 'Следующая карточка' }).click();
  await expect(page.locator('[aria-roledescription="карточка"]')).toHaveAttribute('aria-label', '3 из 3');
  await page.getByRole('button', { name: 'Закрыть итоги' }).click();
  await expect(page).toHaveURL('/profile');
});

/** Крайние данные: огромные числа, длинные имена и названия везде. */
const LONG_GROUP = 'Футбольный клуб ветеранов микрорайона Самал-2 по воскресеньям';
const extreme = { ...rewindFixture, meetings: 365, games: 9999, goals: 1234, assists: 999, wins: 9999, draws: 999, losses: 999, winPercentage: 100, hatTricks: 99,
  months: [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31], busiestMonth: 0,
  favoriteVenue: { name: 'Крытый манеж спортивного комплекса «Центральный» на проспекте Абая', meetings: 300 },
  bestMeeting: { ...rewindFixture.bestMeeting, place: 'Крытый манеж спортивного комплекса «Центральный» на проспекте Абая', goals: 99, assists: 99, games: 99, wins: 99 },
  unbeatenRun: 999, bestScore: { eventId: 3, date: '2026-11-27', score: 10 }, averageScore: 9.9,
  awards: { mvp: 99, forward: 99, midfielder: 99, defender: 99, goalkeeper: 99 },
  teammates: [2, 3, 4].map(id => ({ person: person(id, `${LONG} ${id}`), games: 9999, wins: 9999 })),
  assistedBy: { person: person(2, LONG), goals: 999 }, assistedTo: { person: person(3, LONG), goals: 999 },
  rival: { person: person(5, LONG), games: 999, wins: 333, draws: 333, losses: 333 },
  goalsPlace: 999, peers: 999, archetype: 'ironman',
  achievements: ['Бомбардир', 'Железный человек', 'Душа компании', 'Снайпер'].map((title, i) => ({ id: `a${i}`, title, tier: 'legend', levels: 99 })),
  groups: [1, 2, 3].map(id => ({ community: { id, title: LONG_GROUP }, meetings: 365, goals: 9999, topScorer: { person: person(id, LONG), goals: 999 } })) };

for (const [width, height] of [[320, 568], [390, 700]] as const) test(`nothing overlaps with huge numbers and long names at ${width}×${height}`, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width, height });
  await mockApi(page, extreme);
  await page.goto('/rewind/2026');
  const card = page.locator('[aria-roledescription="карточка"]');
  for (let i = 0; ; i++) {
    await expect(card).toHaveAttribute('aria-label', new RegExp(`^${i + 1} из `));
    expect.soft(await rewindOverlaps(page), `карточка ${i + 1}`).toEqual([]);
    if (shots) await page.screenshot({ path: `${shots}/extreme-${width}-${String(i).padStart(2, '0')}.png` });
    const next = page.getByRole('button', { name: 'Следующая карточка' });
    if (!await next.count()) break;
    await next.click();
  }
});

test('the month wheel keeps bars off the labels whichever month is the busiest', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 568 });
  for (let month = 0; month < 12; month++) {
    const months = Array.from({ length: 12 }, (_, i) => i === month ? 9 : (i * 7) % 5);
    await page.unrouteAll();
    await mockApi(page, { ...rewindFixture, months, busiestMonth: month });
    await page.goto('/rewind/2026');
    await page.getByRole('button', { name: 'Следующая карточка' }).click();
    await page.getByRole('button', { name: 'Следующая карточка' }).click();
    await expect(page.getByRole('img', { name: /Встречи по месяцам/ })).toBeVisible();
    expect.soft(await rewindOverlaps(page), `самый футбольный месяц №${month + 1}`).toEqual([]);
  }
});

test('the recap stays hidden without me.rewind; the app owner publishes it from a separate profile item', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await mockApi(page, rewindFixture, 'dark', null);
  await page.goto('/profile');
  await expect(page.getByRole('heading', { name: 'Настройка профиля' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Твой 2026 в футболе/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Рекап 2026/ })).toHaveCount(0);

  await page.unrouteAll();
  await mockApi(page, rewindFixture, 'dark', { year: 2026, published: false, canPublish: true });
  const posts: unknown[] = [];
  await page.route('**/api/rewind/2026/release', r => {
    if (r.request().method() === 'POST') { posts.push(r.request().postDataJSON()); return r.fulfill({ json: { year: 2026, publishedAt: 1, recipients: 23, groups: 2, sent: 10, done: false } }); }
    return r.fulfill({ json: { year: 2026, publishedAt: null, recipients: 23, groups: 2, sent: 0, done: false } });
  });
  // На главной и под баннером кнопки нет: её не нажать случайно.
  await page.goto('/');
  await expect(page.getByRole('link', { name: /Твой 2026 в футболе/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Опубликовать рекап' })).toHaveCount(0);
  await page.goto('/profile');
  await expect(page.getByRole('button', { name: 'Опубликовать рекап' })).toHaveCount(0);
  await page.getByRole('link', { name: /Рекап 2026/ }).click();
  await expect(page).toHaveURL('/profile/settings/rewind');
  const sheet = page.getByRole('dialog', { name: 'Рекап 2026' });
  await expect(sheet).toContainText('Итоги 2026 пока видишь только ты.');
  await expect(sheet).toContainText('в личку 23 игрокам и пост в 2 группы');
  await axe(page);
  await sheet.getByRole('button', { name: 'Опубликовать рекап' }).click();
  expect(posts).toEqual([]);
  await sheet.getByRole('button', { name: 'Отправить 23 игрокам и в 2 группы?' }).click();
  await expect(page.getByText('Рекап опубликован. Бот пишет 23 игрокам')).toBeVisible();
  expect(posts).toEqual([{ confirm: 'publish' }]);
  await expect(page).toHaveURL('/profile');
  await expect(page.getByRole('link', { name: /Рекап 2026/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Твой 2026 в футболе/ })).toBeVisible();
});
