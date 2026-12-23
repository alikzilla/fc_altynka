import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { teamApiRoute } from './team-fixture';

// Synthetic data: tests never connect to the bot, D1, or a real group.
const now = Date.parse('2026-11-09T09:00:00Z');
const community = { id: 1, title: 'Футбол по субботам' };
const PHOTO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 140"><rect width="90" height="140" fill="#2e5d3a"/><circle cx="45" cy="70" r="14" fill="#fff"/><path d="M0 100h90" stroke="#fff" stroke-width="2"/></svg>';
const none = { reactions: { fire: 0, good: 0, bad: 0 }, myReaction: null };
const author = (userId: number, name: string) => ({ userId, name, photoUrl: null });
const userPost = (id: number, patch: object = {}) => ({ id, author: author(12, 'Айкын'), team: null, audience: 'groups', text: 'Во сколько собираемся в субботу?',
  media: [], createdAt: now - 1_800_000, editedAt: null, comments: 0, canEdit: false, canDelete: false, hidden: false, saved: false, pinned: false, canPin: false, poll: null, ...none, ...patch });
const story = (id: number, text: string, patch: object = {}) => ({ id, text, media: null, createdAt: now - 3_600_000, expiresAt: now + 20 * 3_600_000, viewed: false, views: null,
  canDelete: false, myReaction: null, ...patch });
const stories = { authors: [
  { key: 'u1', name: 'Алихан', photoUrl: null, team: null, userId: 1, mine: true, seen: true, stories: [story(1, 'Разминка перед игрой', { viewed: true, views: 7, canDelete: true })] },
  { key: 'c1', name: 'Футбол по субботам', photoUrl: null, team: { id: 1 }, userId: null, mine: false, seen: false, stories: [
    story(2, 'Поле на субботу забронировано!', { media: { id: 5, url: '/media/k5?e=1&s=x', width: 900, height: 1400 } }), story(3, 'Манишки берёт Данияр')] },
  { key: 'u13', name: 'Данияр С.', photoUrl: null, team: null, userId: 13, mine: false, seen: true, stories: [story(4, 'Кто на замену?', { viewed: true })] },
] };

async function world(page: Page, theme: 'dark' | 'light' = 'dark') {
  await page.clock.setFixedTime(new Date(now));
  await page.route('https://telegram.org/**', route => route.fulfill({ body: '' }));
  await page.route('**/media/**', route => route.fulfill({ contentType: 'image/svg+xml', body: PHOTO }));
  const sent: { method: string; path: string; body: unknown }[] = [];
  const feed = { posts: [], userPosts: [
    userPost(10, { poll: { options: [{ text: '19:00', votes: 0 }, { text: '20:00', votes: 0 }, { text: '21:00', votes: 0 }], total: 0, myVote: null, showResults: false } }),
    userPost(11, { author: author(13, 'Данияр С.'), text: 'Вчерашний матч: 7:5, спасибо всем!', media: [{ id: 6, url: '/media/k6?e=1&s=x', width: 1600, height: 1000 }], createdAt: now - 7_200_000, saved: true }),
  ] };
  await teamApiRoute(page, async route => {
    const request = route.request();
    const url = new URL(request.url()), path = url.pathname, method = request.method();
    if (method !== 'GET') sent.push({ method, path, body: request.postData() ? request.postDataJSON() : null });
    if (method === 'PUT' && path === '/api/posts/10/poll') return route.fulfill({ json: { options: [{ text: '19:00', votes: 2 }, { text: '20:00', votes: 5 }, { text: '21:00', votes: 1 }], total: 8, myVote: 1, showResults: true } });
    if (method === 'PUT' && /reaction$/.test(path)) return route.fulfill({ json: { reactions: { fire: 1, good: 0, bad: 0 }, myReaction: 'fire' } });
    if (method !== 'GET') return route.fulfill({ json: { ok: true } });
    if (path === '/api/me') return route.fulfill({ json: { userId: 1, displayName: 'Алихан', kaspiPhone: null, theme, profileCompleted: true, communities: [{ ...community, role: 'organizer' }],
      social: { profileVisibility: 'groups', moderationHidden: false, teams: [] }, posts: { unreadActivity: 0 } } });
    if (path === '/api/stories') return route.fulfill({ json: stories });
    if (path === '/api/stories/1/viewers') return route.fulfill({ json: { viewers: [{ ...author(13, 'Данияр С.'), viewedAt: now - 600_000 }, { ...author(14, 'Ерлан'), viewedAt: now - 1_200_000 }] } });
    if (path === '/api/feed' && url.searchParams.get('tab') === 'popular') return route.fulfill({ json: { posts: [], userPosts: [feed.userPosts[1], feed.userPosts[0]] } });
    if (path === '/api/feed') return route.fulfill({ json: feed });
    if (path === '/api/notifications') return route.fulfill({ json: { tasks: [] } });
    if (path === '/api/events') return route.fulfill({ json: { active: [], past: [] } });
    return route.fulfill({ json: {} });
  });
  return { sent };
}

