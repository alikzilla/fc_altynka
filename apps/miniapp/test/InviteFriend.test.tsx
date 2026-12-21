import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Mock } from 'vitest';
import type { EventDetailDto } from '@altynka/core';
import { api, ApiError } from '../src/lib/api';
import { shareLink, shareMessage } from '../src/lib/tg';
import { InviteSheet } from '../src/screens/InviteFriend';
import { EventList } from '../src/screens/EventList';
import { player, renderWithApp } from './render';

vi.mock('../src/lib/api', async orig => ({ ...(await orig<typeof import('../src/lib/api')>()), api: { get: vi.fn(), send: vi.fn() } }));
vi.mock('../src/lib/tg');

const created = { kind: 'main', position: 4, signupId: 9, expiresAt: Date.now() + 600_000, link: 'https://t.me/bot/app?startapp=iTOKEN', text: 'Пошли играть', preparedMessageId: 'prep-1' };
const renderSheet = (props: Partial<Parameters<typeof InviteSheet>[0]> = {}) =>
  renderWithApp(<InviteSheet eventId={5} onClose={() => {}} onInvited={() => {}} {...props} />, { me: player, path: '/event/5' });

beforeEach(() => { (shareMessage as Mock).mockResolvedValue(true); });

test('«Пригласить» creates the invite and opens Telegram\'s chat picker', async () => {
  (api.send as Mock).mockResolvedValue(created);
  const onInvited = vi.fn();
  const onClose = vi.fn();
  renderSheet({ onInvited, onClose });
  const sheet = screen.getByRole('dialog', { name: 'Привести друга' });
  expect(within(sheet).getByText(/Держим место 10 минут/)).toBeVisible();
  await userEvent.type(screen.getByLabelText('Имя друга'), ' Данияр ');
  await userEvent.click(screen.getByRole('button', { name: 'Пригласить' }));
  expect(api.send).toHaveBeenCalledWith('POST', '/api/events/5/invites', { name: 'Данияр' });
  expect(shareMessage).toHaveBeenCalledWith('prep-1');
  expect(shareLink).not.toHaveBeenCalled();
  expect(onInvited).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalled();
});

test('without a prepared message the ordinary share link opens', async () => {
  (api.send as Mock).mockResolvedValue({ ...created, preparedMessageId: null });
  renderSheet();
  await userEvent.type(screen.getByLabelText('Имя друга'), 'Данияр');
  await userEvent.click(screen.getByRole('button', { name: 'Пригласить' }));
  expect(shareLink).toHaveBeenCalledWith(created.link, 'Пошли играть');
});

test('an old Telegram without shareMessage falls back to the share link', async () => {
  (api.send as Mock).mockResolvedValue(created);
  (shareMessage as Mock).mockResolvedValue(null);
  renderSheet();
  await userEvent.type(screen.getByLabelText('Имя друга'), 'Данияр');
  await userEvent.click(screen.getByRole('button', { name: 'Пригласить' }));
  expect(shareLink).toHaveBeenCalledWith(created.link, 'Пошли играть');
});

test('the fourth friend is refused with the reason', async () => {
  (api.send as Mock).mockRejectedValue(new ApiError(409, 'guest_limit'));
  renderSheet();
  await userEvent.type(screen.getByLabelText('Имя друга'), 'Данияр');
  await userEvent.click(screen.getByRole('button', { name: 'Пригласить' }));
  expect(await screen.findByText('Можно позвать не больше 3 друзей на матч')).toBeInTheDocument();
});

const ev = {
  id: 5, status: 'collecting', limit: 10, my: 'main', teams: null, viewerRole: 'player', reserve: [],
  main: [
    { id: 1, seq: 1, name: 'Игрок', userId: 2, guestOfName: null, invitedByUserId: null },
    { id: 9, seq: 2, name: 'Данияр', userId: null, guestOfName: 'Игрок', invitedByUserId: 2, invite: { expiresAt: Date.now() + 9 * 60_000 - 1000 } },
    { id: 10, seq: 3, name: 'Мади', userId: 12, guestOfName: null, invitedByUserId: null, invitedByName: 'Игрок' },
  ],
} as unknown as EventDetailDto;

test('a pending invite waits for the answer; the inviter can resend or remove it', async () => {
  (api.send as Mock).mockResolvedValue({ link: created.link, text: 'Пошли играть', preparedMessageId: 'prep-2' });
  renderWithApp(<EventList ev={ev} reload={() => {}} />, { me: player, path: '/event/5' });
  expect(screen.getByText('друг: Игрок · ждём ответа, 9 мин')).toBeVisible();
  expect(screen.getByText('гость: Игрок')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Действия: Данияр' }));
  const sheet = screen.getByRole('dialog', { name: 'Данияр' });
  expect(within(sheet).getByText('Ждём, пока друг откроет ссылку. Осталось 9 мин.')).toBeVisible();
  expect(within(sheet).getByRole('button', { name: 'Убрать' })).toBeVisible();
  await userEvent.click(within(sheet).getByRole('button', { name: 'Отправить ссылку ещё раз' }));
  expect(api.send).toHaveBeenCalledWith('POST', '/api/signups/9/invite-message');
  expect(shareMessage).toHaveBeenCalledWith('prep-2');
});

test('«Добавить» offers «Друга по ссылке»', async () => {
  renderWithApp(<EventList ev={ev} reload={() => {}} />, { me: player, path: '/event/5' });
  await userEvent.click(screen.getByRole('button', { name: 'Добавить' }));
  await userEvent.click(screen.getByRole('button', { name: 'Друга по ссылке' }));
  expect(screen.getByRole('dialog', { name: 'Привести друга' })).toBeVisible();
});
