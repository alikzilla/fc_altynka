import type { ChemistryDto, LeaderboardDto, LeaderboardRowDto } from '@altynka/core';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Mock } from 'vitest';
import { api } from '../src/lib/api';
import { Statistics } from '../src/screens/Statistics';
import { player, renderWithApp, twoGroups } from './render';

vi.mock('../src/lib/api');
vi.mock('../src/lib/tg');

const row = (userId: number, displayName: string, over: Partial<LeaderboardRowDto> = {}): LeaderboardRowDto =>
  ({ userId, displayName, photoUrl: null, rating: 6.5, meetings: 2, games: 8, goals: 0, assists: 0, assistsTracked: true, assistMeetings: 2, wins: 1, mvps: 0, ...over });
const first = { community: { id: 1, title: 'FC Altynka' }, players: [row(2, 'Игрок', { goals: 5, assists: 1 }), row(3, 'Дамир', { goals: 9, assistsTracked: false }), row(4, 'Ернар', { goals: 4, assists: 6 }), row(5, 'Тимур', { goals: 1 })] };
const second = { community: { id: 2, title: 'Футбол по средам' }, players: [row(2, 'Игрок', { goals: 6, assists: 2 }), row(6, 'Бекзат', { goals: 3 })] };
let data: LeaderboardDto;
const record = (games: number, wins: number) => ({ meetings: 2, games, wins, draws: 0 });
const boards = { links: [{ players: [3, 2] as [number, number], passes: [5, 2] as [number, number], together: record(10, 7) }],
  trios: [{ players: [2, 3, 4] as [number, number, number], record: record(9, 6), winPercentage: 67 }],
  duels: [{ players: [4, 5] as [number, number], wins: [5, 2] as [number, number], draws: 1, meetings: 3, games: 8 }] };
const empty = { links: [], trios: [], duels: [] };
let chemistry: ChemistryDto;
beforeEach(() => {
  data = { groups: [first, second] };
  chemistry = { people: [[2, 'Игрок'], [3, 'Дамир'], [4, 'Ернар'], [5, 'Тимур']].map(([userId, displayName]) => ({ userId: userId as number, displayName: displayName as string, photoUrl: null })),
    all: boards, groups: [{ community: first.community, boards }, { community: second.community, boards: empty }] };
  (api.get as Mock).mockImplementation((path: string) => path === '/api/statistics' ? Promise.resolve(data)
    : path === '/api/statistics/chemistry' ? Promise.resolve(chemistry) : new Promise(() => {}));
});
const podium = () => within(screen.getByRole('list', { name: /Лидеры/ })).getAllByRole('button').map(b => b.textContent);
const table = () => within(screen.getByRole('list', { name: /Таблица/ })).getAllByRole('button').map(b => b.textContent);

test('all players are merged across groups and ranked by goals with a medal podium', async () => {
  renderWithApp(<Statistics />, { me: twoGroups });
  expect(await screen.findByRole('button', { name: 'Все игроки' })).toHaveAttribute('aria-pressed', 'true');
  expect(podium()).toEqual(['1 местоИИгрок11', '2 местоДДамир9', '3 местоЕЕрнар4']);
  expect(screen.getByRole('list', { name: /Лидеры/ }).querySelectorAll('[data-medal]')).toHaveLength(3);
  expect(table()).toEqual(['4ББекзат2 матча · рейтинг 6,53', '5ТТимур2 матча · рейтинг 6,51']);
});

test('a group chip and a board change the table; unknown assists show a dash', async () => {
  renderWithApp(<Statistics />, { me: twoGroups });
  await userEvent.click(await screen.findByRole('button', { name: 'FC Altynka' }));
  await userEvent.click(screen.getByRole('button', { name: 'Пасы' }));
  expect(podium().map(text => text!.replace(/^\d место./, ''))).toEqual(['Ернар6', 'Игрок1', 'Тимур0']);
  expect(table()).toEqual(['4ДДамир2 матча · рейтинг 6,5—']);
  await userEvent.click(screen.getByRole('button', { name: 'Футбол по средам' }));
  expect(screen.queryByRole('list', { name: /Лидеры/ })).toBeNull();
  expect(table()).toHaveLength(2);
});

test('one group has no filter; no played games gives an empty state', async () => {
  data = { groups: [{ ...first, players: [] }] };
  renderWithApp(<Statistics />, { me: player });
  expect(await screen.findByRole('heading', { name: 'Статистики пока нет' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Все игроки' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Голы' })).toHaveAttribute('aria-pressed', 'true');
});

