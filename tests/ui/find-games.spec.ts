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
    if (path === '/api/find/teams') return route.fulfill({ json: { city: 'Алматы', teams: [{ ...team, players: 18, following: false }] } });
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
    await expect(page.getByRole('link', { name: /Бобры с Аксая/ })).toHaveAttribute('href', '/team/8');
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
