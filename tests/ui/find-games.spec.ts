import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { teamApiRoute } from './team-fixture';

// Synthetic data: tests never connect to the bot, D1, or a real group.
const now = Date.parse('2026-11-09T09:00:00Z');
const team = { id: 8, title: 'Бобры с Аксая', city: 'Алматы' };
const game = (eventId: number, patch: object = {}) => ({ eventId, community: team, date: '2026-11-12', startTime: '20:00', durationHours: 2,
  place: 'Школа Аксай', signedUp: 12, limit: 14, spots: 2, myRequest: null, member: false, ...patch });

async function world(page: Page, theme: 'dark' | 'light' = 'dark') {
  await page.clock.setFixedTime(new Date(now));
  await page.route('https://telegram.org/**', route => route.fulfill({ body: '' }));
  const sent: { method: string; path: string; body: unknown }[] = [];
  let requested = false;
  await teamApiRoute(page, async route => {
    const request = route.request();
    const url = new URL(request.url()), path = url.pathname, method = request.method();
    if (method !== 'GET') sent.push({ method, path, body: request.postData() ? request.postDataJSON() : null });
    if (method === 'POST' && path === '/api/find/games/41/request') { requested = true; return route.fulfill({ json: { status: 'pending' } }); }
    if (method === 'POST') return route.fulfill({ status: 201, json: { id: 99 } });
    if (path === '/api/me') return route.fulfill({ json: { userId: 1, displayName: 'Алихан', kaspiPhone: null, theme, profileCompleted: true, communities: [{ id: 1, title: 'Футбол по субботам', role: 'organizer' }],
      social: { profileVisibility: 'groups', moderationHidden: false, teams: [] }, posts: { unreadActivity: 0 }, find: { city: 'Алматы', teams: [{ id: 1, title: 'Футбол по субботам', city: 'Алматы' }] } } });
    if (path === '/api/find/games') return route.fulfill({ json: { city: 'Алматы', games: [game(41, { myRequest: requested ? 'pending' : null }), game(42, { date: '2026-11-14', place: 'Арена на Тимирязева', spots: 1, myRequest: 'approved' }),
      game(43, { community: { id: 1, title: 'Футбол по субботам', city: 'Алматы' }, member: true, date: '2026-11-15', startTime: '21:00' })] } });
    if (path === '/api/find/ads') return route.fulfill({ json: { city: 'Алматы', ads: [
      { id: 3, kind: 'team', author: { userId: 7, name: 'Данияр С.', photoUrl: null }, team, city: 'Алматы', position: 'goalkeeper', text: 'Играем по средам в 21:00, нужен постоянный вратарь.',
        createdAt: now - 7_200_000, expiresAt: now + 86_400_000 * 12, responses: 0, mine: false, responded: false },
      { id: 4, kind: 'player', author: { userId: 9, name: 'Тимур', photoUrl: null }, team: null, city: 'Алматы', position: 'defender', text: 'Защитник, 28 лет, свободен по выходным.',
        createdAt: now - 86_400_000, expiresAt: now + 86_400_000 * 13, responses: 0, mine: false, responded: true },
    ] } });
    if (path === '/api/league') return route.fulfill({ json: { city: 'Алматы', rows: [
      { team: { ...team, players: 18 }, place: 1, rating: 1031, played: 3, won: 2, drawn: 1, lost: 0, goalsFor: 14, goalsAgainst: 8, points: 7 },
      { team: { id: 1, title: 'Футбол по субботам', city: 'Алматы', players: 22 }, place: 2, rating: 985, played: 2, won: 0, drawn: 1, lost: 1, goalsFor: 6, goalsAgainst: 9, points: 1 },
      { team: { id: 9, title: 'Ночной футбол', city: 'Алматы', players: 11 }, place: 3, rating: 1000, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, points: 0 },
    ] } });
    if (path === '/api/team-matches') return route.fulfill({ json: { incoming: [{ id: 5, home: team, away: { id: 1, title: 'Футбол по субботам', city: 'Алматы' }, status: 'pending', date: '2026-11-15', startTime: '20:00',
      place: 'Школа Аксай', message: 'Сыграем 8 на 8?', homeReport: null, awayReport: null, score: null, side: 'away', myEventId: null, canReport: false, createdAt: now }], outgoing: [], upcoming: [],
      played: [{ id: 4, home: { id: 1, title: 'Футбол по субботам', city: 'Алматы' }, away: team, status: 'reported', date: '2026-11-07', startTime: '20:00', place: 'Школа Аксай', message: '',
        homeReport: null, awayReport: [3, 5], score: null, side: 'home', myEventId: 2, canReport: true, createdAt: now }] } });
    if (path === '/api/notifications') return route.fulfill({ json: { tasks: [] } });
    if (path === '/api/events') return route.fulfill({ json: { active: [], past: [] } });
    if (path === '/api/feed') return route.fulfill({ json: { posts: [] } });
    return route.fulfill({ json: {} });
  });
  return { sent };
}

