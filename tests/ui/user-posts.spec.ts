import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { teamApiRoute } from './team-fixture';

// Synthetic data: tests never connect to the bot, D1, or a real group.
const community = { id: 1, title: 'Футбол по субботам' };
const at = (iso: string) => Date.parse(iso);
const PHOTO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100"><rect width="160" height="100" fill="#2e5d3a"/><circle cx="80" cy="50" r="18" fill="#fff"/><path d="M0 70h160" stroke="#fff" stroke-width="2"/></svg>';
const RED_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const none = { reactions: { fire: 0, good: 0, bad: 0 }, myReaction: null };
const media = (id: number, w = 1600, h = 1000) => ({ id, url: `/media/k${id}?e=1&s=x`, width: w, height: h });
const userPost = (id: number, patch: object = {}) => ({ id, author: { userId: 12, name: 'Айкын', photoUrl: null }, team: null, audience: 'groups', text: 'Кто в субботу? Нужны двое на замену.',
  media: [], createdAt: at('2026-11-09T08:30:00Z'), editedAt: null, comments: 0, canEdit: false, canDelete: false, hidden: false, ...none, ...patch });
const matchPost = { id: 2, kind: 'winner', text: 'Красные не оставили шансов: 4 победы из 4.', highlights: ['Красные'], createdAt: at('2026-11-08T17:00:00Z'), eventId: 2, eventDate: '2026-11-08',
  community, userId: null, teamColor: 'red', player: null, reactions: { fire: 6, good: 2, bad: 0 }, myReaction: 'fire', comments: 3 };
const comment = (id: number, userId: number, name: string, text: string, patch: object = {}) => ({ id, author: { userId, name, photoUrl: null }, text, createdAt: at('2026-11-09T08:40:00Z') + id * 60_000, deleted: false, canDelete: false, ...patch });

