import { teamApiRoute } from './team-fixture';
import { test, expect, type Page } from './fixtures';
import AxeBuilder from '@axe-core/playwright';
import { todayAlmaty } from '../../packages/core/src';

/** Synthetic data: names without spaces, 40 letters each, and the POST never leaves the page. */
const today = todayAlmaty(new Date());
const long = (i: number) => `Участник${'Длинноеимя'.repeat(3)}${i}`.slice(0, 40);
const me = { id: 1, seq: 1, name: 'Игрок', userId: 2, guestOfName: null, invitedByUserId: null, addedByName: null, addedByUserId: null };
const match = { id: 7, date: today, serverNow: Date.now(), status: 'collecting', startTime: null, durationHours: null, place: null, limit: 10, mainCount: 1, reserveCount: 0, my: 'main', main: [me], reserve: [], teams: null, bill: null, comment: null, community: { id: 1, title: 'FC Altynka' }, viewerRole: 'player' };

async function setup(page: Page, theme: string) {
  const posts: unknown[] = [];
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(`window.Telegram={WebApp:{initData:'',initDataUnsafe:{},ready(){},expand(){},openLink(){},BackButton:{show(){},hide(){},onClick(){},offClick(){}}}}`);
  await page.route('https://telegram.org/**', r => r.fulfill({ body: '' }));
  await teamApiRoute(page, r => {
    const path = new URL(r.request().url()).pathname;
    if (path === '/api/me') return r.fulfill({ json: { userId: 2, displayName: 'Игрок', role: 'player', profileCompleted: true, theme, communities: [{ id: 1, title: 'FC Altynka', role: 'player' }] } });
    if (path === '/api/notifications') return r.fulfill({ json: { tasks: [] } });
    if (path === '/api/events/7/members' && r.request().method() === 'GET') return r.fulfill({ json: [1, 2, 3, 4, 5, 6, 7, 8].map(i => ({ userId: 10 + i, displayName: long(i), photoUrl: null })) });
    if (path === '/api/events/7/members') { posts.push(r.request().postDataJSON()); return r.fulfill({ json: { added: [{ userId: 11, kind: 'main', position: 2 }, { userId: 13, kind: 'main', position: 3 }], skipped: [] } }); }
    return r.fulfill({ json: path === '/api/events' ? { active: [match], past: [] } : match });
  });
  return posts;
}

for (const theme of ['dark', 'light']) for (const width of [320, 390]) {
  test(`groupmates are picked several at a time at ${width}px in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    const posts = await setup(page, theme);
    await page.goto('/event/7');
    await page.getByRole('button', { name: 'Добавить', exact: true }).click();
    await page.getByRole('dialog', { name: 'Кого добавить' }).getByRole('button', { name: 'Участника группы' }).click();
    const sheet = page.getByRole('dialog', { name: 'Записать участников' });
    await expect(sheet.getByRole('button', { name: long(1) })).toBeVisible();
    await expect(sheet.getByRole('button', { name: /^Добавить/ })).toHaveCount(0);
    await sheet.getByRole('button', { name: long(1) }).click();
    await sheet.getByRole('button', { name: long(3) }).click();
    const submit = sheet.getByRole('button', { name: 'Добавить 2 участников' });
    await expect(submit).toBeInViewport();
    expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
    if (process.env.ADD_MEMBERS_SHOTS) await page.screenshot({ path: `artifacts/add-members-${width}-${theme}.png` });
    await submit.click();
    await expect(sheet).toBeHidden();
    expect(posts).toEqual([{ userIds: [11, 13] }]);
  });
}
