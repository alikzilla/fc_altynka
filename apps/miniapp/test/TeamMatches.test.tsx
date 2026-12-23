import type { LeagueDto, MeDto, TeamLeagueDto, TeamMatchDto, TeamMatchesDto } from '@altynka/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Mock } from 'vitest';
import { TeamLeagueCard } from '../src/components/TeamMatches';
import { api } from '../src/lib/api';
import { routeForStartParam } from '../src/lib/startParam';
import { Find } from '../src/screens/Find';
import { TeamMatches } from '../src/screens/TeamMatches';
import { organizer, renderWithApp } from './render';

vi.mock('../src/lib/api', async orig => ({ ...(await orig<typeof import('../src/lib/api')>()), api: { get: vi.fn(), send: vi.fn() } }));
vi.mock('../src/lib/tg');

const social: NonNullable<MeDto['social']> = { profileVisibility: 'groups', moderationHidden: false, teams: [] };
const me: MeDto = { ...organizer, social, find: { city: 'Алматы', teams: [{ id: 1, title: 'FC Altynka', city: 'Алматы' }] } };
const ref = (id: number, title: string) => ({ id, title, city: 'Алматы' as const });
const match = (id: number, patch: Partial<TeamMatchDto> = {}): TeamMatchDto => ({ id, home: ref(8, 'Жетысу'), away: ref(1, 'FC Altynka'), status: 'pending', date: '2026-12-27', startTime: '20:00',
  place: 'Школа Аксай', message: 'Сыграем?', homeReport: null, awayReport: null, score: null, side: 'away', myEventId: null, canReport: false, createdAt: 0, ...patch });
const empty: TeamMatchesDto = { incoming: [], outgoing: [], upcoming: [], played: [] };

beforeEach(() => { (api.get as Mock).mockReset(); (api.send as Mock).mockReset(); });

test('tm opens team matches', () => expect(routeForStartParam('tm')).toBe('/team-matches'));

test('accept an incoming challenge', async () => {
  (api.get as Mock).mockResolvedValue({ ...empty, incoming: [match(5)] });
  (api.send as Mock).mockResolvedValue({ ...empty, upcoming: [match(5, { status: 'accepted', myEventId: 40 })] });
  renderWithApp(<TeamMatches />, { me, path: '/team-matches' });
  expect(await screen.findByText('Вас вызывают')).toBeInTheDocument();
  expect(screen.getByText('«Сыграем?»')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Принять' }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('POST', '/api/team-matches/5/decision', { accept: true }));
  expect(await screen.findByRole('link', { name: 'Запись на матч' })).toHaveAttribute('href', '/event/40');
});

test('confirm the score the rival reported', async () => {
  const reported = match(6, { status: 'reported', homeReport: [5, 3], canReport: true });
  (api.get as Mock).mockResolvedValue({ ...empty, played: [reported] });
  (api.send as Mock).mockResolvedValue({ ...empty, played: [{ ...reported, status: 'confirmed', score: [5, 3], canReport: false }] });
  renderWithApp(<TeamMatches />, { me, path: '/team-matches' });
  expect(await screen.findByText('Соперник ввёл 5:3: подтверди или исправь')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Счёт' }));
  const sheet = await screen.findByRole('dialog', { name: 'Счёт матча' });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Подтвердить' }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('POST', '/api/team-matches/6/score', { home: 5, away: 3 }));
});

test('challenge a team from its page', async () => {
  const league: TeamLeagueDto = { rating: 1016, place: 1, city: 'Алматы', played: 1, won: 1, drawn: 0, lost: 0, recent: [match(7, { status: 'confirmed', score: [5, 3], side: null })] };
  (api.get as Mock).mockResolvedValue(league);
  (api.send as Mock).mockResolvedValue({ id: 9 });
  renderWithApp(<TeamLeagueCard id={8} title="Жетысу" canChallenge />, { me, path: '/team/8' });
  expect(await screen.findByText('1016')).toBeInTheDocument();
  expect(screen.getByText('1-е место · Алматы')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Вызвать на матч' }));
  const sheet = await screen.findByRole('dialog', { name: 'Вызвать на матч' });
  fireEvent.change(within(sheet).getByLabelText('Поле'), { target: { value: 'Школа Аксай' } });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Отправить вызов' }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('POST', '/api/team-matches', expect.objectContaining({ fromCommunityId: 1, toCommunityId: 8, startTime: '20:00', place: 'Школа Аксай', message: '' })));
});

test('the teams tab is the city table', async () => {
  const league: LeagueDto = { city: 'Алматы', rows: [{ team: { ...ref(8, 'Жетысу'), players: 14 }, place: 1, rating: 1016, played: 1, won: 1, drawn: 0, lost: 0, goalsFor: 5, goalsAgainst: 3, points: 3 }] };
  (api.get as Mock).mockResolvedValue(league);
  renderWithApp(<Find />, { me, path: '/find?tab=teams' });
  const table = await screen.findByRole('table', { name: 'Таблица команд, Алматы' });
  expect(within(table).getByRole('link', { name: 'Жетысу' })).toHaveAttribute('href', '/team/8');
  expect(within(table).getByText('1-0-0')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Мои матчи команд' })).toHaveAttribute('href', '/team-matches');
});