for (const theme of ['dark', 'light'] as const) {
  test(`stories row, poll and popular tab on Home in the ${theme} theme`, async ({ page }) => {
    const { sent } = await world(page, theme);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const row = page.getByRole('region', { name: 'Истории' });
    await expect(row.getByRole('button')).toHaveCount(3);
    await expect(row.getByRole('button').nth(1)).toHaveAccessibleName('История: Футбол по субботам (новая)');
    await expect(page.getByRole('tab', { name: 'Популярное' })).toBeVisible();
    await expect(page.getByText('результаты после голоса', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: '20:00' }).click();
    await expect(page.getByText('63%')).toBeVisible();
    expect(sent.find(s => s.path === '/api/posts/10/poll')?.body).toEqual({ option: 1 });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.screenshot({ path: `artifacts/ui/social-mechanics-home-${theme}.png` });
    await page.getByRole('tab', { name: 'Популярное' }).click();
    await expect(page.locator('ul.feed > li').first()).toContainText('Вчерашний матч');
  });
}

test('watch stories: progress, tap through, fire, own views', async ({ page }) => {
  const { sent } = await world(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'История: Футбол по субботам (новая)' }).click();
  const viewer = page.getByRole('dialog', { name: 'Футбол по субботам' });
  await expect(viewer.getByText('Поле на субботу забронировано!')).toBeVisible();
  await expect(viewer.locator('.story-progress > span')).toHaveCount(2);
  await expect.poll(() => sent.some(s => s.path === '/api/stories/2/view')).toBe(true);
  expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([]);
  await page.screenshot({ path: 'artifacts/ui/social-mechanics-story.png' });
  await viewer.getByRole('button', { name: 'Огонь' }).click();
  expect(sent.find(s => s.path === '/api/posts/2/reaction')?.body).toEqual({ reaction: 'fire' });
  await viewer.getByRole('button', { name: 'Следующая история' }).click();
  await expect(viewer.getByText('Манишки берёт Данияр')).toBeVisible();
  await viewer.getByRole('button', { name: 'Закрыть' }).click();
  await expect(viewer).toBeHidden();

  await page.getByRole('button', { name: 'Моя история' }).click();
  const own = page.getByRole('dialog', { name: 'Алихан' });
  await own.getByRole('button', { name: '7 просмотров' }).click();
  const viewers = page.getByRole('dialog', { name: 'Просмотры' });
  await expect(viewers.getByText('Ерлан')).toBeVisible();
  await page.screenshot({ path: 'artifacts/ui/social-mechanics-viewers.png' });
});

test('write a poll and a story', async ({ page }) => {
  const { sent } = await world(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Написать' }).click();
  const composer = page.getByRole('dialog', { name: 'Новый пост' });
  await composer.getByRole('textbox', { name: 'Текст поста' }).fill('Во сколько играем?');
  await composer.getByRole('button', { name: 'Опрос' }).click();
  await composer.getByRole('textbox', { name: 'Вариант 1' }).fill('19:00');
  await composer.getByRole('textbox', { name: 'Вариант 2' }).fill('20:00');
  await composer.getByRole('button', { name: 'Вариант', exact: true }).click();
  await composer.getByRole('textbox', { name: 'Вариант 3' }).fill('21:00');
  await page.screenshot({ path: 'artifacts/ui/social-mechanics-poll-composer.png' });
  expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([]);
  await composer.getByRole('button', { name: 'Опубликовать' }).click();
  await expect.poll(() => (sent.find(s => s.path === '/api/posts')?.body as { poll?: string[] })?.poll).toEqual(['19:00', '20:00', '21:00']);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Моя история' }).click();
  await page.getByRole('dialog', { name: 'Алихан' }).getByRole('button', { name: 'Ещё' }).click();
  const storySheet = page.getByRole('dialog', { name: 'Новая история' });
  await storySheet.getByRole('textbox', { name: 'Текст истории' }).fill('Кто сегодня на поле?');
  expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([]);
  await storySheet.getByRole('button', { name: 'Опубликовать' }).click();
  await expect.poll(() => sent.filter(s => s.path === '/api/posts').map(s => (s.body as { story?: boolean }).story)).toContain(true);
});
