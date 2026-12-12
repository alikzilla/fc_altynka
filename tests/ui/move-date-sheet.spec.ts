import { teamApiRoute } from './team-fixture';
import { test, expect, type Page } from './fixtures';
import AxeBuilder from '@axe-core/playwright';
import { addDays, todayAlmaty } from '../../packages/core/src';

/** Synthetic data: the strip counts who can play, the request never leaves the page. */
const today = todayAlmaty(new Date());
const match = { id: 7, date: today, serverNow: Date.now(), status: 'collecting', startTime: null, durationHours: null, place: null, limit: 10, mainCount: 0, reserveCount: 0, my: null, main: [], reserve: [], teams: null, bill: null, comment: null, community: { id: 1, title: 'FC Altynka' } };
const person = (i: number) => ({ userId: i, name: `Игрок ${i}`, parts: ['evening'] });

async function setup(page: Page, theme: string) {
  const moves: unknown[] = [];
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(`window.Telegram={WebApp:{initData:'',initDataUnsafe:{},ready(){},expand(){},openLink(){},BackButton:{show(){},hide(){},onClick(){},offClick(){}}}}`);
  await page.route('https://telegram.org/**', r => r.fulfill({ body: '' }));
  await teamApiRoute(page, r => {
    const path = new URL(r.request().url()).pathname;
    if (path === '/api/me') return r.fulfill({ json: { userId: 1, displayName: 'Организатор', role: 'organizer', profileCompleted: true, theme } });
    if (path === '/api/notifications') return r.fulfill({ json: { tasks: [] } });
    if (path === '/api/availability/summary') return r.fulfill({ json: { days: [1, 2].map(n => ({ date: addDays(today, n), yes: [1, 2, 3, 4, 5, 6].slice(0, 9 - n * 3).map(person), no: [], unknown: 4 })) } });
    if (path === '/api/events/7/date') { moves.push(r.request().postDataJSON()); return r.fulfill({ json: { kind: 'ok' } }); }
    return r.fulfill({ json: path === '/api/events' ? { active: [match], past: [] } : match });
  });
  return moves;
}

for (const theme of ['dark', 'light']) for (const width of [320, 390]) {
  test(`moving a match picks a day from the strip at ${width}px in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    const moves = await setup(page, theme);
    await page.goto('/event/7');
    await page.getByRole('button', { name: 'Действия матча' }).click();
    await page.getByRole('dialog', { name: 'Действия матча' }).getByRole('button', { name: 'Перенести на другой день' }).click();
    const sheet = page.getByRole('dialog', { name: 'Перенести матч' });
    const days = sheet.getByRole('group', { name: 'Дата' }).getByRole('button');
    await expect(days.first()).toBeDisabled();
    await days.nth(1).click();
    const submit = sheet.getByRole('button', { name: /^Перенести на / });
    await expect(submit).toBeEnabled();
    await expect(submit).toBeInViewport();
    expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
    if (process.env.MOVE_DATE_SHOTS) await page.screenshot({ path: `artifacts/move-date-${width}-${theme}.png` });
    await submit.click();
    await expect(sheet).toBeHidden();
    expect(moves).toEqual([{ date: addDays(today, 1) }]);
  });
}