for (const theme of ['dark', 'light'] as const) {
  test(`find a game: open matches, ads and teams in the ${theme} theme`, async ({ page }) => {
    await world(page, theme);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/find');
    await expect(page.getByRole('heading', { name: 'Найти игру' })).toBeVisible();
    await expect(page.getByLabel('Город')).toHaveValue('Алматы');
    await expect(page.locator('.find-game')).toHaveCount(3);
    await expect(page.getByRole('link', { name: 'Ты в составе' })).toHaveAttribute('href', '/event/42');
    await expect(page.getByRole('link', { name: 'Твоя группа' })).toHaveAttribute('href', '/event/43');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.screenshot({ path: `artifacts/ui/find-games-${theme}.png`, fullPage: true });
    await page.getByRole('tab', { name: 'Объявления' }).click();
    await expect(page).toHaveURL(/tab=ads/);
    await expect(page.getByText('Ищем игрока · Вратарь')).toBeVisible();
    await expect(page.getByText('Ты откликнулся(-ась)')).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.screenshot({ path: `artifacts/ui/find-ads-${theme}.png`, fullPage: true });
    await page.getByRole('tab', { name: 'Команды' }).click();
    await expect(page.getByRole('table', { name: 'Таблица команд, Алматы' }).getByRole('link', { name: 'Бобры с Аксая' })).toHaveAttribute('href', '/team/8');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.screenshot({ path: `artifacts/ui/find-league-${theme}.png`, fullPage: true });
  });
}

test('ask to play from the home screen in a few taps', async ({ page }) => {
  const { sent } = await world(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('link', { name: /Найти игру/ }).click();
  await expect(page).toHaveURL(/\/find$/);
  await page.getByRole('button', { name: 'Хочу сыграть' }).click();
  const sheet = page.getByRole('dialog', { name: 'Попроситься на матч' });
  await expect(sheet.getByText(/увидит твой профиль/)).toBeVisible();
  expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([]);
  await sheet.getByRole('button', { name: 'Отправить заявку' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('button', { name: 'Отменить заявку' })).toBeVisible();
  expect(sent.map(s => s.path)).toContain('/api/find/games/41/request');
});

test('post an ad for the team', async ({ page }) => {
  const { sent } = await world(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/find?tab=ads');
  await page.getByRole('button', { name: 'Разместить объявление' }).click();
  const sheet = page.getByRole('dialog', { name: 'Новое объявление' });
  await expect(sheet.getByRole('button', { name: 'Игрока в команду' })).toHaveAttribute('aria-pressed', 'true');
  await sheet.getByLabel('Позиция').selectOption('goalkeeper');
  await sheet.getByLabel('Текст').fill('Нужен вратарь на субботу, 21:00');
  await page.screenshot({ path: 'artifacts/ui/find-new-ad.png' });
  expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([]);
  await sheet.getByRole('button', { name: 'Опубликовать' }).click();
  await expect(sheet).toBeHidden();
  expect(sent.find(s => s.path === '/api/find/ads')?.body).toEqual({ kind: 'team', city: 'Алматы', position: 'goalkeeper', text: 'Нужен вратарь на субботу, 21:00', communityId: 1 });
});

test('team matches: an incoming challenge and the rival’s score to confirm', async ({ page }) => {
  const { sent } = await world(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/team-matches');
  await expect(page.getByRole('heading', { name: 'Вас вызывают' })).toBeVisible();
  await expect(page.getByText('Соперник ввёл 3:5: подтверди или исправь')).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({ path: 'artifacts/ui/team-matches.png', fullPage: true });
  await page.getByRole('button', { name: 'Счёт' }).click();
  const sheet = page.getByRole('dialog', { name: 'Счёт матча' });
  await expect(sheet.getByRole('button', { name: 'Подтвердить' })).toBeVisible();
  expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([]);
  await page.screenshot({ path: 'artifacts/ui/team-matches-score.png' });
  await sheet.getByRole('button', { name: 'Подтвердить' }).click();
  await expect(sheet).toBeHidden();
  expect(sent.find(s => s.path === '/api/team-matches/4/score')?.body).toEqual({ home: 3, away: 5 });
});