test('a row opens that player profile in a sheet', async () => {
  renderWithApp(<Statistics />, { me: twoGroups });
  await userEvent.click(await screen.findByRole('button', { name: /Бекзат/ }));
  expect(screen.getByRole('dialog', { name: 'Профиль игрока' })).toBeInTheDocument();
  expect((api.get as Mock).mock.calls.map(call => call[0])).toContain('/api/players/6');
});

test('the MVP board ranks players by MVP awards summed across groups', async () => {
  data = { groups: [{ ...first, players: [row(2, 'Игрок', { goals: 5, mvps: 1 }), row(3, 'Дамир', { goals: 9, mvps: 2 }), row(4, 'Ернар', { goals: 4 }), row(5, 'Тимур', { goals: 1 })] },
    { ...second, players: [row(2, 'Игрок', { goals: 6, mvps: 2 })] }] };
  renderWithApp(<Statistics />, { me: twoGroups });
  await userEvent.click(await screen.findByRole('button', { name: 'MVP' }));
  expect(podium().map(text => text!.replace(/^\d место./, ''))).toEqual(['Игрок3', 'Дамир2', 'Ернар0']);
});

test('the per-match filter ranks goals and assists by average and is hidden on other boards', async () => {
  data = { groups: [{ ...first, players: [row(2, 'Игрок', { meetings: 4, goals: 6, assists: 2, assistMeetings: 2 }), row(3, 'Дамир', { meetings: 3, goals: 5, assists: 3, assistMeetings: 3 }),
    row(4, 'Ернар', { meetings: 2, goals: 9, assists: 4 }), row(5, 'Тимур', { meetings: 6, goals: 3, assists: 3, assistMeetings: 6 })] }] };
  renderWithApp(<Statistics />, { me: player });
  expect(await screen.findByRole('button', { name: 'Всего' })).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(screen.getByRole('button', { name: 'За матч' }));
  expect(screen.getByRole('list', { name: 'Лидеры: Голы за матч' })).toBeInTheDocument();
  expect(podium().map(text => text!.replace(/^\d место./, ''))).toEqual(['Дамир1,67', 'Игрок1,50', 'Тимур0,50']);
  expect(table()).toEqual(['4ЕЕрнар2 матча · рейтинг 6,5—']);
  expect(screen.getByText(/от 3 матчей/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Пасы' }));
  expect(screen.queryByRole('list', { name: /Лидеры/ })).toBeNull();
  expect(table().map(text => text!.replace(/^\d./, '').replace(/\d матч.*рейтинг 6,5/, ''))).toEqual(['Дамир1,00', 'Тимур0,50', 'Ернар—', 'Игрок—']);
  await userEvent.click(screen.getByRole('button', { name: 'Игры' }));
  expect(screen.queryByRole('button', { name: 'За матч' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Голы' }));
  expect(screen.getByRole('button', { name: 'За матч' })).toHaveAttribute('aria-pressed', 'true');
});

test('chemistry shows links, trios and duels for the chosen group and is loaded only when opened', async () => {
  renderWithApp(<Statistics />, { me: twoGroups });
  await screen.findByRole('list', { name: /Лидеры/ });
  expect((api.get as Mock).mock.calls.map(call => call[0])).not.toContain('/api/statistics/chemistry');
  await userEvent.click(screen.getByRole('button', { name: 'Химия' }));
  const rows = () => within(screen.getByRole('list', { name: /Химия:/ })).getAllByRole('listitem').map(li => li.textContent);
  expect(screen.getByRole('button', { name: 'Связки' })).toHaveAttribute('aria-pressed', 'true');
  expect(rows()).toEqual(['1ДИДамир →отдаёт Игрок5 + 2 в ответ · 70% побед вместе7 голов вместе']);
  expect(screen.getByRole('list', { name: 'Химия: Связки' }).querySelector('.is-me')).not.toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Тройки' }));
  expect(rows()).toEqual(['1ИДЕИгрок, Дамир, Ернар6\u00a0из\u00a09\u00a0игр · 2\u00a0матча67%']);
  await userEvent.click(screen.getByRole('button', { name: 'Дуэли' }));
  expect(rows()).toEqual(['1ЕТЕрнар — Тимурничьих 1 · 3\u00a0матча5:2 по победам']);
  await userEvent.click(screen.getByRole('button', { name: 'Футбол по средам' }));
  expect(screen.getByRole('heading', { name: 'Дуэлей пока нет' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Таблица' }));
  expect(screen.getByRole('button', { name: 'Голы' })).toHaveAttribute('aria-pressed', 'true');
});
