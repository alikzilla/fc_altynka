import { type MemberDto, type PlayerSummaryDto } from '@altynka/core';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Mock } from 'vitest';
import { api, ApiError } from '../src/lib/api';
import { Players } from '../src/screens/Players';
import { admin, organizer, player, renderWithApp } from './render';

vi.mock('../src/lib/api', async orig => ({ ...(await orig<typeof import('../src/lib/api')>()), api: { get: vi.fn(), send: vi.fn() } }));
vi.mock('../src/lib/tg');
const members: MemberDto[] = [{ userId: 12, displayName: 'Арман', role: 'player', level: 5, levelSet: false, injured: false }, { userId: 1, displayName: 'Орг', role: 'organizer', level: 7, levelSet: false, injured: false }];
const players: PlayerSummaryDto[] = members.map(m => ({ userId: m.userId, displayName: m.displayName, playingPosition: null, dominantFoot: null, rating: { value: m.level, initial: m.level, selfAssessment: null, matchesCount: 0 } }));
let role: 'admin' | 'organizer' | 'player';
beforeEach(() => {
  role = 'admin';
  (api.get as Mock).mockImplementation((path: string) => Promise.resolve(path === '/api/members?communityId=1' ? members : { groups: [{ community: { id: 1, title: 'FC Altynka' }, role, players }] }));
  (api.send as Mock).mockResolvedValue(members[0]);
});

