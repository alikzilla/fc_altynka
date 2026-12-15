import { inviteHtml, inviteText } from '../../src/render/invite';

const view = { inviterName: 'Игрок <1>', communityTitle: 'FC Altynka', date: '2026-11-07', startTime: '21:00', place: 'Арена' };

test('the invite message says who calls, where and when, and that the place is held 10 minutes', () => {
  expect(inviteHtml(view)).toBe('<b>Пошли играть</b>\nИгрок &lt;1&gt; зовёт тебя на матч FC Altynka\nсуббота, 7 ноября, 21:00 · Арена\nМесто держим 10 минут');
  expect(inviteText({ ...view, startTime: null, place: null })).toBe('Пошли играть\nИгрок <1> зовёт тебя на матч FC Altynka\nсуббота, 7 ноября\nМесто держим 10 минут');
});
