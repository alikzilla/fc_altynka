import { test, expect } from './fixtures';
import { teamApiRoute } from './team-fixture';

/** Synthetic roster: whatever the name is (profile link, row-actions button or plain text), its note starts on the same line. */
const row = (id: number, name: string, userId: number | null, extra: object = {}) => ({ id, seq: id, name, userId, guestOfName: null, invitedByUserId: null, ...extra });
const main = [
  row(1, 'Алихан', 1),
  row(2, 'Никита', 20, { addedByName: 'Алихан' }),
  row(3, 'Ержан', 50, { invitedByName: 'Алихан' }),
  row(4, 'Мади', null, { guestOfName: 'Алихан', invitedByUserId: 1, invite: { expiresAt: Date.now() + 9 * 60_000 } }),
  row(5, 'Серик', null, { guestOfName: 'Данияр', invitedByUserId: 2 }),
];
const event = { id: 7, date: '2099-01-01', serverNow: Date.now(), status: 'collecting', startTime: null, durationHours: null, place: null, limit: 10, mainCount: main.length, reserveCount: 0,
  my: 'main', main, reserve: [], teams: null, bill: null, comment: null, community: { id: 1, title: 'Группа' }, viewerRole: 'player' };

for (const theme of ['dark', 'light']) test(`roster notes line up with the player's name in ${theme}`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(`window.Telegram={WebApp:{initData:'',initDataUnsafe:{},ready(){},expand(){},openLink(){},BackButton:{show(){},hide(){},onClick(){},offClick(){}}}}`);
  await page.route('https://telegram.org/**', r => r.fulfill({ body: '' }));
  await teamApiRoute(page, r => {
    const path = new URL(r.request().url()).pathname;
    if (path === '/api/me') return r.fulfill({ json: { userId: 1, displayName: 'Алихан', profileCompleted: true, theme, communities: [{ id: 1, title: 'Группа', role: 'player' }], guestMatches: [] } });
    if (path === '/api/notifications') return r.fulfill({ json: { tasks: [] } });
    return r.fulfill({ json: event });
  });
  await page.goto('/event/7');
  await expect(page.locator('.person .match-guest')).toHaveCount(4);
  // Left edge of the name's first glyph against the left edge of each note in the same row.
  const offsets = await page.locator('.person .name').evaluateAll(names => names.flatMap(name => {
    const note = name.querySelector('.match-guest');
    if (!note) return [];
    const walker = document.createTreeWalker(name, NodeFilter.SHOW_TEXT);
    const text = walker.nextNode()!;
    const range = document.createRange();
    range.selectNodeContents(text);
    return [{ name: text.textContent, dx: Math.round(range.getBoundingClientRect().left - note.getBoundingClientRect().left) }];
  }));
  expect(offsets).toEqual([
    { name: 'Никита', dx: 0 }, { name: 'Ержан', dx: 0 }, { name: 'Мади', dx: 0 }, { name: 'Серик', dx: 0 },
  ]);
});
