import type { EventDetailDto } from '@altynka/core';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Mock } from 'vitest';
import { Route } from 'wouter';
import { api } from '../src/lib/api';
import { queryClient, resourceKey } from '../src/lib/queryClient';
import { useGameTimer, type GameTimerView } from '../src/hooks/useGameTimer';
import { GameScreen } from '../src/screens/GameScreen';
import { organizer, player, renderWithApp } from './render';
import { makeProtocol } from './gameFixtures';

vi.mock('../src/lib/api', async orig => ({ ...(await orig<typeof import('../src/lib/api')>()), api: { get: vi.fn(), send: vi.fn() } }));
vi.mock('../src/lib/tg');
vi.mock('../src/hooks/useGameTimer', () => ({ useGameTimer: vi.fn() }));

const HINT = 'Экран не погаснет сам. Можно заблокировать телефон — сигналы прозвучат.';
const base = { id: 7, date: '2026-11-25', status: 'playing', protocolVersion: 1, community: { id: 1, title: 'FC Altynka' }, main: [], reserve: [], teams: null, bill: null } as unknown as EventDetailDto;
const organizerEvent = { ...base, viewerRole: 'organizer', gameProtocol: makeProtocol() } as EventDetailDto;
const played = { id: 'g1', sequence: 1, pair: [0, 1] as [number, number], score: [2, 0] as [number, number], scorers: [], firstRestTeamIndex: 1, recordedAt: 1, recordedBy: 1, updatedAt: 1, updatedBy: 1 };
const playerEvent = { ...base, viewerRole: 'player', gameProtocol: makeProtocol({ canRecord: false, canEdit: false, canUndo: false, canFinish: false }) } as EventDetailDto;

function view(overrides: Partial<GameTimerView> = {}): GameTimerView {
  return {
    status: 'waiting', remainingSec: 360, phase: 'playing', durationSec: 360, setDurationSec: vi.fn(),
    sound: 'off', canControl: true, trackReady: true, trackFailed: false,
    start: vi.fn(async () => {}), pause: vi.fn(), resume: vi.fn(async () => {}), reset: vi.fn(),
    listen: vi.fn(async () => {}), mute: vi.fn(), ...overrides,
  };
}
const settle = async () => { await act(async () => {}); };
/** The match card comes once; every poll asks only for the game. */
const answer = (ev: EventDetailDto, live = ev.gameProtocol) => (path: string) =>
  Promise.resolve(path.endsWith('/games') ? { protocol: live, serverNow: 5000 } : ev);
const cardLoads = () => (api.get as Mock).mock.calls.filter(([path]) => path === '/api/events/7').length;
const polls = () => (api.get as Mock).mock.calls.filter(([path]) => path === '/api/events/7/games').length;
function open(ev: EventDetailDto, me = organizer) {
  (api.get as Mock).mockImplementation(answer(ev));
  return renderWithApp(<Route path="/event/:id/game"><GameScreen /></Route>, { me, path: '/event/7/game' });
}

beforeEach(() => { (useGameTimer as Mock).mockReturnValue(view()); });
afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

