import type { EventDetailDto, MeDto } from '@altynka/core';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { App } from '../src/App';
import { queryClient, resourceKey } from '../src/lib/queryClient';

const signup = { id: 1, seq: 1, userId: 2, name: 'Айдос Нуспеков', invitedByUserId: null, guestOfName: null };
let me: MeDto;
let ev: EventDetailDto;
let requests: string[];
let finishJoin: (() => void) | undefined;
let delayJoin: boolean;
beforeEach(() => {
  me = { userId: 2, displayName: 'Айдос Нуспеков', kaspiPhone: null, communities: [{ id: 1, title: 'FC Altynka', role: 'player' }] };
  ev = { id: 7, community: { id: 1, title: 'FC Altynka' }, viewerRole: 'player', date: '2026-11-08', status: 'scheduled', startTime: '20:00', durationHours: 2, place: 'Arena Football · Абая, 150', comment: 'Берём две футболки', limit: 15, mainCount: 0, reserveCount: 0, my: null, main: [], reserve: [], teams: null, bill: null };
  ev.serverNow=Date.parse('2026-11-08T05:00:00Z');
  requests = []; delayJoin = false; finishJoin = undefined;
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/me') return Response.json(me);
    if (path === '/api/notifications') return Response.json({ tasks: [] });
    if (path === '/api/events/7') return Response.json(ev);
    if (init?.method) {
      requests.push(`${init.method} ${path}`);
      if (path.endsWith('/join')) {
        if (delayJoin) await new Promise<void>(resolve => { finishJoin = resolve; });
        ev = { ...ev, my: 'main', main: [signup], mainCount: 1 };
        return Response.json({ kind: 'main', position: 1 });
      }
      return Response.json({ kind: 'ok' });
    }
    throw new Error(`Unexpected ${path}`);
  }));
});
afterEach(() => vi.unstubAllGlobals());
function open(tab = 'list') {
  const loc = memoryLocation({ path: `/event/7?tab=${tab}`, record: true });
  return { ...render(<Router hook={loc.hook} searchHook={loc.searchHook}><App /></Router>), loc };
}

test.each(['list', 'teams', 'bill'])('participation is available in the shared card on %s', async tab => {
  open(tab);
  expect(await screen.findByText('Ты пока не записан')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Иду' }).closest('.match-action')).not.toBeNull();
  expect(screen.queryByRole('list', { name: 'Этапы матча' })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '8 ноября' })).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Участники' })).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Оплата' })).toBeVisible();
});

test.each(['list', 'teams', 'games', 'bill'])('the card above the tabs keeps one layout on %s', async tab => {
  ev.protocolVersion = 1; ev.status = 'playing'; ev.my = 'main'; ev.main = [signup]; ev.mainCount = 1;
  open(tab);
  const card = await screen.findByRole('region', { name: 'Матч и твоё участие' });
  expect(within(card).getByText('FC Altynka')).toBeVisible();
  expect(within(card).getByText('20:00–22:00')).toBeVisible();
  expect(within(card).getByText('Arena Football · Абая, 150')).toBeVisible();
  expect(within(card).getByText('Ты играешь')).toBeVisible();
  expect(within(card).getByText('Матч идёт')).toBeVisible();
  expect(within(card).queryByText(/из 15 игроков/)).not.toBeInTheDocument();
});

test('the match card names its group even for a single-group player', async () => {
  open();
  const card = await screen.findByRole('region', { name: 'Матч и твоё участие' });
  expect(within(card).getByText('FC Altynka')).toBeVisible();
});

