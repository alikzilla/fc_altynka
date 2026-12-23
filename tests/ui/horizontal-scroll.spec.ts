import { expect, test } from './fixtures';
import { gameStatisticsWorld } from './game-statistics-fixture';
import { close, LONG, longWorld, name, place, sheet, visit } from './long-world';

/**
 * Worst case for width: a 320px phone, names and titles without a single space, the largest amounts.
 * The shared fixture fails the test as soon as the page or any sheet can scroll sideways; each step
 * here only has to open the screen or the sheet.
 */
test.use({ viewport: { width: 320, height: 640 } });
test.describe.configure({ timeout: 120_000 });

test('player screens and their sheets never scroll sideways with long names at 320px', async ({ page }) => {
  await longWorld(page, 'player');
  await visit(page, '/');
  await expect(page.getByRole('heading', { name: 'Лента' })).toBeVisible();
  await sheet(page, page.getByRole('button', { name: /герой матча/ }), 'Профиль игрока');
  await close(page);
  for (const path of ['/matches', '/matches?view=past', '/notifications', '/profile', '/profile/settings/name', '/profile/settings/payment', '/profile/settings/football', '/players', '/players/2', '/stats', '/venues', '/event/2', '/event/2?tab=teams', '/event/3?tab=bill', '/event/4?tab=bill', '/event/4/review', '/event/5/review'])
    await visit(page, path);
  await visit(page, '/stats');
  await page.getByRole('button', { name: 'Химия' }).click();
  for (const board of ['Связки', 'Тройки', 'Дуэли']) {
    await page.getByRole('button', { name: board }).click();
    await expect(page.getByRole('list', { name: `Химия: ${board}` })).toBeVisible();
  }
  await visit(page, '/profile/availability');
  await expect(page.getByRole('dialog', { name: 'Когда могу играть' })).toBeVisible();
  await visit(page, '/event/2');
  await sheet(page, page.getByRole('button', { name: 'Изменить', exact: true }), 'Твоё участие');
  await close(page);
  await sheet(page, page.getByRole('button', { name: 'Добавить', exact: true }), 'Кого добавить');
  await page.getByRole('button', { name: 'Друга по ссылке', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Привести друга' })).toBeVisible();
  await close(page);
  await sheet(page, page.getByRole('button', { name: 'Добавить', exact: true }), 'Кого добавить');
  await page.getByRole('button', { name: 'Участника группы', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Записать участников' });
  await expect(picker).toBeVisible();
  await expect(picker.locator('.pick-row').first()).toBeVisible();
  for (const row of await picker.locator('.pick-row').all()) await row.click();
  await expect(picker.getByRole('button', { name: /^Добавить \d+ участник/ })).toBeVisible();
  await close(page);
});

test('social screens and sheets never scroll sideways with long names at 320px', async ({ page }) => {
  await longWorld(page, 'admin', { social: true });
  await visit(page, '/');
  await page.getByRole('tab', { name: 'Подписки' }).click();
  await expect(page.getByText(/забрали вечер/)).toBeVisible();
  await visit(page, '/discover');
  await expect(page.getByRole('heading', { name: 'Мои подписки' })).toBeVisible();
  await page.getByRole('searchbox').fill('Алекс');
  await expect(page.getByRole('heading', { name: 'Открытые профили' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Из моих групп' })).toBeVisible();
  await page.getByRole('button', { name: 'Команды' }).click();
  await expect(page.getByRole('heading', { name: 'Открытые команды' })).toBeVisible();
  await visit(page, '/players');
  await expect(page.getByRole('link', { name: /Найти другие команды и игроков/ })).toBeVisible();
  await visit(page, '/team/50');
  await expect(page.getByText('Открытая команда')).toBeVisible();
  const menu = await sheet(page, page.getByRole('button', { name: 'Действия с командой' }), `${LONG}Открытая`);
  await sheet(page, menu.getByRole('button', { name: /Пожаловаться/ }), 'Пожаловаться на команду');
  await close(page);
  await visit(page, '/players/6');
  await expect(page.getByRole('button', { name: 'Подписаться' })).toBeVisible();
  await sheet(page, page.getByRole('button', { name: 'Пожаловаться или заблокировать' }), name(6));
  await close(page);
  await visit(page, '/profile');
  await sheet(page, page.getByRole('button', { name: /Кто видит мой профиль/ }), 'Кто видит мой профиль');
  await close(page);
  await sheet(page, page.getByRole('button', { name: /Заблокированные/ }), 'Заблокированные');
  await close(page);
});

test('own posts, the composer, the discussion and activity never scroll sideways at 320px', async ({ page }) => {
  await longWorld(page, 'admin', { social: true });
  await page.route('**/media/**', r => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="#365"/></svg>' }));
  await visit(page, '/');
  await expect(page.locator('.post-photos.n4').first()).toBeVisible();
  const composer = await sheet(page, page.getByRole('button', { name: 'Написать' }), 'Новый пост');
  await composer.getByRole('radio').nth(1).click();
  await close(page);
  await sheet(page, page.locator('.user-post').first().getByRole('button', { name: 'Действия с постом' }), 'Пост');
  await close(page);
  await visit(page, '/post/77');
  await expect(page.getByRole('button', { name: 'Показать предыдущие' })).toBeVisible();
  await page.getByRole('list', { name: 'Комментарии' }).getByRole('button', { name: 'Ответить' }).first().click();
  await sheet(page, page.getByRole('button', { name: 'Действия с комментарием' }).first(), 'Комментарий');
  await close(page);
  await visit(page, '/notifications?tab=activity');
  await expect(page.getByText(/ещё 999 человек/)).toBeVisible();
  await visit(page, '/profile');
  await expect(page.getByRole('heading', { name: 'Мои посты' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Сохранённое' })).toBeVisible();
});

test('stories, polls and popular never scroll sideways at 320px', async ({ page }) => {
  // Истории не листаются сами, пока шаг открывает листы.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await longWorld(page, 'admin', { social: true });
  await page.route('**/media/**', r => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="#365"/></svg>' }));
  await visit(page, '/');
  await expect(page.locator('.poll-option').first()).toBeVisible();
  await expect(page.locator('.post-pinned-note')).toBeVisible();
  await page.getByRole('tab', { name: 'Популярное' }).click();
  await expect(page.locator('.poll-option').first()).toBeVisible();
  await page.getByRole('tab', { name: 'Мои группы' }).click();
  const viewer = await sheet(page, page.getByRole('button', { name: /^История: / }).first(), new RegExp(LONG));
  await expect(viewer.locator('.story-text')).toBeVisible();
  await close(page);
  const own = await sheet(page, page.getByRole('button', { name: 'Моя история' }), new RegExp(LONG));
  await sheet(page, own.getByRole('button', { name: /просмотров/ }), 'Просмотры');
  await close(page);
  await close(page);
  const composer = await sheet(page, page.getByRole('button', { name: 'Написать' }), 'Новый пост');
  await composer.getByRole('button', { name: 'Опрос' }).click();
  await composer.getByRole('textbox', { name: 'Вариант 1' }).fill(`${'Ж'.repeat(60)}`);
  await close(page);
});

test('find a game, ads and open spots never scroll sideways at 320px', async ({ page }) => {
  await longWorld(page, 'admin', { social: true });
  await visit(page, '/find');
  await expect(page.getByRole('button', { name: 'Отменить заявку' })).toBeVisible();
  await sheet(page, page.getByRole('button', { name: 'Хочу сыграть' }), 'Попроситься на матч');
  await close(page);
  await visit(page, '/find?tab=ads');
  await sheet(page, page.getByRole('button', { name: 'Откликнуться' }), 'Откликнуться');
  await close(page);
  await sheet(page, page.getByRole('button', { name: 'Разместить объявление' }), 'Новое объявление');
  await close(page);
  await visit(page, '/find?tab=teams');
  await expect(page.getByRole('table')).toBeVisible();
  await visit(page, '/team-matches');
  await expect(page.getByRole('button', { name: 'Принять' })).toBeVisible();
  await sheet(page, page.getByRole('button', { name: 'Счёт' }), 'Счёт матча');
  await close(page);
  await visit(page, '/team/50');
  await expect(page.getByText('1016')).toBeVisible();
  await sheet(page, page.getByRole('button', { name: 'Вызвать на матч' }), 'Вызвать на матч');
  await close(page);
  await visit(page, '/event/1');
  await expect(page.getByRole('button', { name: 'Принять' })).toBeVisible();
  await sheet(page, page.getByRole('button', { name: 'Изменить набор' }), 'Ищем игроков');
  await close(page);
  await visit(page, '/profile');
  await expect(page.getByText('Мой город')).toBeVisible();
});

test('organizer screens and their sheets never scroll sideways with long names at 320px', async ({ page }) => {
  await longWorld(page, 'admin');
  for (const path of ['/', '/new', '/event/1', '/event/1/schedule', '/event/2?tab=teams', '/event/3?tab=bill', '/players', '/venues'])
    await visit(page, path);
  await visit(page, '/event/1');
  await sheet(page, page.getByRole('button', { name: `Действия: ${name(2)}` }), name(2));
  await close(page);
  const menu = await sheet(page, page.getByRole('button', { name: 'Действия матча' }), 'Действия матча');
  await sheet(page, menu.getByRole('button', { name: 'Перенести на другой день' }), 'Перенести матч');
  await close(page);
  await visit(page, '/event/1/schedule');
  const venue = page.getByRole('button', { name: /площадк|Место/i }).first();
  if (await venue.count()) { await sheet(page, venue, 'Место проведения'); await close(page); }
  await visit(page, '/event/3?tab=bill');
  const edit = await sheet(page, page.getByRole('button', { name: 'Изменить', exact: true }), 'Изменить счёт');
  await edit.getByRole('button', { name: '+ Расход' }).click();
  await close(page);
  await visit(page, '/players');
  await page.getByRole('button', { name: `Управление: ${name(2)}` }).first().click();
  await expect(page.getByRole('button', { name: 'Отметить травму' })).toBeVisible();
  await visit(page, '/venues');
  await sheet(page, page.getByRole('button', { name: `Изменить площадку ${place}` }), 'Площадка');
  await close(page);
});

test('the game protocol and its sheets never scroll sideways with long names at 320px', async ({ page }) => {
  const world = gameStatisticsWorld({ count: 3 });
  for (let i = 0; i < 6; i++) world.makeGuest(i, name(i + 1), i % 2 ? 'Али' : name(9));
  world.start();
  world.add({ score: [9, 8], scorers: [] });
  await world.attach(page);
  await visit(page, '/event/7?tab=games');
  await visit(page, '/event/7/game');
  await sheet(page, page.getByRole('button', { name: 'Действия', exact: true }), 'Протокол матча');
  await close(page);
  const goalSheet = await sheet(page, page.locator('.live-score-plus').first(), /^Гол /);
  await goalSheet.getByRole('button', { name: 'Засчитать гол', exact: true }).click();
  await expect(goalSheet).toHaveCount(0);
  await sheet(page, page.getByRole('button', { name: 'Действия', exact: true }), 'Протокол матча');
  await page.getByRole('button', { name: 'К следующей игре', exact: true }).click();
  await expect(page.getByRole('dialog', { name: /^Записать игру/ })).toBeVisible();
  await close(page);
  await visit(page, '/event/7?tab=teams');
  const kit = page.getByRole('button', { name: /Изменить цвет:/ }).first();
  if (await kit.count()) { await sheet(page, kit, /Цвет|Форма/); await close(page); }
});

test('the game screen of a participant never scrolls sideways at 320px', async ({ page }) => {
  const world = gameStatisticsWorld({ count: 3 });
  for (let i = 0; i < 6; i++) world.makeGuest(i, name(i + 1), i % 2 ? 'Али' : name(9));
  world.start();
  world.setTimer({ gameSequence: 1, durationSec: 360, startedAt: Date.now() - 1000, pausedAt: null, pausedMs: 0, updatedAt: Date.now() - 1000 });
  await world.attach(page, { manage: false, userId: 2 });
  await visit(page, '/event/7/game');
  await expect(page.getByRole('timer')).toBeVisible();
});