async function world(page: Page, theme: 'dark' | 'light' = 'dark') {
  await page.clock.setFixedTime(new Date('2026-11-09T09:00:00Z'));
  await page.route('https://telegram.org/**', route => route.fulfill({ body: '' }));
  await page.route('**/media/**', route => route.fulfill({ contentType: 'image/svg+xml', body: PHOTO }));
  const feed = { posts: [matchPost], userPosts: [
    userPost(10, { media: [media(1), media(2, 1000, 1400), media(3)], comments: 2, reactions: { fire: 2, good: 1, bad: 0 } }),
    userPost(11, { author: { userId: 13, name: 'Данияр С.', photoUrl: null }, team: community, audience: 'public', text: 'Поле на субботу забронировано: Школа Аксай, 21:00. Взнос 2 000 ₸, Kaspi после игры. '.repeat(5), createdAt: at('2026-11-09T07:00:00Z') }),
  ] };
  const comments = [comment(1, 13, 'Данияр С.', 'Я буду, возьму мяч.'), comment(2, 14, 'Ерлан', 'Данияр С., а манишки?')];
  const sent: { method: string; path: string; body: unknown }[] = [];
  await teamApiRoute(page, async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (method !== 'GET') sent.push({ method, path, body: path === '/api/media' ? null : request.postDataJSON() });
    if (path === '/api/media') return route.fulfill({ json: media(9, 2, 2) });
    if (method === 'POST' && path === '/api/posts') {
      const body = request.postDataJSON();
      return route.fulfill({ status: 201, json: { post: userPost(30, { author: { userId: 1, name: 'Алихан', photoUrl: null }, text: body.text, audience: body.audience,
        media: body.mediaIds.map((id: number) => media(id, 2, 2)), createdAt: at('2026-11-09T09:00:00Z'), canEdit: true, canDelete: true }) } });
    }
    if (method === 'POST' && /\/comments$/.test(path)) return route.fulfill({ status: 201, json: { comment: comment(40, 1, 'Алихан', request.postDataJSON().text, { canDelete: true, createdAt: at('2026-11-09T09:00:00Z') }) } });
    if (method === 'POST' && path === '/api/activity/read') return route.fulfill({ json: { ok: true } });
    if (method === 'PUT') return route.fulfill({ json: { reactions: { fire: 2, good: 2, bad: 0 }, myReaction: 'good' } });
    if (path === '/api/me') return route.fulfill({ json: { userId: 1, displayName: 'Алихан', kaspiPhone: null, theme, profileCompleted: true, communities: [{ ...community, role: 'organizer' }],
      social: { profileVisibility: 'groups', moderationHidden: false, teams: [] }, posts: { unreadActivity: 2 } } });
    if (path === '/api/notifications') return route.fulfill({ json: { tasks: [] } });
    if (path === '/api/events') return route.fulfill({ json: { active: [], past: [] } });
    if (path === '/api/feed') return route.fulfill({ json: feed });
    if (path === '/api/posts/10') return route.fulfill({ json: { post: { source: 'user', item: feed.userPosts[0] }, comments: { comments, more: false }, canComment: true } });
    if (path === '/api/match-posts/2') return route.fulfill({ json: { post: { source: 'match', item: matchPost }, comments: { comments: comments.slice(0, 1), more: false }, canComment: true } });
    if (path === '/api/activity') return route.fulfill({ json: { unread: 2, items: [
      { id: 1, kind: 'reply', actor: { userId: 14, name: 'Ерлан', photoUrl: null }, others: 0, target: { kind: 'user_post', id: 10 }, preview: 'Алихан, во сколько сбор?', createdAt: at('2026-11-09T08:50:00Z'), unread: true },
      { id: 2, kind: 'reaction', actor: { userId: 13, name: 'Данияр С.', photoUrl: null }, others: 3, target: { kind: 'user_post', id: 10 }, preview: '', createdAt: at('2026-11-09T08:00:00Z'), unread: true },
      { id: 3, kind: 'follow', actor: { userId: 15, name: 'Тимур', photoUrl: null }, others: 0, target: { kind: 'user', id: 15 }, preview: '', createdAt: at('2026-11-08T08:00:00Z'), unread: false },
    ] } });
    if (/^\/api\/users\/\d+\/posts$/.test(path)) return route.fulfill({ json: { posts: [] } });
    return route.fulfill({ json: {} });
  });
  return { sent };
}

for (const theme of ['dark', 'light'] as const) {
  test(`own posts sit in the feed with photos and discussion in the ${theme} theme`, async ({ page }) => {
    await world(page, theme);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const feed = page.locator('section', { has: page.getByRole('heading', { name: 'Лента' }) });
    await expect(feed.locator('ul.feed > li')).toHaveCount(3);
    // По времени: свежий пост игрока, пост команды, затем матч.
    await expect(feed.locator('ul.feed > li').nth(0)).toContainText('Кто в субботу?');
    await expect(feed.locator('ul.feed > li').nth(1)).toContainText('Футбол по субботам');
    await expect(feed.locator('ul.feed > li').nth(2)).toContainText('Красные не оставили шансов');
    await expect(feed.locator('.post-photos.n3 img')).toHaveCount(3);
    await expect(feed.getByRole('link', { name: 'Комментарии, 2' })).toHaveAttribute('href', '/post/10');
    await expect(feed.getByRole('link', { name: 'Комментарии, 3' })).toHaveAttribute('href', '/post/m2');
    // Длинный текст свёрнут, «ещё» раскрывает на месте.
    const team = feed.locator('ul.feed > li').nth(1);
    await expect(team.locator('.post-text.clamped')).toHaveCount(1);
    await team.getByRole('button', { name: 'ещё' }).click();
    await expect(team.locator('.post-text.clamped')).toHaveCount(0);
    await expect(page.locator('.nav-dot')).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.screenshot({ path: `artifacts/ui/user-posts-feed-${theme}.png`, fullPage: true });
  });
}

