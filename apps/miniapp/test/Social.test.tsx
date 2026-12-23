import { aggregatePlayerStatistics, type FeedPostDto, type MeDto, type PlayerProfileDto, type TeamPageDto } from '@altynka/core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Mock } from 'vitest';
import { NewsFeed } from '../src/components/NewsFeed';
import { SocialSettings } from '../src/components/Social';
import { api } from '../src/lib/api';
import { routeForStartParam } from '../src/lib/startParam';
import { PlayerProfileSheet } from '../src/screens/PlayerProfile';
import { Team } from '../src/screens/Team';
import { player, renderWithApp } from './render';

vi.mock('../src/lib/api', async orig => ({ ...(await orig<typeof import('../src/lib/api')>()), api: { get: vi.fn(), send: vi.fn() } }));
vi.mock('../src/lib/tg');

const social: MeDto = { ...player, social: { profileVisibility: 'groups', moderationHidden: false, teams: [] } };

const profile: PlayerProfileDto = { userId: 77, displayName: 'Арман', telegramUsername: null, pinnedAchievement: null, role: 'player', playingPosition: null, dominantFoot: null,
  rating: { value: 5, initial: 5, selfAssessment: null, matchesCount: 0 }, statistics: aggregatePlayerStatistics([]), gameHistory: [], history: [] };

const post: FeedPostDto = {
  id: 5, kind: 'winner', eventId: 40, eventDate: '2026-12-20', userId: null, player: null, teamColor: null, text: 'Синие выиграли', highlights: [], createdAt: Date.now(),
  community: { id: 8, title: 'Чужая команда' }, reactions: { fire: 0, good: 0, bad: 0 }, myReaction: null,
};

const team: TeamPageDto = {
  community: { id: 8, title: 'Чужая команда' }, member: false, matches: 12, followers: 3, following: false, hiddenPlayers: 2,
  players: [{ userId: 77, name: 'Арман', photoUrl: null, playingPosition: 'forward', dominantFoot: null, rating: { value: 6.4, initial: 5, selfAssessment: null, matchesCount: 4 } }],
  results: [{ eventId: 40, date: '2026-12-20', teamCount: 3, games: 9 }], posts: [post],
};

beforeEach(() => { (api.get as Mock).mockReset(); (api.send as Mock).mockReset(); });

test('links p<id> and k<id> open a player and a team', () => {
  expect(routeForStartParam('p77')).toBe('/players/77');
  expect(routeForStartParam('k8')).toBe('/team/8');
  expect(routeForStartParam('t8')).toBe('/event/8?tab=teams');
});