test('admin edits roles separately from the calculated rating', async () => {
  renderWithApp(<Players />, { me: admin });
  await userEvent.click(await screen.findByRole('button', { name: 'Управление: Арман' }));
  expect(screen.queryByRole('button', { name: '8' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Сделать организатором' }));
  expect(api.send).toHaveBeenCalledWith('PATCH', '/api/members/12?communityId=1', { role: 'organizer' });
});

test.each([organizer, player])('all members see decimal ratings and can search players ($role)', async me => {
  role = me.communities[0].role;
  renderWithApp(<Players />, { me });
  expect(await screen.findByText('Арман')).toBeInTheDocument();
  expect(screen.getByText('5,0')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Арман/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Управление: Арман' })).toBeNull();
  await userEvent.type(screen.getByRole('searchbox'), 'Орг');
  expect(screen.queryByText('Арман')).toBeNull();
  expect(screen.getByText('Орг')).toBeInTheDocument();
});

test('admin marks and clears an injury from the management panel', async () => {
  renderWithApp(<Players />, { me: admin });
  await userEvent.click(await screen.findByRole('button', { name: 'Управление: Арман' }));
  await userEvent.click(screen.getByRole('button', { name: 'Отметить травму' }));
  expect(api.send).toHaveBeenCalledWith('PATCH', '/api/members/12?communityId=1', { injured: true });
});

test('an injured player shows the red cross on the avatar; others do not', async () => {
  role = 'player';
  (api.get as Mock).mockResolvedValue({ groups: [{ community: { id: 1, title: 'FC Altynka' }, role: 'player', players: [{ ...players[0], injured: true }, players[1]] }] });
  renderWithApp(<Players />, { me: player });
  const injured = (await screen.findByText('Арман')).closest('li')!;
  expect(injured.querySelector('[data-testid="injury-badge"]')).not.toBeNull();
  expect(injured).toHaveTextContent('Травма');
  expect(screen.getByText('Орг').closest('li')!.querySelector('[data-testid="injury-badge"]')).toBeNull();
  expect(screen.queryByRole('button', { name: /Отметить травму/ })).toBeNull();
});

test('the reigning MVP wears a crown; others do not', async () => {
  role = 'player';
  (api.get as Mock).mockResolvedValue({ groups: [{ community: { id: 1, title: 'FC Altynka' }, role: 'player', players: [{ ...players[0], reigningMvp: true }, players[1]] }] });
  renderWithApp(<Players />, { me: player });
  const crowned = (await screen.findByText('Арман')).closest('li')!;
  expect(crowned.querySelector('[data-testid="crown-badge"]')).not.toBeNull();
  expect(crowned).toHaveTextContent('Действующий MVP');
  expect(screen.getByText('Орг').closest('li')!.querySelector('[data-testid="crown-badge"]')).toBeNull();
});

test('admin sees «Снять травму» for an injured member', async () => {
  (api.get as Mock).mockImplementation((path: string) => Promise.resolve(path === '/api/members?communityId=1' ? [{ ...members[0], injured: true }, members[1]] : { groups: [{ community: { id: 1, title: 'FC Altynka' }, role, players }] }));
  renderWithApp(<Players />, { me: admin });
  await userEvent.click(await screen.findByRole('button', { name: 'Управление: Арман' }));
  await userEvent.click(screen.getByRole('button', { name: 'Снять травму' }));
  expect(api.send).toHaveBeenCalledWith('PATCH', '/api/members/12?communityId=1', { injured: false });
});

test('admin renaming to a taken name sees why it failed', async () => {
  (api.send as Mock).mockRejectedValue(new ApiError(409, 'name_taken'));
  renderWithApp(<Players />, { me: admin });
  await userEvent.click(await screen.findByRole('button', { name: 'Управление: Арман' }));
  const input = screen.getByLabelText('Имя в списках');
  await userEvent.clear(input); await userEvent.type(input, 'Орг');
  await userEvent.click(screen.getByRole('button', { name: 'Имя' }));
  expect(await screen.findByText('Это имя уже занято')).toBeInTheDocument();
});

test('two groups render a titled section each; role management only in the admin section', async () => {
  const other = [{ ...players[0], userId: 30, displayName: 'Тимур' }];
  (api.get as Mock).mockImplementation((path: string) => Promise.resolve(path === '/api/members?communityId=2' ? [{ userId: 30, displayName: 'Тимур', role: 'player', level: 5, levelSet: false, injured: false }] : { groups: [{ community: { id: 1, title: 'FC Altynka' }, role: 'player', players }, { community: { id: 2, title: 'Футбол по средам' }, role: 'admin', players: other }] }));
  renderWithApp(<Players />, { me: { ...player, communities: [{ id: 1, title: 'FC Altynka', role: 'player' }, { id: 2, title: 'Футбол по средам', role: 'admin' }] } });
  expect(await screen.findByRole('heading', { name: /FC Altynka/ })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /Футбол по средам/ })).toBeInTheDocument();
  expect(await screen.findByRole('button', { name: 'Управление: Тимур' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Управление: Арман' })).toBeNull();
  expect(api.get).not.toHaveBeenCalledWith('/api/members?communityId=1');
  await userEvent.click(screen.getByRole('button', { name: 'Управление: Тимур' }));
  await userEvent.click(screen.getByRole('button', { name: 'Сделать организатором' }));
  expect(api.send).toHaveBeenCalledWith('PATCH', '/api/members/30?communityId=2', { role: 'organizer' });
});

test('a single group has no section heading', async () => {
  renderWithApp(<Players />, { me: player });
  await screen.findByText('Арман');
  expect(screen.queryByRole('heading', { name: /FC Altynka/ })).toBeNull();
  expect(screen.getByRole('heading', { name: 'Игроки' })).toBeInTheDocument();
});

test('the list and the profile sheet show the Telegram photo when there is one', async () => {
  (api.get as Mock).mockImplementation((path: string) => Promise.resolve(path === '/api/players/12'
    ? { ...players[0], photoUrl: 'https://t.me/i/userpic/arman.jpg', telegramUsername: null, role: 'player', statistics: { meetings: 0, games: 0, goals: 0, assists: 0, assistsTracked: false, wins: 0, draws: 0, losses: 0, winPercentage: null, bestGoalsInMeeting: 0, hatTricks: 0, awards: { mvp: 0, forward: 0, midfielder: 0, defender: 0, goalkeeper: 0 }, mvps: 0, positionAwards: 0 }, gameHistory: [], pinnedAchievement: null, history: [] }
    : { groups: [{ community: { id: 1, title: 'FC Altynka' }, role, players: [{ ...players[0], photoUrl: 'https://t.me/i/userpic/arman.jpg' }, players[1]] }] }));
  role = 'player';
  const { container } = renderWithApp(<Players selectedUserId={12} />, { me: player });
  await screen.findByText('Орг');
  // Only the person with a photo gets an image; the other keeps initials.
  const images = container.querySelectorAll('.player-directory img');
  expect(images).toHaveLength(1);
  expect(images[0]).toHaveAttribute('src', 'https://t.me/i/userpic/arman.jpg');
  const sheet = await screen.findByRole('dialog', { name: 'Профиль игрока' });
  await screen.findByRole('heading', { name: 'Арман', level: 2 });
  expect(sheet.querySelector('.avatar-large img')).toHaveAttribute('src', 'https://t.me/i/userpic/arman.jpg');
});

test('a custom avatar stored as a data:image picture is shown like a Telegram photo', async () => {
  const custom = 'data:image/jpeg;base64,AA==';
  (api.get as Mock).mockImplementation((path: string) => Promise.resolve(path === '/api/players/12'
    ? { ...players[0], photoUrl: custom, telegramUsername: null, role: 'player', statistics: { meetings: 0, games: 0, goals: 0, assists: 0, assistsTracked: false, wins: 0, draws: 0, losses: 0, winPercentage: null, bestGoalsInMeeting: 0, hatTricks: 0, awards: { mvp: 0, forward: 0, midfielder: 0, defender: 0, goalkeeper: 0 }, mvps: 0, positionAwards: 0 }, gameHistory: [], pinnedAchievement: null, history: [] }
    : { groups: [{ community: { id: 1, title: 'FC Altynka' }, role, players: [{ ...players[0], photoUrl: custom }, { ...players[1], photoUrl: 'data:text/html;base64,AA==' }] }] }));
  role = 'player';
  const { container } = renderWithApp(<Players selectedUserId={12} />, { me: player });
  await screen.findByText('Орг');
  const images = container.querySelectorAll('.player-directory img');
  expect(images).toHaveLength(1);
  expect(images[0]).toHaveAttribute('src', custom);
  const sheet = await screen.findByRole('dialog', { name: 'Профиль игрока' });
  await screen.findByRole('heading', { name: 'Арман', level: 2 });
  expect(sheet.querySelector('.avatar-large img')).toHaveAttribute('src', custom);
});

test('role and injury switch at the tap and switch back when the server refuses', async () => {
  let reject!: (error: Error) => void;
  (api.send as Mock).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  renderWithApp(<Players />, { me: admin });
  await userEvent.click(await screen.findByRole('button', { name: 'Управление: Арман' }));
  await userEvent.click(screen.getByRole('button', { name: 'Отметить травму' }));
  expect(screen.getByRole('button', { name: 'Снять травму' })).toHaveAttribute('aria-pressed', 'true');
  await act(async () => reject(new Error('offline')));
  expect(screen.getByRole('button', { name: 'Отметить травму' })).toHaveAttribute('aria-pressed', 'false');
  expect(await screen.findByText('Не получилось сохранить. Попробуй ещё раз.')).toBeInTheDocument();
});