test('write a post with a photo in a few taps', async ({ page }) => {
  const { sent } = await world(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Написать' }).click();
  const sheet = page.getByRole('dialog', { name: 'Новый пост' });
  await expect(sheet.getByRole('textbox', { name: 'Текст поста' })).toBeFocused();
  await expect(sheet.getByRole('button', { name: 'Опубликовать' })).toBeDisabled();
  // От себя или от команды организатора; «Все» закрыто, пока профиль закрыт, и объясняет почему.
  await expect(sheet.getByRole('radio', { name: 'От себя' })).toHaveAttribute('aria-checked', 'true');
  await expect(sheet.getByRole('radio', { name: 'Все' })).toHaveAttribute('aria-disabled', 'true');
  await expect(sheet.getByText(/Сначала открой профиль/)).toBeVisible();
  await sheet.getByRole('textbox', { name: 'Текст поста' }).fill('Отличная игра вчера! Спасибо всем.');
  await sheet.locator('input[type=file]').setInputFiles({ name: 'goal.png', mimeType: 'image/png', buffer: RED_PNG });
  await expect(sheet.getByRole('img', { name: 'Фото 1' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Опубликовать' })).toBeEnabled();
  await page.screenshot({ path: 'artifacts/ui/user-posts-composer.png' });
  expect((await new AxeBuilder({ page }).include('dialog').analyze()).violations).toEqual([]);
  await sheet.getByRole('button', { name: 'Опубликовать' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText('Опубликовано')).toBeVisible();
  const feed = page.locator('section', { has: page.getByRole('heading', { name: 'Лента' }) });
  await expect(feed.locator('ul.feed > li').first()).toContainText('Отличная игра вчера!');
  expect(sent.find(s => s.path === '/api/posts')?.body).toEqual({ text: 'Отличная игра вчера! Спасибо всем.', audience: 'groups', mediaIds: [9] });
});

test('discussion: reply by name and send, then activity', async ({ page }) => {
  const { sent } = await world(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/post/10');
  await expect(page.getByRole('heading', { name: 'Обсуждение' })).toBeVisible();
  await expect(page.locator('.post-photos.full img')).toHaveCount(3);
  const list = page.getByRole('list', { name: 'Комментарии' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await list.getByRole('listitem').filter({ hasText: 'Ерлан' }).getByRole('button', { name: 'Ответить' }).click();
  const input = page.getByRole('textbox', { name: 'Комментарий' });
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('Ерлан, ');
  await input.pressSequentially('манишки у меня');
  await page.screenshot({ path: 'artifacts/ui/user-posts-discussion.png' });
  await page.getByRole('button', { name: 'Отправить' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await expect(input).toHaveValue('');
  expect(sent.find(s => s.path === '/api/posts/10/comments')?.body).toEqual({ text: 'Ерлан, манишки у меня' });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  // The input stays above everything at the bottom of the screen.
  const box = await page.locator('.comment-composer').boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(844);

  await page.goto('/notifications?tab=activity');
  await expect(page.getByRole('heading', { name: 'Задачи' })).toBeVisible();
  await expect(page.getByRole('tab', { name: /Активность/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('и ещё 3 человека отреагировали на твой пост')).toBeVisible();
  await expect(page.getByRole('link', { name: /Ерлан ответил\(а\) тебе/ })).toHaveAttribute('href', '/post/10');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({ path: 'artifacts/ui/user-posts-activity.png' });
  expect(sent.some(s => s.path === '/api/activity/read')).toBe(true);
});

test('match post discussion opens from the feed', async ({ page }) => {
  await world(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('link', { name: 'Комментарии, 3' }).click();
  await expect(page).toHaveURL(/\/post\/m2$/);
  await expect(page.getByText('Красные не оставили шансов')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Открыть матч' })).toHaveAttribute('href', '/event/2?tab=games');
});
