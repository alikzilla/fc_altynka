import { test, expect } from '../../tests/ui/fixtures';
import { teamApiRoute } from '../../tests/ui/team-fixture';
import { gameStatisticsWorld } from '../../tests/ui/game-statistics-fixture';

// README brand screenshots on synthetic data (pnpm brand:images). Not part of pnpm test:ui.
const OUT = 'artifacts/redesign';
test.use({ viewport: { width: 402, height: 818 }, deviceScaleFactor: 3 });
const community = { id: 1, title: 'Футбол по субботам' };
const at = (iso: string) => Date.parse(iso);
const post = (id: number, kind: string, text: string, patch: object = {}) => ({ id, kind, text, highlights: [], createdAt: at('2026-11-07T17:00:00Z'), eventId: 2, eventDate: '2026-11-07', community, userId: null, teamColor: null, player: null, reactions: { fire: 0, good: 0, bad: 0 }, myReaction: null, ...patch });
const portrait = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="#6d8fb5"/><circle cx="40" cy="30" r="15" fill="#f1d3b8"/><path d="M10 80c0-20 13-30 30-30s30 10 30 30z" fill="#2b3a55"/></svg>';
const main = ['Алихан', 'Данияр', 'Тимур', 'Арман', 'Руслан', 'Ерлан', 'Азамат', 'Никита'].map((name, i) => ({ id: i + 1, seq: i + 1, name, userId: i + 1, guestOfName: null, invitedByUserId: null, level: 5 }));
const event = { community, viewerRole: 'admin', id: 1, date: '2026-11-14', status: 'scheduled', startTime: '21:00', durationHours: 1, place: 'Школа Аксай', limit: 10, mainCount: 8, reserveCount: 0, my: 'main', comment: 'Берём светлые и тёмные футболки', main, reserve: [], teams: null, bill: null };
const card = (award: string, userId: number, name: string, title: string, text: string, patch: object = {}) => ({ award, userId, name, photoUrl: null, title, text, votes: 3, stats: { goals: 2, assists: 1, games: 5, wins: 3 }, sharedWith: [], ...patch });
const ceremony = post(20, 'ceremony', 'Награды матча 7 ноября вручены. MVP — Айкын.', { highlights: ['Айкын'], ceremony: [
  card('mvp', 12, 'Айкын', 'Главный герой вечера', 'Цифры и голоса совпали: 2 гола, 1 пас и звание MVP. Это Айкын.', { photoUrl: 'https://t.me/i/userpic/320/aikyn.jpg', votes: 6 }),
  card('forward', 13, 'Данияр', 'Гроза ворот', 'Острие атаки матча 7 ноября: Данияр.') ] });
const posts = [
  post(1, 'scheduled', 'Матч 14 ноября начнётся в 21:00, Школа Аксай.', { eventId: 1, eventDate: '2026-11-14', createdAt: at('2026-11-09T06:00:00Z') }),
  post(2, 'winner', 'Красные не оставили шансов: 4 победы из 4.', { highlights: ['Красные'], teamColor: 'red', reactions: { fire: 6, good: 2, bad: 0 }, myReaction: 'fire' }),
  post(3, 'hero', 'Айкын — герой матча: 2 гола и 2 передачи.', { highlights: ['Айкын'], userId: 12, player: { userId: 12, name: 'Айкын', photoUrl: null }, reactions: { fire: 3, good: 4, bad: 1 } }),
];
const tasks = [{ kind: 'payment', id: 'payment:1', community, eventId: 2, billId: 2, date: '2026-10-31', place: 'Arena', due: 2500, receiverName: 'Данияр', receiverKaspiPhone: '+77071234567' }];

async function simple(page, feed: object[]) {
  await page.clock.setFixedTime(new Date('2026-11-09T09:00:00Z'));
  await page.route('https://telegram.org/**', r => r.fulfill({ body: '' }));
  await page.route('https://t.me/**', r => r.fulfill({ contentType: 'image/svg+xml', body: portrait }));
  await teamApiRoute(page, async route => {
    const path = new URL(route.request().url()).pathname;
    await route.fulfill({ json: path === '/api/me' ? { userId: 1, displayName: 'Алихан', kaspiPhone: '+77071234567', theme: 'light', communities: [{ ...community, role: 'admin' }] }
      : path === '/api/events' ? { active: [event], past: [] } : path === '/api/notifications' ? { tasks } : path === '/api/feed' ? { posts: feed } : event });
  });
}

test('home', async ({ page }) => {
  await simple(page, posts);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Лента' })).toBeVisible();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/home.png` });
});
test('ceremony', async ({ page }) => {
  await simple(page, [ceremony, ...posts.slice(1)]);
  await page.goto('/');
  const cards = page.getByRole('region', { name: 'Награды матча' });
  await expect(cards.getByRole('group').first()).toBeVisible();
  await page.evaluate(() => scrollTo(0, 0));
  await page.locator('li', { has: cards }).evaluate(el => scrollTo(0, el.getBoundingClientRect().top + scrollY - 46));
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/ceremony.png` });
});
test('event', async ({ page }) => {
  await simple(page, posts);
  await page.goto('/event/1');
  await expect(page.getByText('Алихан').first()).toBeVisible();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/event.png` });
});
test('tasks', async ({ page }) => {
  await simple(page, posts);
  await page.goto('/notifications');
  await expect(page.getByText('2 500').first()).toBeVisible();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/tasks.png` });
});
test('teams', async ({ page }) => {
  const world = gameStatisticsWorld({ count: 2, theme: 'light' });
  await world.attach(page); await page.goto('/event/7?tab=teams');
  await expect(page.getByRole('region', { name: 'Баланс команд' })).toBeVisible();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/teams.png` });
});
test('game', async ({ page }) => {
  const world = gameStatisticsWorld({ started: true, theme: 'light' });
  world.add({ score: [2, 1], scorers: [] });
  await world.attach(page); await page.goto('/event/7?tab=games');
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `${OUT}/games.png` });
  await page.goto('/event/7/game');
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `${OUT}/game.png` });
});
test('matches', async ({ page }) => {
  await simple(page, posts);
  await page.goto('/matches');
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `${OUT}/matches.png` });
});
test('profile', async ({ page }) => {
  await simple(page, posts);
  await page.goto('/profile');
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `${OUT}/profile.png` });
});
test('menu', async ({ page }) => {
  await simple(page, posts);
  await page.goto('/');
  await page.getByRole('button', { name: 'Меню' }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/menu.png` });
});
