import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { gameStatisticsWorld } from './game-statistics-fixture';
import { close, longWorld, sheet, visit } from './long-world';

/**
 * Чёрная и белая темы: каждый основной экран и шторка проходят axe (в том числе контраст) и не скроллятся вбок.
 * MONO_SHOTS=1 сохраняет снимки в artifacts/ui/mono для ручного просмотра.
 */
const THEMES = ['black', 'white'] as const;
const PLAYER = ['/', '/matches', '/notifications', '/profile', '/profile/settings/payment', '/players', '/players/2', '/stats', '/venues', '/event/2', '/event/2?tab=teams', '/event/3?tab=bill', '/event/4/review', '/event/5/review'];
const ORGANIZER = ['/new', '/event/1', '/event/3?tab=bill'];

const axe = async (page: Page) => expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
const shot = (page: Page, theme: string, label: string) => process.env.MONO_SHOTS
  ? page.screenshot({ path: `artifacts/ui/mono/${theme}-${label.replace(/[^a-z0-9]+/gi, '_')}.png`, fullPage: true }) : undefined;

test.use({ viewport: { width: 390, height: 844 } });
test.describe.configure({ timeout: 180_000 });

for (const theme of THEMES) {
  test(`${theme}: player screens are readable and keep the strict palette`, async ({ page }) => {
    await longWorld(page, 'player', { theme });
    for (const path of PLAYER) {
      await visit(page, path);
      await expect(page.locator('html')).toHaveAttribute('data-palette', 'mono');
      await shot(page, theme, path);
      await axe(page);
    }
    await visit(page, '/profile');
    const picker = await sheet(page, page.getByRole('button', { name: /^Тема/ }), 'Тема');
    await expect(picker.getByRole('button', { name: theme === 'black' ? 'Чёрная' : 'Белая' })).toHaveAttribute('aria-pressed', 'true');
    await shot(page, theme, 'theme-sheet');
    await axe(page);
    await close(page);
    await visit(page, '/event/2');
    await sheet(page, page.getByRole('button', { name: 'Изменить', exact: true }), 'Твоё участие');
    await shot(page, theme, 'participation-sheet');
    await axe(page);
  });

  test(`${theme}: organizer screens are readable`, async ({ page }) => {
    await longWorld(page, 'admin', { theme });
    for (const path of ORGANIZER) {
      await visit(page, path);
      await shot(page, theme, `admin${path}`);
      await axe(page);
    }
  });

  test(`${theme}: the game screen is readable`, async ({ page }) => {
    const world = gameStatisticsWorld({ count: 3, theme });
    world.start();
    world.add({ score: [2, 1], scorers: [] });
    world.setTimer({ gameSequence: 2, durationSec: 360, startedAt: Date.now() - 1000, pausedAt: null, pausedMs: 0, updatedAt: Date.now() - 1000 });
    await world.attach(page);
    for (const path of ['/event/7/game', '/event/7?tab=games']) {
      await visit(page, path);
      await shot(page, theme, path);
      await axe(page);
    }
  });
}
