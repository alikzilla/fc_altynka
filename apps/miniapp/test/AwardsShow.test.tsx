import type { MatchReviewDto } from '@altynka/core';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Mock } from 'vitest';
import { api } from '../src/lib/api';
import { haptic } from '../src/lib/tg';
import { AwardsShow } from '../src/screens/AwardsShow';
import { MatchReview } from '../src/screens/MatchReview';
import { player, renderWithApp } from './render';

vi.mock('../src/lib/api', async orig => ({ ...(await orig<typeof import('../src/lib/api')>()), api: { get: vi.fn(), send: vi.fn() } }));
vi.mock('../src/lib/tg');

const who = (userId: number, name: string) => ({ userId, name, photoUrl: null });
const stats = (goals: number, assists: number) => ({ games: 4, goals, assists, wins: 3, draws: 0, losses: 1, assistsTracked: true });
const closed: MatchReviewDto = {
  state: 'closed', canFinish: false, completedAt: Date.UTC(2026, 11, 24, 15), closesAt: 2, serverNow: 3, gameScore: 8,
  participants: [{ ...who(11, 'Данияр'), score: 7 }, { ...who(12, 'Арман'), score: 8, stats: stats(3, 1) }, { ...who(13, 'Ерлан'), score: 7 },
    { ...who(14, 'Санжар'), score: 7 }, { ...who(15, 'Тимур'), score: 6 }, { ...who(16, 'Нурлан'), score: 6 }],
  ownSubmission: null,
  awards: {
    goalkeeper: { winners: [who(11, 'Данияр')], votes: 4 },
    defender: { winners: [who(13, 'Ерлан'), who(14, 'Санжар')], votes: 3 },
    midfielder: null,
    forward: { winners: [who(12, 'Арман')], votes: 5 },
    mvp: { winners: [who(12, 'Арман')], votes: 6, points: 78, contenders: [{ ...who(15, 'Тимур'), points: 50, place: 2 }, { ...who(16, 'Нурлан'), points: 40, place: 3 }] },
  },
};

const heading = () => screen.getAllByRole('heading', { level: 2 })[0].textContent;

beforeEach(() => (api.get as Mock).mockResolvedValue(closed));

test('announces from the goalkeeper to the MVP, each name behind a tap, skipping awards nobody won', async () => {
  renderWithApp(<AwardsShow eventId={8} />, { me: player });
  expect(await screen.findByRole('heading', { name: 'Лучшие игроки матча' })).toBeInTheDocument();
  expect(screen.getByText('24 декабря')).toBeInTheDocument();
  const seen: string[] = [];
  const forward = () => userEvent.click(screen.getAllByRole('button', { name: /^(Открыть|Дальше)$/ }).at(-1)!);
  for (let i = 0; i < 13; i++) { await forward(); seen.push(heading()!); }
  expect(seen).toEqual([
    'Лучший вратарь', 'Данияр',
    'Лучший защитник', 'Ерлан и Санжар',
    'Лучший нападающий', 'Арман',
    '3-е место', 'Нурлан',
    '2-е место', 'Тимур',
    'MVP матча', 'Арман',
    'Лучшие матча',
  ]);
  expect(haptic).toHaveBeenLastCalledWith('success');
  expect(screen.getByRole('link', { name: 'Готово' })).toHaveAttribute('href', '/event/8/review');
});

test('a revealed winner shows the match numbers and the vote, going back keeps the name open', async () => {
  renderWithApp(<AwardsShow eventId={8} />, { me: player });
  await screen.findByRole('heading', { name: 'Лучшие игроки матча' });
  for (let i = 0; i < 6; i++) await userEvent.click(screen.getAllByRole('button', { name: /^(Открыть|Дальше)$/ }).at(-1)!);
  expect(heading()).toBe('Арман');
  expect(screen.getByText('3 гола · 1 пас · 3 победы из 4')).toBeInTheDocument();
  expect(screen.getByText('5 голосов')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Назад' }));
  expect(heading()).toBe('Ерлан и Санжар');
  await userEvent.click(screen.getByRole('button', { name: 'Назад' }));
  expect(heading()).toBe('Данияр');
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  expect(heading()).toBe('Ерлан и Санжар');
});

test('before the vote closes there is nothing to announce', async () => {
  (api.get as Mock).mockResolvedValue({ ...closed, state: 'submitted', awards: null });
  renderWithApp(<AwardsShow eventId={8} />, { me: player });
  expect(await screen.findByRole('heading', { name: 'Награды ещё не готовы' })).toBeInTheDocument();
});

test('the closed review offers the announcement above the awards', async () => {
  renderWithApp(<MatchReview eventId={8} />, { me: player });
  const link = await screen.findByRole('link', { name: 'Начать объявление' });
  expect(link).toHaveAttribute('href', '/event/8/awards');
});

test('a closed review without awards has no announcement', async () => {
  (api.get as Mock).mockResolvedValue({ ...closed, awards: null });
  renderWithApp(<MatchReview eventId={8} />, { me: player });
  await screen.findByText('Оценки за матч');
  expect(screen.queryByRole('link', { name: 'Начать объявление' })).toBeNull();
});
