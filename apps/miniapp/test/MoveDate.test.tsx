import { addDays, formatDateRu, formatDayMonthRu, todayAlmaty, type EventDetailDto, type MeDto } from '@altynka/core';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import { App } from '../src/App';

const today = todayAlmaty(new Date());
let ev: EventDetailDto;
let moves: unknown[];
let answer: () => Response;
beforeEach(() => {
  const me: MeDto = { userId: 2, displayName: 'Орг', kaspiPhone: null, communities: [{ id: 1, title: 'FC Altynka', role: 'organizer' }] };
  ev = { id: 7, community: { id: 1, title: 'FC Altynka' }, viewerRole: 'organizer', date: today, status: 'collecting', startTime: null, durationHours: null, place: null, comment: null, limit: 10, mainCount: 0, reserveCount: 0, my: null, main: [], reserve: [], teams: null, bill: null };
  moves = [];
  answer = () => Response.json({ kind: 'ok' });
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/me') return Response.json(me);
    if (path === '/api/notifications') return Response.json({ tasks: [] });
    if (path === '/api/events/7') return Response.json(ev);
    if (path === '/api/availability/summary?communityId=1') return Response.json({ days: [] });
    if (path === '/api/events/7/date' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { date: string };
      moves.push(body);
      const res = answer();
      if (res.ok) ev = { ...ev, date: body.date };
      return res;
    }
    throw new Error(`Unexpected ${init?.method ?? 'GET'} ${path}`);
  }));
});
afterEach(() => vi.unstubAllGlobals());

async function openSheet() {
  const loc = memoryLocation({ path: '/event/7', record: true });
  render(<Router hook={loc.hook} searchHook={loc.searchHook}><App /></Router>);
  await userEvent.click(await screen.findByRole('button', { name: 'Действия матча' }));
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Действия матча' })).getByRole('button', { name: 'Перенести на другой день' }));
  return screen.findByRole('dialog', { name: 'Перенести матч' });
}

test('organizer moves a collecting match to another day from the match menu', async () => {
  const sheet = await openSheet();
  expect(within(sheet).getByText(`Сейчас: ${formatDateRu(today)}`)).toBeVisible();
  const days = within(within(sheet).getByRole('group', { name: 'Дата' })).getAllByRole('button');
  expect(days[0]).toBeDisabled();
  expect(within(sheet).getByRole('button', { name: 'Выбери день' })).toBeDisabled();
  await userEvent.click(days[1]);
  const tomorrow = addDays(today, 1);
  await userEvent.click(within(sheet).getByRole('button', { name: `Перенести на ${formatDayMonthRu(tomorrow)}` }));
  await waitFor(() => expect(moves).toEqual([{ date: tomorrow }]));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Перенести матч' })).not.toBeInTheDocument());
});

test('a day whose start time has already passed keeps the sheet open with the reason', async () => {
  answer = () => Response.json({ error: 'past_start' }, { status: 409 });
  const sheet = await openSheet();
  await userEvent.click(within(within(sheet).getByRole('group', { name: 'Дата' })).getAllByRole('button')[2]);
  await userEvent.click(within(sheet).getByRole('button', { name: /^Перенести на / }));
  expect(await within(sheet).findByRole('alert')).toHaveTextContent('время начала уже прошло');
});