test('a stranger sees an open team, follows it and can report it', async () => {
  (api.get as Mock).mockImplementation(async (path: string) => path.endsWith('/league') ? { rating: 1000, place: null, city: null, played: 0, won: 0, drawn: 0, lost: 0, recent: [] } : team);
  (api.send as Mock).mockResolvedValue(undefined);
  renderWithApp(<Team id={8} />, { me: social, path: '/team/8' });
  expect(await screen.findByText('Открытая команда')).toBeInTheDocument();
  expect(screen.getByText('Ещё 2 игрока с закрытым профилем')).toBeInTheDocument();
  expect(screen.getByText('Синие выиграли')).toBeInTheDocument();
  // A stranger has no match page to open, so the result is not a link.
  expect(screen.queryByRole('link', { name: /20 декабря/ })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Подписаться' }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('PUT', '/api/follows/community/8'));
  expect(screen.getByRole('button', { name: 'Вы подписаны' })).toBeInTheDocument();
  expect(screen.getByText('4')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Действия с командой' }));
  fireEvent.click(await screen.findByRole('button', { name: /Пожаловаться/ }));
  const sheet = await screen.findByRole('dialog', { name: 'Пожаловаться на команду' });
  fireEvent.click(within(sheet).getByRole('radio', { name: /Спам/ }));
  fireEvent.click(within(sheet).getByRole('button', { name: 'Отправить жалобу' }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('POST', '/api/reports', { target: 'community', id: 8, reason: 'spam' }));
});

test('a closed team says so', async () => {
  const { ApiError } = await vi.importActual<typeof import('../src/lib/api')>('../src/lib/api');
  (api.get as Mock).mockRejectedValue(new ApiError(404, 'not_found'));
  renderWithApp(<Team id={9} />, { me: social, path: '/team/9' });
  expect(await screen.findByText('Команда закрыта или не найдена')).toBeInTheDocument();
});

test('with the social network on, the feed has a following tab with a way to find people', async () => {
  (api.get as Mock).mockImplementation((path: string) => Promise.resolve(path.includes('following') ? { posts: [] } : { posts: [{ ...post, community: { id: 1, title: 'FC Altynka' } }] }));
  renderWithApp(<NewsFeed />, { me: social });
  expect(await screen.findByText('Синие выиграли')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Подписки' }));
  expect(await screen.findByText('Пока ни на кого не подписан')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Найти команды и игроков' })).toHaveAttribute('href', '/discover');
  expect(api.get).toHaveBeenCalledWith('/api/feed?tab=following', expect.anything());
});

test('without the social network the feed has no tabs and posts have no report menu', async () => {
  (api.get as Mock).mockResolvedValue({ posts: [{ ...post, community: { id: 1, title: 'FC Altynka' } }] });
  renderWithApp(<NewsFeed />, { me: player });
  expect(await screen.findByText('Синие выиграли')).toBeInTheDocument();
  expect(screen.queryByRole('tab')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Действия с постом' })).toBeNull();
});

test('an open profile shows followers, a follow button and the report menu', async () => {
  (api.get as Mock).mockResolvedValue({ ...profile, social: { followers: 1, following: false, canFollow: true, stranger: true, openTeams: [] } });
  (api.send as Mock).mockResolvedValue(undefined);
  renderWithApp(<PlayerProfileSheet userId={77} onClose={vi.fn()} />, { me: social });
  expect(await screen.findByText('1 подписчик')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Подписаться' }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('PUT', '/api/follows/user/77'));
  expect(await screen.findByText('2 подписчика')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Пожаловаться или заблокировать' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Заблокировать' }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('PUT', '/api/blocks/77'));
});

test('a profile without the social network has no follow row or menu', async () => {
  (api.get as Mock).mockResolvedValue(profile);
  renderWithApp(<PlayerProfileSheet userId={77} onClose={vi.fn()} />, { me: player });
  expect(await within(screen.getByRole('dialog')).findByText('Арман')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Пожаловаться или заблокировать' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Подписаться' })).toBeNull();
});

test('the profile visibility setting saves and a team admin gets the open-team switch', async () => {
  const admin: MeDto = { ...social, social: { ...social.social!, teams: [{ id: 1, title: 'FC Altynka', public: false, moderationHidden: false }] } };
  (api.send as Mock).mockResolvedValue({ ...admin, social: { ...admin.social!, profileVisibility: 'public' } });
  renderWithApp(<SocialSettings />, { me: admin });
  expect(screen.queryByText('Соцсеть')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('switch', { name: 'Открытая команда FC Altynka' }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('PATCH', '/api/communities/1/visibility', { public: true }));
  fireEvent.click(screen.getByRole('button', { name: /Кто видит мой профиль/ }));
  fireEvent.click(await screen.findByRole('radio', { name: /Все/ }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('PATCH', '/api/me', { profileVisibility: 'public' }));
});

test('the social section is absent while the feature is off', () => {
  renderWithApp(<SocialSettings />, { me: player });
  expect(screen.queryByText('Соцсеть')).toBeNull();
});

test('the search screen shows my follows and suggestions before typing, then all results by kind', async () => {
  const { Discover } = await import('../src/screens/Discover');
  const arman = { userId: 77, name: 'Арман', photoUrl: null, playingPosition: null, dominantFoot: null, rating: null };
  (api.get as Mock).mockImplementation((path: string) => Promise.resolve(
    path === '/api/follows' ? { players: [{ ...arman, following: true }], teams: [] }
      : path === '/api/discover/suggestions' ? { players: [], teams: [{ id: 8, title: 'Чужая команда', players: 12, following: false }] }
      : path === '/api/players' ? { groups: [{ community: { id: 1, title: 'FC Altynka' }, role: 'player', players: [{ userId: 5, displayName: 'Арсен', photoUrl: null, playingPosition: null, dominantFoot: null, rating: { value: 5, initial: 5, selfAssessment: null, matchesCount: 0 } }] }] }
      : { players: [{ ...arman, userId: 78, name: 'Арлан', following: false }], teams: [] }));
  (api.send as Mock).mockResolvedValue(undefined);
  renderWithApp(<Discover />, { me: social, path: '/discover' });
  expect(await screen.findByRole('heading', { name: 'Мои подписки' })).toBeInTheDocument();
  expect(screen.getByText('Арман')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Открытые команды' })).toBeInTheDocument();
  // The closed own profile is pointed out with a way to open it.
  expect(screen.getByText('Тебя пока не найдут')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Подписаться' }));
  await waitFor(() => expect(api.send).toHaveBeenCalledWith('PUT', '/api/follows/community/8'));

  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Ар' } });
  expect(await screen.findByRole('heading', { name: 'Из моих групп' })).toBeInTheDocument();
  expect(screen.getByText('Арсен')).toBeInTheDocument();
  expect(await screen.findByText('Арлан')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Команды' }));
  expect(await screen.findByText('Никого не нашли')).toBeInTheDocument();
});
