import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Mock } from 'vitest';
import type { EventDetailDto, EventMemberDto } from '@altynka/core';
import { api, ApiError } from '../src/lib/api';
import { AddChoiceSheet, AddMembersSheet } from '../src/screens/AddMembers';
import { EventList } from '../src/screens/EventList';
import { player, renderWithApp } from './render';

vi.mock('../src/lib/api', async orig => ({ ...(await orig<typeof import('../src/lib/api')>()), api: { get: vi.fn(), send: vi.fn() } }));
vi.mock('../src/lib/tg');

const members: EventMemberDto[] = [
  { userId: 10, displayName: 'Айдос', photoUrl: null },
  { userId: 11, displayName: 'Бауыржан', photoUrl: null },
  { userId: 12, displayName: 'Дастан', photoUrl: null },
];

const renderPicker = (props: Partial<Parameters<typeof AddMembersSheet>[0]> = {}) =>
  renderWithApp(<AddMembersSheet eventId={5} onClose={() => {}} onAdded={() => {}} {...props} />, { me: player, path: '/event/5' });

beforeEach(() => { (api.get as Mock).mockResolvedValue(members); });

test('choosing «Участника группы» opens the picker', async () => {
  const onMembers = vi.fn();
  const onFriend = vi.fn();
  const onGuest = vi.fn();
  renderWithApp(<AddChoiceSheet onMembers={onMembers} onFriend={onFriend} onGuest={onGuest} onClose={() => {}} />, { me: player });
  const sheet = screen.getByRole('dialog', { name: 'Кого добавить' });
  expect(within(sheet).getAllByRole('button').map(b => b.textContent)).toEqual(expect.arrayContaining(['Участника группы', 'Друга по ссылке', 'Гостя по имени']));
  await userEvent.click(within(sheet).getByRole('button', { name: 'Участника группы' }));
  expect(onMembers).toHaveBeenCalledTimes(1);
  await userEvent.click(within(sheet).getByRole('button', { name: 'Друга по ссылке' }));
  expect(onFriend).toHaveBeenCalledTimes(1);
  await userEvent.click(within(sheet).getByRole('button', { name: 'Гостя по имени' }));
  expect(onGuest).toHaveBeenCalledTimes(1);
});

test('the add button appears after the first pick and counts people', async () => {
  renderPicker();
  const aidos = await screen.findByRole('button', { name: 'Айдос' });
  expect(screen.queryByRole('button', { name: /^Добавить/ })).not.toBeInTheDocument();
  expect(aidos).toHaveAttribute('aria-pressed', 'false');
  await userEvent.click(aidos);
  expect(aidos).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Добавить 1 участника' })).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Дастан' }));
  expect(screen.getByRole('button', { name: 'Добавить 2 участников' })).toBeVisible();
  await userEvent.click(aidos);
  await userEvent.click(screen.getByRole('button', { name: 'Дастан' }));
  expect(screen.queryByRole('button', { name: /^Добавить/ })).not.toBeInTheDocument();
});

test('search filters by name, case-insensitive', async () => {
  renderPicker();
  await screen.findByRole('button', { name: 'Айдос' });
  await userEvent.type(screen.getByLabelText('Поиск'), 'дАс');
  expect(screen.getByRole('button', { name: 'Дастан' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Айдос' })).not.toBeInTheDocument();
});

test('adding sends the picked ids in pick order, toasts and closes', async () => {
  (api.send as Mock).mockResolvedValue({ added: [{ userId: 12, kind: 'main', position: 8 }, { userId: 10, kind: 'main', position: 9 }], skipped: [] });
  const onAdded = vi.fn();
  const onClose = vi.fn();
  renderPicker({ onAdded, onClose });
  await userEvent.click(await screen.findByRole('button', { name: 'Дастан' }));
  await userEvent.click(screen.getByRole('button', { name: 'Айдос' }));
  await userEvent.click(screen.getByRole('button', { name: 'Добавить 2 участников' }));
  expect(api.send).toHaveBeenCalledWith('POST', '/api/events/5/members', { userIds: [12, 10] });
  expect(await screen.findByText('Записали 2 участников')).toBeInTheDocument();
  expect(onAdded).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalled();
});

test.each([
  [{ added: [{ userId: 10, kind: 'main', position: 8 }], skipped: [] }, 'Айдос в основе, №8'],
  [{ added: [{ userId: 10, kind: 'reserve', position: 1 }], skipped: [] }, 'Мест нет, Айдос в резерве №1'],
  [{ added: [], skipped: [{ userId: 10, reason: 'already_signed_up' }] }, 'Айдос уже записан'],
])('one person: %j → %s', async (response, text) => {
  (api.send as Mock).mockResolvedValue(response);
  renderPicker();
  await userEvent.click(await screen.findByRole('button', { name: 'Айдос' }));
  await userEvent.click(screen.getByRole('button', { name: 'Добавить 1 участника' }));
  expect(await screen.findByText(text)).toBeInTheDocument();
});

test('a closed match is reported', async () => {
  (api.send as Mock).mockRejectedValue(new ApiError(409, 'closed'));
  renderPicker();
  await userEvent.click(await screen.findByRole('button', { name: 'Айдос' }));
  await userEvent.click(screen.getByRole('button', { name: 'Добавить 1 участника' }));
  expect(await screen.findByText('Запись уже закрыта')).toBeInTheDocument();
});

test('the list says when nobody is left to add', async () => {
  (api.get as Mock).mockResolvedValue([]);
  renderPicker();
  expect(await screen.findByText('Все участники группы уже записаны')).toBeInTheDocument();
});

const ev = {
  id: 5, status: 'collecting', limit: 10, my: 'main', teams: null, viewerRole: 'player', reserve: [],
  main: [
    { id: 1, seq: 1, name: 'Игрок', userId: 2, guestOfName: null, invitedByUserId: null, addedByName: null, addedByUserId: null },
    { id: 2, seq: 2, name: 'Айдос', userId: 10, guestOfName: null, invitedByUserId: null, addedByName: 'Игрок', addedByUserId: 2 },
    { id: 3, seq: 3, name: 'Дастан', userId: 12, guestOfName: null, invitedByUserId: null, addedByName: 'Тимур', addedByUserId: 30 },
  ],
} as unknown as EventDetailDto;

test('the roster names who added a player; the adder can remove them', async () => {
  renderWithApp(<EventList ev={ev} reload={() => {}} />, { me: player, path: '/event/5' });
  expect(screen.getByText('записал: Игрок')).toBeVisible();
  expect(screen.getByText('записал: Тимур')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Действия: Дастан' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Действия: Айдос' }));
  expect(within(screen.getByRole('dialog', { name: 'Айдос' })).getByRole('button', { name: 'Убрать из списка' })).toBeVisible();
});

test('«Добавить» over the roster opens the choice', async () => {
  renderWithApp(<EventList ev={ev} reload={() => {}} />, { me: player, path: '/event/5' });
  await userEvent.click(screen.getByRole('button', { name: 'Добавить' }));
  expect(screen.getByRole('dialog', { name: 'Кого добавить' })).toBeVisible();
});
