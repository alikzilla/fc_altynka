import type { EventDetailDto, GameLive } from '@altynka/core';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Mock } from 'vitest';
import { Route } from 'wouter';
import { api } from '../src/lib/api';
import { useGameTimer, type GameTimerView } from '../src/hooks/useGameTimer';
import { GameScreen } from '../src/screens/GameScreen';
import { organizer, player, renderWithApp } from './render';
import { makeProtocol } from './gameFixtures';

vi.mock('../src/lib/api', async orig => ({ ...(await orig<typeof import('../src/lib/api')>()), api: { get: vi.fn(), send: vi.fn() } }));
vi.mock('../src/lib/tg');
vi.mock('../src/hooks/useGameTimer', () => ({ useGameTimer: vi.fn() }));

const base = { id: 7, date: '2026-11-25', status: 'playing', protocolVersion: 1, community: { id: 1, title: 'FC Altynka' }, main: [], reserve: [], teams: null, bill: null, serverNow: Date.now() } as unknown as EventDetailDto;
const played = { id: 'g1', sequence: 1, pair: [0, 1] as [number, number], score: [2, 0] as [number, number], scorers: [], firstRestTeamIndex: 1, recordedAt: 1, recordedBy: 1, updatedAt: 1, updatedBy: 1 };
const live = (runs: GameLive['runs'], gameSequence = 1): GameLive => ({ gameSequence, updatedAt: 1, runs });

function view(overrides: Partial<GameTimerView> = {}): GameTimerView {
  return {
    status: 'waiting', remainingSec: 360, phase: 'playing', durationSec: 360, setDurationSec: vi.fn(),
    sound: 'off', canControl: true, trackReady: true, trackFailed: false,
    start: vi.fn(async () => {}), pause: vi.fn(), resume: vi.fn(async () => {}), reset: vi.fn(),
    listen: vi.fn(async () => {}), mute: vi.fn(), ...overrides,
  };
}
const settle = async () => { await act(async () => {}); };
const waitSave = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 1100)); }); };
const puts = () => (api.send as Mock).mock.calls.filter(([method]) => method === 'PUT');
function open(protocol = makeProtocol(), me = organizer) {
  const ev = { ...base, viewerRole: me === organizer ? 'organizer' : 'player', gameProtocol: protocol } as EventDetailDto;
  (api.get as Mock).mockImplementation((path: string) => Promise.resolve(path.endsWith('/games') ? { protocol, serverNow: Date.now() } : ev));
  (api.send as Mock).mockImplementation((method: string, _path: string, body: GameLive) => Promise.resolve(method === 'PUT' ? { live: body } : {}));
  return renderWithApp(<Route path="/event/:id/game"><GameScreen /></Route>, { me, path: '/event/7/game' });
}
const goals = (team: string) => screen.getByRole('status', { name: `Голы команды ${team}` });
const board = () => screen.getByRole('region', { name: 'Текущая игра' });

beforeEach(() => { (useGameTimer as Mock).mockReturnValue(view()); (api.send as Mock).mockClear(); });
afterEach(() => { localStorage.clear(); });

test('plus opens the goal sheet and the goal counts only after confirming', async () => {
  open();
  await settle();
  await userEvent.click(within(board()).getByRole('button', { name: 'Гол команды Красные' }));
  const sheet = screen.getByRole('dialog', { name: 'Гол Красных' });
  expect(sheet).toHaveAccessibleDescription('Счёт станет 1 : 0');
  expect(goals('Красные')).toHaveTextContent('0');
  await userEvent.click(within(sheet).getByRole('button', { name: 'Али' }));
  await userEvent.click(within(sheet).getByRole('button', { name: 'Засчитать гол' }));
  expect(goals('Красные')).toHaveTextContent('1');
  await waitSave();
  expect(puts()).toHaveLength(1);
  expect(puts()[0][2]).toMatchObject({ gameSequence: 1, runs: [[{ signupId: 1, assist: null, goals: 1 }], []] });
  expect(within(board()).getByText('Сохранено · видят все')).toBeVisible();
});

test('closing the goal sheet leaves the score', async () => {
  open();
  await settle();
  await userEvent.click(within(board()).getByRole('button', { name: 'Гол команды Синие' }));
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Гол Синих' })).getByRole('button', { name: 'Закрыть' }));
  await waitSave();
  expect(goals('Синие')).toHaveTextContent('0');
  expect(puts()).toHaveLength(0);
});