test('«Добавить» → «Друга» opens a bottom sheet over the match instead of a new screen', async () => {
  ev.status = 'collecting';
  const { loc } = open();
  await userEvent.click(await screen.findByRole('button', { name: 'Добавить' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Друга по ссылке' }));
  expect(await screen.findByRole('dialog', { name: 'Привести друга' })).toBeVisible();
  expect(loc.history.at(-1)).toBe('/event/7?tab=list');
});

test('full roster explicitly offers reserve', async () => {
  ev.mainCount = 15;
  open();
  expect(await screen.findByRole('button', { name: 'Встать в резерв' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Иду' })).not.toBeInTheDocument();
});

test('reserve status includes the actual position on every tab', async () => {
  ev.my = 'reserve'; ev.reserve = [{ ...signup, id: 4, userId: 99 }, signup];
  open('teams');
  expect(await screen.findByText('Ты в резерве · №2')).toBeVisible();
  await userEvent.click(screen.getByRole('tab', { name: 'Оплата' }));
  expect(screen.getByText('Ты в резерве · №2')).toBeVisible();
});

test('changing participation opens an explicit exit without leaving on the first tap', async () => {
  ev.my = 'main'; ev.main = [signup]; ev.mainCount = 1;
  open('teams');
  await userEvent.click(await screen.findByRole('button', { name: 'Изменить' }));
  const dialog = screen.getByRole('dialog', { name: 'Твоё участие' });
  expect(within(dialog).getByText(/Место в основе освободится/)).toBeVisible();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Остаюсь' }));
  expect(screen.queryByRole('dialog', { name: 'Твоё участие' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Изменить' }));
  expect(requests).toEqual([]);
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Твоё участие' })).getByRole('button', { name: 'Не иду, выйти из списка' }));
  await waitFor(() => expect(requests).toContain('POST /api/events/7/leave'));
});

test('with a free spot «Иду» shows the place at once and sends one request across tab changes', async () => {
  delayJoin = true;
  open();
  await userEvent.click(await screen.findByRole('button', { name: 'Иду' }));
  const card = screen.getByRole('region', { name: 'Матч и твоё участие' });
  // The answer is shown before the server replies.
  expect(within(card).getByText('Ты в основе')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Иду' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('tab', { name: 'Составы' }));
  await userEvent.click(screen.getByRole('tab', { name: 'Участники' }));
  expect(await screen.findByText('Айдос Нуспеков')).toBeVisible();
  expect(requests).toEqual(['POST /api/events/7/join']);
  await act(async () => finishJoin?.());
  expect(await within(screen.getByRole('region', { name: 'Матч и твоё участие' })).findByText('Ты в основе')).toBeVisible();
  expect(requests).toEqual(['POST /api/events/7/join']);
});

test('a failed instant signup returns the button and says so', async () => {
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/me') return Response.json(me);
    if (path === '/api/notifications') return Response.json({ tasks: [] });
    if (path === '/api/events/7') return Response.json(ev);
    if (init?.method) { requests.push(`${init.method} ${path}`); throw new TypeError('offline'); }
    throw new Error(`Unexpected ${path}`);
  }));
  open();
  await userEvent.click(await screen.findByRole('button', { name: 'Иду' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Не получилось записаться');
  const card = screen.getByRole('region', { name: 'Матч и твоё участие' });
  expect(within(card).getByText('Ты пока не записан')).toBeVisible();
  expect(screen.getAllByRole('button', { name: 'Иду' }).length).toBeGreaterThan(0);
});

test('a full main roster waits for the server before naming the reserve place', async () => {
  delayJoin = true; ev.limit = 1; ev.mainCount = 1; ev.main = [{ ...signup, id: 5, userId: 9, name: 'Другой' }];
  open();
  await userEvent.click(await screen.findByRole('button', { name: 'Встать в резерв' }));
  expect(screen.getAllByRole('button', { name: 'Записываем…' })[0]).toBeDisabled();
  expect(within(screen.getByRole('region', { name: 'Матч и твоё участие' })).getByText('Ты пока не записан')).toBeVisible();
  await act(async () => finishJoin?.());
});

test('«Позвать в матч» opens the Telegram share sheet with a link to this match', async () => {
  const opened = vi.spyOn(window, 'open').mockReturnValue(null);
  open();
  await userEvent.click(await screen.findByRole('button', { name: 'Позвать в матч' }));
  const url = new URL(String(opened.mock.calls[0][0]));
  expect(url.origin + url.pathname).toBe('https://t.me/share/url');
  expect(url.searchParams.get('url')).toBe('https://t.me/fc_altynka_bot/fc_altynka_app?startapp=e7');
  expect(url.searchParams.get('text')).toBe('Матч 8 ноября · воскресенье · 20:00–22:00 · Arena Football · Абая, 150\nЗаписано 0 из 15, есть места.');
  opened.mockRestore();
});

test('a finished match has nothing to invite to', async () => {
  ev.status = 'closed';
  open();
  await screen.findByRole('region', { name: 'Матч и твоё участие' });
  expect(screen.queryByRole('button', { name: 'Позвать в матч' })).not.toBeInTheDocument();
});

test('switching tabs slides the panel toward the chosen tab and keeps the address in sync', async () => {
  const kinds: string[] = [];
  const observer = new MutationObserver(() => { const kind = document.documentElement.dataset.nav; if (kind) kinds.push(kind); });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-nav'] });
  const finished: Promise<void>[] = [];
  Object.assign(document, { startViewTransition: (update: () => void) => { update(); const done = Promise.resolve(); finished.push(done); return { finished: done }; } });
  try {
    const { loc } = open('list');
    await userEvent.click(await screen.findByRole('tab', { name: 'Оплата' }));
    expect(loc.history?.at(-1)).toBe('/event/7?tab=bill');
    await userEvent.click(screen.getByRole('tab', { name: 'Составы' }));
    expect(loc.history?.at(-1)).toBe('/event/7?tab=teams');
    await act(async () => { await Promise.all(finished); });
    expect(kinds).toEqual(['tab-forward', 'tab-back']);
    expect(document.documentElement.dataset.nav).toBeUndefined();
  } finally {
    observer.disconnect();
    delete (document as { startViewTransition?: unknown }).startViewTransition;
  }
});

test('tapping the place copies the venue map link', async () => {
  ev.placeMapUrl = 'https://go.2gis.com/arena';
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  open();
  await userEvent.click(await screen.findByRole('button', { name: 'Arena Football · Абая, 150, скопировать ссылку на 2ГИС' }));
  expect(writeText).toHaveBeenCalledWith('https://go.2gis.com/arena');
  expect(await screen.findByText('Ссылка на 2ГИС скопирована')).toBeInTheDocument();
});

test('a place without a saved link stays plain text', async () => {
  open();
  const card = await screen.findByRole('region', { name: 'Матч и твоё участие' });
  expect(within(card).getByText('Arena Football · Абая, 150')).toBeVisible();
  expect(within(card).queryByRole('button', { name: /скопировать ссылку/ })).not.toBeInTheDocument();
});

test('organizer scheduling has priority over own signup', async () => {
  me.communities[0].role = 'organizer'; ev.viewerRole = 'organizer'; ev.status = 'collecting'; ev.startTime = null; ev.durationHours = null;
  open();
  const schedule = await screen.findByRole('link', { name: 'Назначить матч' });
  expect(schedule.closest('.match-action')).not.toBeNull();
  expect(schedule).toHaveAttribute('href', '/event/7/schedule');
  expect(screen.getByRole('button', { name: 'Иду' }).closest('.match-action')).toBeNull();
});

test('organizer menu owns match cancellation and keeps it separate from participation', async () => {
  me.communities[0].role = 'organizer'; ev.viewerRole = 'organizer'; ev.my = 'main'; ev.main = [signup];
  open();
  await userEvent.click(await screen.findByRole('button', { name: 'Действия матча' }));
  const dialog = screen.getByRole('dialog', { name: 'Действия матча' });
  expect(within(dialog).getByRole('link', { name: 'Изменить время и поле' })).toHaveAttribute('href', '/event/7/schedule');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Отменить матч' }));
  expect(requests).toEqual([]);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Точно отменить матч?' }));
  await waitFor(() => expect(requests).toContain('POST /api/events/7/cancel'));
});

test('player does not see organizer actions', async () => {
  open();
  await screen.findByText('Ты пока не записан');
  expect(screen.queryByRole('button', { name: 'Действия матча' })).not.toBeInTheDocument();
});

test('failed background profile refresh preserves the open bill draft', async () => {
  me.communities[0].role = 'organizer'; ev.viewerRole = 'organizer'; ev.status = 'playing'; ev.main = [signup]; ev.mainCount = 1;
  open('bill');
  await userEvent.click(await screen.findByRole('button', { name: 'Выставить счёт' }));
  await userEvent.type(screen.getByLabelText('Аренда поля, ₸'), '4000');
  vi.mocked(fetch).mockImplementation(async path => {
    if (path === '/api/me') throw new Error('offline');
    if (path === '/api/events/7') return Response.json(ev);
    return Response.json({ tasks: [] });
  });
  await act(async () => { await queryClient.invalidateQueries({ queryKey: resourceKey('/api/me') }); });
  expect(screen.getByRole('dialog', { name: 'Выставить счёт' })).toBeVisible();
  expect(screen.getByLabelText('Аренда поля, ₸')).toHaveValue(4000);
});

// /api/me works without groups: only 401 (no Telegram session) is an authorization failure.
test.each([401])('profile refresh with explicit authorization failure %s blocks cached access', async status => {
  open();
  await screen.findByText('Ты пока не записан');
  vi.mocked(fetch).mockImplementation(async path => path === '/api/me'
    ? Response.json({ error: 'forbidden' }, { status })
    : Response.json({ tasks: [] }));
  await act(async () => { await queryClient.invalidateQueries({ queryKey: resourceKey('/api/me') }); });
  expect(screen.queryByText('Ты пока не записан')).not.toBeInTheDocument();
  expect(screen.getByRole('alert')).toBeVisible();
});

test('organizer in another group gets no organizer controls when viewerRole is player', async () => {
  me.communities = [{ id: 1, title: 'FC Altynka', role: 'player' }, { id: 2, title: 'Другая', role: 'organizer' }];
  ev.viewerRole = 'player'; ev.status = 'collecting'; ev.startTime = null; ev.durationHours = null;
  open();
  await screen.findByRole('button', { name: 'Иду' });
  expect(screen.queryByRole('button', { name: 'Действия матча' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Назначить матч' })).toBeNull();
});

function holdWrites() {
  const pending: { path: string; fail: () => void }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/me') return Response.json(me);
    if (path === '/api/notifications') return Response.json({ tasks: [] });
    if (path === '/api/events/7') return Response.json(ev);
    if (init?.method) {
      requests.push(`${init.method} ${path}`);
      return new Promise<Response>((_, reject) => pending.push({ path, fail: () => reject(new TypeError('offline')) }));
    }
    throw new Error(`Unexpected ${path}`);
  }));
  return pending;
}

test('leaving shows at once, moves the first reservist up and comes back when the server refuses', async () => {
  const pending = holdWrites();
  const other = { ...signup, id: 2, seq: 2, userId: 9, name: 'Ерлан' };
  ev.limit = 2; ev.my = 'main'; ev.main = [signup, other]; ev.mainCount = 2; ev.reserve = [{ ...signup, id: 3, seq: 3, userId: 10, name: 'Резервист' }]; ev.reserveCount = 1;
  open();
  await userEvent.click(await screen.findByRole('button', { name: 'Изменить' }));
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Твоё участие' })).getByRole('button', { name: 'Не иду, выйти из списка' }));
  const card = screen.getByRole('region', { name: 'Матч и твоё участие' });
  await waitFor(() => expect(within(card).getByText('Ты пока не записан')).toBeVisible());
  expect(screen.queryByRole('dialog', { name: 'Твоё участие' })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /Основа/ })).toHaveTextContent('2/2');
  expect(screen.queryByRole('heading', { name: /Резерв/ })).toBeNull();
  await waitFor(() => expect(pending).toHaveLength(1));
  await act(async () => pending[0].fail());
  const sheet = await screen.findByRole('dialog', { name: 'Твоё участие' });
  expect(within(sheet).getByRole('alert')).toHaveTextContent('Не получилось выйти из списка');
  expect(within(sheet).getByRole('button', { name: 'Не иду, выйти из списка' })).toBeEnabled();
  expect(within(card).getByText('Ты в основе')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /Резерв/ })).toHaveTextContent('1');
});

test('an organizer removal takes the row away at once and puts it back when the server refuses', async () => {
  const pending = holdWrites();
  me.communities[0].role = 'organizer'; ev.viewerRole = 'organizer'; ev.status = 'collecting'; ev.startTime = null; ev.durationHours = null;
  ev.limit = 1; ev.main = [{ ...signup, id: 2, seq: 2, userId: 9, name: 'Ерлан' }]; ev.mainCount = 1; ev.reserve = [{ ...signup, id: 3, seq: 3, userId: 10, name: 'Резервист' }]; ev.reserveCount = 1;
  open();
  await userEvent.click(await screen.findByRole('button', { name: 'Действия: Ерлан' }));
  const sheet = within(screen.getByRole('dialog', { name: 'Ерлан' }));
  await userEvent.click(sheet.getByRole('button', { name: 'Убрать из списка' }));
  await userEvent.click(sheet.getByRole('button', { name: 'Точно убрать?' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ерлан' })).not.toBeInTheDocument());
  expect(screen.queryByText('Ерлан')).toBeNull();
  expect(screen.queryByRole('heading', { name: /Резерв/ })).toBeNull();
  await waitFor(() => expect(pending).toHaveLength(1));
  expect(pending[0].path).toBe('/api/signups/2');
  await act(async () => pending[0].fail());
  expect(await screen.findByText('Не получилось убрать игрока Ерлан. Попробуй ещё раз.')).toBeInTheDocument();
  expect(screen.getByText('Ерлан')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /Резерв/ })).toBeInTheDocument();
});

test("the organizer's note sits in the match card beside time and place", async () => {
  open();
  const card = await screen.findByRole('region', { name: 'Матч и твоё участие' });
  expect(card).toHaveTextContent('Берём две футболки');
});

test('a cancelled match opens with a banner that closes the question of signing up and paying', async () => {
  ev = { ...ev, status: 'cancelled' };
  open();
  const banner = (await screen.findByRole('heading', { name: 'Матч отменён' })).closest('section')!;
  expect(banner).toHaveAttribute('role', 'status');
  expect(banner).toHaveTextContent('Матч отменён');
  expect(banner).toHaveTextContent('оплачивать ничего не нужно');
  expect(within(banner).getByRole('link', { name: 'К матчам' })).toHaveAttribute('href', '/matches');
});

