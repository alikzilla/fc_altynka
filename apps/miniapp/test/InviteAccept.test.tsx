import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Mock } from 'vitest';
import type { InvitePreviewDto, MeDto } from '@altynka/core';
import { api, ApiError } from '../src/lib/api';
import { requestWriteAccess } from '../src/lib/tg';
import { InviteAccept } from '../src/screens/InviteAccept';
import { noGroups, renderWithApp } from './render';

vi.mock('../src/lib/api', async orig => ({ ...(await orig<typeof import('../src/lib/api')>()), api: { get: vi.fn(), send: vi.fn() } }));
vi.mock('../src/lib/tg');

const preview: InvitePreviewDto = { eventId: 7, date: '2026-12-16', startTime: '21:00', place: 'Арена Алатау', communityId: 1, communityTitle: 'FC Altynka', inviterName: 'Алихан', expiresAt: Date.now() + 8 * 60_000 - 1000, state: 'open' };
const me: MeDto = { ...noGroups, notifications: { enabled: false, available: false } };
const open = () => renderWithApp(<InviteAccept token="TOKEN" />, { me, path: '/invite/TOKEN' });

test('the invite screen shows the match and «Иду» claims it with reminders on', async () => {
  (api.get as Mock).mockResolvedValue(preview);
  (api.send as Mock).mockResolvedValue({ eventId: 7 });
  (requestWriteAccess as Mock).mockResolvedValue(true);
  const { history } = open();
  expect(await screen.findByText('Алихан зовёт тебя на матч')).toBeVisible();
  expect(screen.getByText('FC Altynka')).toBeVisible();
  expect(screen.getByText('Место держим ещё 8 мин')).toBeVisible();
  expect(screen.getByRole('switch', { name: 'Напоминания о матче' })).toBeChecked();
  await userEvent.click(screen.getByRole('button', { name: 'Иду' }));
  expect(requestWriteAccess).toHaveBeenCalled();
  expect(api.send).toHaveBeenCalledWith('POST', '/api/invites/TOKEN/claim', { notify: true });
  expect(history.at(-1)).toBe('/event/7');
});

test('turning reminders off skips the permission request', async () => {
  (api.get as Mock).mockResolvedValue(preview);
  (api.send as Mock).mockResolvedValue({ eventId: 7 });
  open();
  await userEvent.click(await screen.findByRole('switch', { name: 'Напоминания о матче' }));
  await userEvent.click(screen.getByRole('button', { name: 'Иду' }));
  expect(requestWriteAccess).not.toHaveBeenCalled();
  expect(api.send).toHaveBeenCalledWith('POST', '/api/invites/TOKEN/claim', { notify: false });
});

test('an expired link says «Приглашение истекло»', async () => {
  (api.get as Mock).mockResolvedValue({ ...preview, state: 'expired' });
  open();
  expect(await screen.findByRole('heading', { name: 'Приглашение истекло' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Иду' })).not.toBeInTheDocument();
});

test('a used or unknown link is explained', async () => {
  (api.get as Mock).mockRejectedValue(new ApiError(404, 'not_found'));
  open();
  expect(await screen.findByRole('heading', { name: 'Приглашение уже принято' })).toBeVisible();
});

test('someone already signed up goes straight to the match', async () => {
  (api.get as Mock).mockResolvedValue(preview);
  (api.send as Mock).mockRejectedValue(new ApiError(409, 'already_signed_up'));
  const { history } = open();
  await userEvent.click(await screen.findByRole('switch', { name: 'Напоминания о матче' }));
  await userEvent.click(screen.getByRole('button', { name: 'Иду' }));
  expect(await screen.findByText('Ты уже записан')).toBeInTheDocument();
  expect(history.at(-1)).toBe('/event/7');
});