test('minus removes the last goal at once', async () => {
  open(makeProtocol({ live: live([[{ signupId: 1, assist: null, goals: 1 }, { signupId: null, assist: null, goals: 1 }], []]) }));
  await settle();
  expect(goals('Красные')).toHaveTextContent('2');
  await userEvent.click(within(board()).getByRole('button', { name: 'Убрать последний гол команды Красные' }));
  expect(goals('Красные')).toHaveTextContent('1');
  expect(within(board()).getByRole('button', { name: 'Убрать последний гол команды Синие' })).toBeDisabled();
});

test('at two goals both plus buttons rest, the winner is named and «К следующей игре» appears', async () => {
  open(makeProtocol({ live: live([[{ signupId: 1, assist: null, goals: 2 }], [{ signupId: 2, assist: null, goals: 1 }]]) }));
  await settle();
  expect(within(board()).getByRole('button', { name: 'Гол команды Красные' })).toBeDisabled();
  expect(within(board()).getByRole('button', { name: 'Гол команды Синие' })).toBeDisabled();
  expect(board()).toHaveTextContent('Красные забили два — игра окончена');
  await userEvent.click(screen.getByRole('button', { name: 'К следующей игре' }));
  const sheet = screen.getByRole('dialog', { name: 'Записать игру 1?' });
  expect(within(sheet).getByRole('group', { name: 'Красные 2, Синие 1' })).toBeVisible();
  expect(sheet).toHaveTextContent('Следующая параКрасные — Жёлтые');
  expect(sheet).toHaveTextContent('ОтдыхаютСиние');
});

test('without goals the action bar holds only the menu until the time is over', async () => {
  const { unmount } = open();
  await settle();
  expect(screen.queryByRole('button', { name: 'К следующей игре' })).toBeNull();
  unmount();
  (useGameTimer as Mock).mockReturnValue(view({ status: 'running', remainingSec: -5, phase: 'over' }));
  open();
  await settle();
  expect(screen.getByRole('button', { name: 'К следующей игре' })).toBeVisible();
});

test('a player sees the live score and who scored, without buttons or the goals card', async () => {
  open(makeProtocol({ canRecord: false, canEdit: false, canUndo: false, canFinish: false, live: live([[{ signupId: 1, assist: null, goals: 1 }], []]) }), player);
  await settle();
  expect(within(board()).queryByRole('button')).toBeNull();
  expect(within(board()).getByRole('group', { name: 'Счёт игры: Красные 1, Синие 0' })).toBeVisible();
  expect(within(board()).getByRole('list', { name: 'Голы: Красные' })).toHaveTextContent('Али');
  expect(screen.queryByRole('heading', { name: 'Голы и пасы' })).toBeNull();
});

test('a goal from the goals card opens its sheet to set the author', async () => {
  open(makeProtocol({ live: live([[{ signupId: null, assist: null, goals: 1 }], []]) }));
  await settle();
  await userEvent.click(screen.getByRole('button', { name: 'Гол 1 команды Красные: без автора' }));
  const sheet = screen.getByRole('dialog', { name: 'Гол Красных' });
  expect(sheet).toHaveAccessibleDescription('Гол 1');
  await userEvent.click(within(sheet).getByRole('button', { name: 'Гол 1 команды Красные: выбрать автора' }));
  await userEvent.click(within(sheet).getByRole('button', { name: 'Али' }));
  await userEvent.click(within(sheet).getByRole('button', { name: 'Сохранить' }));
  expect(screen.getByRole('button', { name: 'Гол 1 команды Красные: Али' })).toBeVisible();
  expect(goals('Красные')).toHaveTextContent('1');
});

test('undo warns that the next game score goes away too, and finishing warns about an unsaved game', async () => {
  open(makeProtocol({ canUndo: true, games: [played], currentPair: [0, 2], restingTeamIndex: 1, live: live([[{ signupId: 1, assist: null, goals: 1 }], []], 2) }));
  await settle();
  await userEvent.click(screen.getByRole('button', { name: 'Действия' }));
  const menu = screen.getByRole('dialog', { name: 'Протокол матча' });
  await userEvent.click(within(menu).getByRole('button', { name: 'Отменить последнюю запись' }));
  expect(menu).toHaveTextContent('Убрать результат игры 1? Счёт игры 2 (1:0) тоже пропадёт.');
  await userEvent.click(within(menu).getByRole('button', { name: 'Завершить матч' }));
  expect(screen.getByRole('dialog', { name: 'Завершить матч' })).toHaveTextContent('Игра 2 (1:0) не записана — она не попадёт в таблицу.');
});
