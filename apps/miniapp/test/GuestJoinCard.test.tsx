import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Mock } from 'vitest';
import type { EventDetailDto, GuestViewDto, NotificationTaskDto } from '@altynka/core';
import { api } from '../src/lib/api';
import { openTelegramLink } from '../src/lib/tg';
import { GuestJoinCard } from '../src/components/GuestJoinCard';
import { TaskCard } from '../src/components/TaskCard';
import { EventList } from '../src/screens/EventList';
import { Home } from '../src/screens/Home';
import { NotificationsProvider } from '../src/state/notifications';
import { noGroups, organizer, renderWithApp } from './render';

vi.mock('../src/lib/api', async orig => ({ ...(await orig<typeof import('../src/lib/api')>()), api: { get: vi.fn(), send: vi.fn() } }));
vi.mock('../src/lib/tg');

const guestMe = { ...noGroups, userId: 50, displayName: 'Ержан' };
const past = { date: '2026-11-01', startTime: '10:00', status: 'scheduled' };
const ev = (guest: GuestViewDto, timing: object = past) => ({ id: 7, community: { id: 1, title: 'FC Altynka' }, ...timing, guest }) as unknown as EventDetailDto;
const card = (guest: GuestViewDto, timing?: object) => renderWithApp(<GuestJoinCard ev={ev(guest, timing)} reload={() => {}} />, { me: guestMe, path: '/event/7' });

test('before kickoff the guest sees no join card', () => {
  card({ joinRequest: 'none', canInvite: true }, { date: '2099-01-01', startTime: '10:00', status: 'scheduled' });
  expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Хочу в группу' })).not.toBeInTheDocument();
});

test('after kickoff «Хочу в группу» opens the group link', async () => {
  (api.send as Mock).mockResolvedValue({ link: 'https://t.me/+join-1' });
  card({ joinRequest: 'none', canInvite: true });
  expect(screen.getByRole('heading', { name: 'Понравилось?' })).toBeVisible();
  expect(screen.getByText('Попросись в FC Altynka. Решит организатор.')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Хочу в группу' }));
  expect(api.send).toHaveBeenCalledWith('POST', '/api/events/7/join-request');
  expect(openTelegramLink).toHaveBeenCalledWith('https://t.me/+join-1');
});

test.each([
  [{ joinRequest: 'pending', canInvite: true }, 'Заявка отправлена'],
  [{ joinRequest: 'approved', canInvite: true }, 'Тебя приняли'],
  [{ joinRequest: 'declined', canInvite: true }, 'Заявку отклонили'],
  [{ joinRequest: 'none', canInvite: false }, 'Группа пока не принимает заявки'],
] as const)('state %j shows «%s»', (guest, heading) => {
  card(guest);
  expect(screen.getByRole('heading', { name: heading })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Хочу в группу' })).not.toBeInTheDocument();
});

test('a guest sees names without profile links and no «Добавить»', () => {
  const roster = { ...ev({ joinRequest: 'none', canInvite: true }), status: 'collecting', limit: 10, my: 'main', teams: null, viewerRole: 'player', reserve: [],
    main: [{ id: 1, seq: 1, name: 'Алихан', userId: 2, guestOfName: null, invitedByUserId: null }, { id: 2, seq: 2, name: 'Ержан', userId: 50, guestOfName: null, invitedByUserId: null, invitedByName: 'Алихан' }] } as unknown as EventDetailDto;
  renderWithApp(<EventList ev={roster} reload={() => {}} />, { me: guestMe, path: '/event/7' });
  expect(screen.getByText('Алихан')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Алихан' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Добавить' })).not.toBeInTheDocument();
});

test('a person without groups sees their guest matches on Home', async () => {
  (api.get as Mock).mockImplementation(async (path: string) => path === '/api/events' ? { active: [], past: [] } : path === '/api/notifications' ? { tasks: [] } : { posts: [] });
  renderWithApp(<NotificationsProvider><Home /></NotificationsProvider>, { me: { ...guestMe, guestMatches: [{ eventId: 7, date: '2026-12-16', startTime: '21:00', status: 'scheduled', community: { id: 1, title: 'FC Altynka' } }] } });
  const link = await screen.findByRole('link', { name: /FC Altynka/ });
  expect(link).toHaveAttribute('href', '/event/7');
  expect(screen.getByRole('heading', { name: 'Ты гость' })).toBeVisible();
});

const request: NotificationTaskDto = { kind: 'join_request', id: 'join:3', requestId: 3, userId: 50, name: 'Данияр Сеитов', photoUrl: null, community: { id: 1, title: 'FC Altynka' } };

test('an organizer approves a join request from Tasks', async () => {
  (api.send as Mock).mockResolvedValue({ ok: true });
  renderWithApp(<TaskCard task={request} />, { me: organizer });
  expect(screen.getByRole('heading', { name: 'Заявка в группу' })).toBeVisible();
  expect(screen.getByText('Данияр Сеитов')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Отклонить' })).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Принять' }));
  expect(api.send).toHaveBeenCalledWith('POST', '/api/join-requests/3/approve');
  expect(await screen.findByText('Данияр Сеитов теперь в группе')).toBeInTheDocument();
});

test('the compact join request leads to Tasks', () => {
  renderWithApp(<TaskCard task={request} compact />, { me: organizer });
  expect(screen.getByRole('link', { name: /Заявка в группу/ })).toHaveAttribute('href', '/notifications');
});