test('organizer sees the score board, the rest chip and the table, and has four protocol actions', async () => {
  (useGameTimer as Mock).mockReturnValue(view({ status: 'running', remainingSec: 200, durationSec: 360 }));
  open({ ...organizerEvent, gameProtocol: makeProtocol({ canUndo: true, games: [played], currentPair: [0, 2], restingTeamIndex: 1 }) });
  await settle();
  expect(screen.getByRole('heading', { level: 1, name: 'Игра 2' })).toBeVisible();
  const current = screen.getByRole('region', { name: 'Текущая игра' });
  expect(current).toHaveTextContent('Отдыхают Синие');
  expect(screen.getByRole('table', { name: 'Таблица команд' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Внести результат' })).toBeNull();
  expect(within(current).getByRole('button', { name: 'Гол команды Красные' })).toBeVisible();
  expect(within(current).getByRole('button', { name: 'Гол команды Жёлтые' })).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Действия' }));
  const menu = screen.getByRole('dialog', { name: 'Протокол матча' });
  expect(within(menu).getByRole('button', { name: 'К следующей игре' })).toBeVisible();
  expect(within(menu).getByRole('button', { name: 'Сбросить таймер' })).toBeVisible();
  expect(within(menu).getByRole('button', { name: 'Отменить последнюю запись' })).toBeVisible();
  expect(within(menu).getByRole('button', { name: 'Завершить матч' })).toBeVisible();
});

test('waiting organizer starts the game and picks its duration with a stepper', async () => {
  const timer = view();
  (useGameTimer as Mock).mockReturnValue(timer);
  open(organizerEvent);
  await settle();
  expect(screen.getByText('Ждём старта')).toBeVisible();
  expect(screen.getByRole('timer')).toHaveTextContent('6:00');
  const stepper = screen.getByRole('group', { name: 'Длительность игры' });
  expect(stepper).toHaveTextContent('6 мин');
  await userEvent.click(within(stepper).getByRole('button', { name: 'Больше' }));
  expect(timer.setDurationSec).toHaveBeenCalledWith(420);
  await userEvent.click(within(stepper).getByRole('button', { name: 'Меньше' }));
  expect(timer.setDurationSec).toHaveBeenCalledWith(300);
  await userEvent.click(screen.getByRole('button', { name: 'Старт игры' }));
  expect(timer.start).toHaveBeenCalled();
  expect(screen.getByText(HINT)).toBeVisible();
});

test('start and resume do not wait for the signals, a failed load is explained, and the reset asks for confirmation', async () => {
  const waiting = view({ trackReady: false, trackFailed: true });
  (useGameTimer as Mock).mockReturnValue(waiting);
  const first = open(organizerEvent);
  await settle();
  expect(screen.getByText('Сигналы не загрузились — проверь интернет')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Старт игры' }));
  expect(waiting.start).toHaveBeenCalled();
  first.unmount();
  const silent = open(organizerEvent);
  (useGameTimer as Mock).mockReturnValue(view({ status: 'running', sound: 'resumable', trackReady: false }));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(screen.getByRole('button', { name: /^Продолжить сигналы/ })).toBeDisabled();
  expect(screen.queryByText('Сигналы не загрузились — проверь интернет')).toBeNull();
  silent.unmount();
  const timer = view({ status: 'paused', remainingSec: 75.4, trackReady: false });
  (useGameTimer as Mock).mockReturnValue(timer);
  open(organizerEvent);
  await settle();
  expect(screen.getByText('Пауза', { selector: '.game-timer-phase' })).toBeVisible();
  expect(screen.getByRole('timer')).toHaveTextContent('1:16');
  expect(screen.queryByRole('group', { name: 'Длительность игры' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Продолжить' }));
  expect(timer.resume).toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Действия' }));
  const reset = within(screen.getByRole('dialog', { name: 'Протокол матча' })).getByRole('button', { name: 'Сбросить таймер' });
  await userEvent.click(reset);
  expect(timer.reset).not.toHaveBeenCalled();
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Протокол матча' })).getByRole('button', { name: 'Сбросить таймер игры 1?' }));
  expect(timer.reset).toHaveBeenCalled();
});

test('a running organizer pauses, and a restarted phone offers to bring the signals back', async () => {
  const timer = view({ status: 'running', remainingSec: 151.2, phase: 'playing', sound: 'resumable' });
  (useGameTimer as Mock).mockReturnValue(timer);
  open(organizerEvent);
  await settle();
  expect(screen.getByText('Игра идёт')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Пауза' }));
  expect(timer.pause).toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Продолжить сигналы' }));
  expect(timer.listen).toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Слышать сигналы' })).toBeNull();
});

test('phases follow the remaining time and added time is counted up', async () => {
  (useGameTimer as Mock).mockReturnValue(view({ status: 'running', remainingSec: 42, phase: 'last_minute', canControl: false, sound: 'on' }));
  const first = open(playerEvent, player);
  await settle();
  expect(screen.getByText('Последняя минута')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Выключить сигналы' })).toBeVisible();
  first.unmount();
  (useGameTimer as Mock).mockReturnValue(view({ status: 'running', remainingSec: 9, phase: 'last_attack', canControl: false }));
  const second = open(playerEvent, player);
  await settle();
  expect(screen.getByText('Последняя атака')).toBeVisible();
  second.unmount();
  (useGameTimer as Mock).mockReturnValue(view({ status: 'running', remainingSec: -12.4, phase: 'over', canControl: false, sound: 'on' }));
  open(playerEvent, player);
  await settle();
  expect(screen.getByRole('region', { name: 'Таймер игры' })).toHaveTextContent('0:00Время +0:12');
  expect(screen.getByRole('timer')).toHaveTextContent('0:00');
  expect(screen.queryByRole('button', { name: /сигналы/ })).toBeNull();
});

test('participant sees the digits and can hear the signals, without organizer controls', async () => {
  const timer = view({ status: 'running', remainingSec: 154.3, canControl: false });
  (useGameTimer as Mock).mockReturnValue(timer);
  open(playerEvent, player);
  await settle();
  expect(screen.getByRole('timer')).toHaveTextContent('2:35');
  expect(screen.getByText('Игра идёт')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Слышать сигналы' }));
  expect(timer.listen).toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Старт игры' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Пауза' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Внести результат' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Действия' })).toBeNull();
  expect(screen.queryByRole('group', { name: 'Длительность игры' })).toBeNull();
});

test('a waiting participant has no signal button', async () => {
  (useGameTimer as Mock).mockReturnValue(view({ canControl: false }));
  open(playerEvent, player);
  await settle();
  expect(screen.getByText('Ждём старта')).toBeVisible();
  expect(screen.queryByRole('button', { name: /сигналы/ })).toBeNull();
});

test('the hint is shown once', async () => {
  const first = open(organizerEvent);
  await settle();
  expect(screen.getByText(HINT)).toBeVisible();
  first.unmount();
  open(organizerEvent);
  await settle();
  expect(screen.queryByText(HINT)).toBeNull();
});

test('a match that is not being played leads back to the games tab', async () => {
  const { history } = open({ ...organizerEvent, gameProtocol: makeProtocol({ state: 'completed', currentPair: null, completedAt: 2, canRecord: false, canFinish: false }) });
  await settle();
  expect(history.at(-1)).toBe('/event/7?tab=games');
  expect(useGameTimer).not.toHaveBeenCalled();
});

test('an event without a game protocol leads back to the games tab', async () => {
  const { history } = open({ ...base, viewerRole: 'player', gameProtocol: undefined } as EventDetailDto, player);
  await settle();
  expect(history.at(-1)).toBe('/event/7?tab=games');
});

test('back returns to the games tab', async () => {
  open(organizerEvent);
  await settle();
  expect(screen.getByRole('link', { name: 'Назад' })).toHaveAttribute('href', '/event/7?tab=games');
});

test('every 3 seconds, only while visible, the screen asks for the game alone, not the whole match card', async () => {
  vi.useFakeTimers();
  open(playerEvent, player);
  await settle();
  const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  expect(cardLoads()).toBe(1);
  await advance(3000);
  expect(polls()).toBe(1);
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  try {
    await advance(9000);
    expect(polls()).toBe(1);
    visibility.mockReturnValue('visible');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(polls()).toBe(2);
  } finally { visibility.mockRestore(); }
  expect(cardLoads()).toBe(1);
});

test('a poll brings the next pair and the table into the screen', async () => {
  vi.useFakeTimers();
  open(playerEvent, player);
  await settle();
  const next = makeProtocol({ revision: 2, canRecord: false, canEdit: false, canUndo: false, canFinish: false, games: [played], currentPair: [0, 2], restingTeamIndex: 1 });
  (api.get as Mock).mockImplementation(answer(playerEvent, next));
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(screen.getByRole('heading', { level: 1, name: 'Игра 2' })).toBeVisible();
  expect(screen.getByRole('region', { name: 'Текущая игра' })).toHaveTextContent('Отдыхают Синие');
  expect(queryClient.getQueryData<EventDetailDto>(resourceKey('/api/events/7'))?.serverNow).toBe(5000);
  expect(cardLoads()).toBe(1);
});

test('when another phone finishes the match, the screen goes back and the match card is loaded afresh', async () => {
  vi.useFakeTimers();
  const { history } = open(playerEvent, player);
  await settle();
  const completed = makeProtocol({ revision: 2, state: 'completed', currentPair: null, completedAt: 2, canRecord: false, canFinish: false });
  (api.get as Mock).mockImplementation(answer({ ...playerEvent, gameProtocol: completed } as EventDetailDto, completed));
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(history.at(-1)).toBe('/event/7?tab=games');
  expect(cardLoads()).toBe(2);
});

test('a recorded result shows from the reply, without loading the match card again', async () => {
  open(organizerEvent);
  await settle();
  const next = makeProtocol({ revision: 2, games: [played], currentPair: [0, 2], restingTeamIndex: 1 });
  (api.send as Mock).mockResolvedValue({ protocol: next, appliedRevision: 2 });
  await userEvent.click(screen.getByRole('button', { name: 'Действия' }));
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Протокол матча' })).getByRole('button', { name: 'К следующей игре' }));
  const record = screen.getByRole('dialog', { name: 'Записать игру 1?' });
  // 0:0 in the first of three teams' games: who sat out is chosen before the game can be recorded.
  expect(within(record).getByRole('button', { name: 'Записать и перейти' })).toBeDisabled();
  await userEvent.click(within(record).getByRole('radio', { name: 'Синие' }));
  await userEvent.click(within(record).getByRole('button', { name: 'Записать и перейти' }));
  await settle();
  expect(api.send).toHaveBeenCalledWith('POST', '/api/events/7/games/results', expect.anything());
  expect(screen.getByRole('heading', { level: 1, name: 'Игра 2' })).toBeVisible();
  expect(cardLoads()).toBe(1);
});

test('a participant sees the hint once the signals play on the phone', async () => {
  (useGameTimer as Mock).mockReturnValue(view({ status: 'running', remainingSec: 200, canControl: false }));
  const first = open(playerEvent, player);
  await settle();
  expect(screen.queryByText(HINT)).toBeNull();
  (useGameTimer as Mock).mockReturnValue(view({ status: 'running', remainingSec: 199, canControl: false, sound: 'on' }));
  // The real hook re-renders when the audio starts; here the next refresh does.
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(screen.getByText(HINT)).toBeVisible();
  first.unmount();
  open(playerEvent, player);
  await settle();
  expect(screen.queryByText(HINT)).toBeNull();
});

test('a response slower than the poll interval is waited for, not cancelled', async () => {
  vi.useFakeTimers();
  open(playerEvent, player);
  await settle();
  const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  const count = (api.get as Mock).mock.calls.length;
  let resolveSlow!: (value: unknown) => void;
  const aborted: boolean[] = [];
  (api.get as Mock).mockImplementation((_path: string, options?: { signal?: AbortSignal }) => new Promise(resolve => {
    resolveSlow = resolve;
    options?.signal?.addEventListener('abort', () => aborted.push(true));
  }));
  await advance(3000);
  await advance(3000);
  await advance(3000);
  expect(api.get).toHaveBeenCalledTimes(count + 1);
  expect(aborted).toEqual([]);
  const next = makeProtocol({ revision: 2, canRecord: false, canEdit: false, canUndo: false, canFinish: false, games: [played], currentPair: [0, 2], restingTeamIndex: 1 });
  await act(async () => resolveSlow({ protocol: next, serverNow: 5000 }));
  expect(screen.getByRole('heading', { level: 1, name: 'Игра 2' })).toBeVisible();
  await advance(3000);
  expect(api.get).toHaveBeenCalledTimes(count + 2);
});

test('arriving from the coin toss with a stale cached match waits for the refresh instead of bouncing back', async () => {
  const key = resourceKey('/api/events/7');
  queryClient.setQueryData(key, { ...organizerEvent, status: 'scheduled', gameProtocol: makeProtocol({ state: 'not_started', currentPair: null, startedAt: null }) });
  let resolve!: (value: EventDetailDto) => void;
  (api.get as Mock).mockImplementation(() => new Promise<EventDetailDto>(r => { resolve = r; }));
  // The sheet's reload() after the toss is still in flight when the screen opens.
  queryClient.fetchQuery({ queryKey: key, queryFn: () => api.get('/api/events/7'), staleTime: 0 }).catch(() => {});
  const { history } = renderWithApp(<Route path="/event/:id/game"><GameScreen /></Route>, { me: organizer, path: '/event/7/game' });
  await settle();
  expect(history.at(-1)).toBe('/event/7/game');
  await act(async () => resolve(organizerEvent));
  expect(screen.getByRole('heading', { level: 1, name: 'Игра 1' })).toBeVisible();
  expect(history.at(-1)).toBe('/event/7/game');
});

test('the dial marks every signal and lights the ones already passed', async () => {
  (useGameTimer as Mock).mockReturnValue(view({ status: 'running', remainingSec: 40, phase: 'last_minute', canControl: false }));
  const { container } = open(playerEvent, player);
  await settle();
  const dial = container.querySelector('.game-dial')!;
  expect(dial).toHaveAttribute('aria-hidden', 'true');
  expect([...dial.querySelectorAll('text')].map(t => t.textContent)).toEqual(['1:00', '0:15']);
  const passed = [...dial.querySelectorAll('.game-dial-cue.passed')].map(g => [...g.classList].find(c => c.startsWith('game-dial-cue-')));
  expect(passed).toEqual(['game-dial-cue-start', 'game-dial-cue-last_minute']);
  expect(dial.querySelector('.game-dial-left')).not.toBeNull();
});

test('the dial is full and unlit while waiting and empty in added time', async () => {
  const first = open(playerEvent, player);
  await settle();
  expect(first.container.querySelectorAll('.game-dial-cue.passed')).toHaveLength(0);
  first.unmount();
  (useGameTimer as Mock).mockReturnValue(view({ status: 'running', remainingSec: -5, phase: 'over', canControl: false }));
  const { container } = open(playerEvent, player);
  await settle();
  expect(container.querySelector('.game-dial-left')).toBeNull();
  expect(container.querySelectorAll('.game-dial-cue.passed')).toHaveLength(4);
});


test('the organizer starts from the round button in the dial, a quick repeat tap is ignored, and a participant has no such button', async () => {
  const timer = view();
  (useGameTimer as Mock).mockReturnValue(timer);
  const first = open(organizerEvent);
  await settle();
  const start = screen.getByRole('button', { name: 'Старт игры' });
  expect(start.closest('.game-dial-frame')).not.toBeNull();
  expect(screen.getAllByRole('button').filter(b => /Старт|Пауза|Продолжить$/.test(b.getAttribute('aria-label') ?? b.textContent ?? ''))).toHaveLength(1);
  await userEvent.click(start);
  // A second tap right after the start is a repeat, not a pause.
  await userEvent.click(start);
  expect(timer.start).toHaveBeenCalledTimes(1);
  first.unmount();
  (useGameTimer as Mock).mockReturnValue(view({ status: 'running', remainingSec: 200, canControl: false }));
  const { container } = open(playerEvent, player);
  await settle();
  expect(container.querySelector('.game-dial-play')).toBeNull();
});
