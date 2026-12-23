import type { EventDetailDto, MatchOpenDto, MeDto, OpenGamesDto, WantedAdsDto } from '@altynka/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Mock } from 'vitest';
import { OpenSpotsCard } from '../src/components/OpenSpots';
import { api } from '../src/lib/api';
import { routeForStartParam } from '../src/lib/startParam';
import { Find } from '../src/screens/Find';
import { organizer, player, renderWithApp } from './render';

vi.mock('../src/lib/api', async orig => ({ ...(await orig<typeof import('../src/lib/api')>()), api: { get: vi.fn(), send: vi.fn() } }));
vi.mock('../src/lib/tg');

const social: NonNullable<MeDto['social']> = { profileVisibility: 'groups', moderationHidden: false, teams: [] };
const me: MeDto = { ...player, social, find: { city: 'Алматы', teams: [] } };
const games: OpenGamesDto = { city: 'Алматы', games: [{
  eventId: 40, community: { id: 8, title: 'Чужая команда', city: 'Алматы' }, date: '2026-12-26', startTime: '20:00', durationHours: 2, place: 'Арена на Тимирязева',
  signedUp: 12, limit: 14, spots: 2, myRequest: null, member: false,
}] };
const ads: WantedAdsDto = { city: 'Алматы', ads: [{
  id: 3, kind: 'team', author: { userId: 77, name: 'Арман', photoUrl: null }, team: { id: 8, title: 'Чужая команда' }, city: 'Алматы', position: 'goalkeeper',
  text: 'Нужен вратарь на субботу', createdAt: Date.now() - 3_600_000, expiresAt: Date.now() + 86_400_000, responses: 0, mine: false, responded: false,
}] };

beforeEach(() => { (api.get as Mock).mockReset(); (api.send as Mock).mockReset(); });

test('find links open the search screen', () => {
  expect(routeForStartParam('find')).toBe('/find');
  expect(routeForStartParam('find_ads')).toBe('/find?tab=ads');
});

test('an open match in my city: ask to play after the privacy note', async () => {
  (api.get as Mock).mockResolvedValue(games);
  (api.send as Mock).mockResolvedValue({ status: 'pending' });
  renderWithApp(<Find />, { me, path: '/find' });
  expect(await screen.findByText('Арена на Тимирязева')).toBeInTheDocument();
  expect(api.get).toHaveBeenCalledWith('/api/find/games?city=%D0%90%D0%BB%D0%BC%D0%B0%D1%82%D1%8B', expect.anything());
  fireEvent.click(screen.getByRole('button', { name: 'Хочу сыграть' }));
  const sheet = await screen.findByRole('dialog', { name: 'Попроситься на матч' });
  expect(within(sheet).getByText(/увидит твой профиль/)).toBeInTheDocument();
  fireEvent.click(within(sheet).getByRole('button', { name: 'Отправить заявку' }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('POST', '/api/find/games/40/request'));
});

test('ads: respond with consent about the @username', async () => {
  (api.get as Mock).mockResolvedValue(ads);
  (api.send as Mock).mockResolvedValue({ responded: true });
  renderWithApp(<Find />, { me, path: '/find?tab=ads' });
  expect(await screen.findByText('Нужен вратарь на субботу')).toBeInTheDocument();
  expect(screen.getByText('Ищем игрока · Вратарь')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Откликнуться' }));
  const sheet = await screen.findByRole('dialog', { name: 'Откликнуться' });
  expect(within(sheet).getByText(/@username/)).toBeInTheDocument();
  fireEvent.click(within(sheet).getByRole('button', { name: 'Отправить отклик' }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('POST', '/api/find/ads/3/respond'));
});

test('a new ad: player looking for a team', async () => {
  (api.get as Mock).mockResolvedValue({ city: 'Алматы', ads: [] });
  (api.send as Mock).mockResolvedValue({ id: 9 });
  renderWithApp(<Find />, { me, path: '/find?tab=ads' });
  fireEvent.click(await screen.findByRole('button', { name: 'Разместить объявление' }));
  const sheet = await screen.findByRole('dialog', { name: 'Новое объявление' });
  fireEvent.change(within(sheet).getByLabelText('Позиция'), { target: { value: 'defender' } });
  fireEvent.change(within(sheet).getByLabelText('Текст'), { target: { value: 'Защитник, по будням' } });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Опубликовать' }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('POST', '/api/find/ads', { kind: 'player', city: 'Алматы', position: 'defender', text: 'Защитник, по будням' }));
});

test('the organizer opens spots and accepts a request', async () => {
  const closed: MatchOpenDto = { openSpots: null, taken: 0, requests: [] };
  const open: MatchOpenDto = { openSpots: 2, taken: 0, requests: [{ id: 5, status: 'pending', createdAt: Date.now(), user: { userId: 77, name: 'Арман', photoUrl: null, playingPosition: 'forward', rating: null, username: null } }] };
  (api.get as Mock).mockResolvedValue(closed);
  (api.send as Mock).mockResolvedValueOnce(open).mockResolvedValueOnce({ ...open, taken: 1, requests: [{ ...open.requests[0], status: 'approved' }] });
  renderWithApp(<OpenSpotsCard ev={{ id: 40 } as EventDetailDto} />, { me: { ...organizer, social }, path: '/event/40' });
  fireEvent.click(await screen.findByRole('button', { name: 'Открыть набор' }));
  const sheet = await screen.findByRole('dialog', { name: 'Ищем игроков' });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Открыть набор' }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('PUT', '/api/events/40/open', { spots: 2 }));
  fireEvent.click(await screen.findByRole('button', { name: 'Принять' }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('POST', '/api/events/40/requests/5', { approve: true }));
  expect(await screen.findByText('В составе')).toBeInTheDocument();
});
