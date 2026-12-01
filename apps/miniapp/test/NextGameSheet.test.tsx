import type { EventDetailDto, GoalRuns } from '@altynka/core';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { Mock } from 'vitest';
import { api, ApiError } from '../src/lib/api';
import { writeGameAdvance } from '../src/lib/gameDraft';
import { NextGameSheet } from '../src/screens/NextGameSheet';
import { organizer, renderWithApp } from './render';
import { makeProtocol } from './gameFixtures';

vi.mock('../src/lib/api', async orig => ({ ...(await orig<typeof import('../src/lib/api')>()), api: { get: vi.fn(), send: vi.fn() } }));
vi.mock('../src/lib/tg');

const ev = { id: 7, main: [], teams: null } as unknown as EventDetailDto;
const won: GoalRuns = [[{ signupId: 1, assist: null, goals: 2 }], [{ signupId: null, assist: null, goals: 1 }]];
const settle = async () => { await act(async () => {}); };
function sheet(runs: GoalRuns, protocol = makeProtocol()) {
  const onDone = vi.fn();
  const { unmount } = renderWithApp(<NextGameSheet ev={ev} protocol={protocol} runs={runs} onClose={vi.fn()} onDone={onDone} />, { me: organizer });
  return { onDone, unmount, dialog: screen.getByRole('dialog', { name: 'Записать игру 1?' }) };
}

afterEach(() => { localStorage.clear(); (api.send as Mock).mockReset(); });

test('names the score, the unknown authors, the next pair and who rests, then records the game', async () => {
  (api.send as Mock).mockResolvedValue({});
  const { onDone, dialog } = sheet(won);
  expect(within(dialog).getByRole('group', { name: 'Красные 2, Синие 1' })).toBeVisible();
  expect(dialog).toHaveTextContent('Авторы2 из 3 — остальных можно указать позже');
  expect(dialog).toHaveTextContent('Следующая параКрасные — Жёлтые');
  expect(dialog).toHaveTextContent('ОтдыхаютСиние');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Записать и перейти' }));
  await settle();
  expect(api.send).toHaveBeenCalledWith('POST', '/api/events/7/games/results', expect.objectContaining({ expectedRevision: 1, score: [2, 1], scorers: [{ signupId: 1, goals: 2 }] }));
  expect(onDone).toHaveBeenCalled();
});

test('a first draw of three teams asks who sat out before it can be recorded', async () => {
  (api.send as Mock).mockResolvedValue({});
  const { dialog } = sheet([[{ signupId: 1, assist: null, goals: 1 }], [{ signupId: 2, assist: null, goals: 1 }]]);
  expect(within(dialog).getByRole('button', { name: 'Записать и перейти' })).toBeDisabled();
  expect(dialog).not.toHaveTextContent('Следующая пара');
  await userEvent.click(within(dialog).getByRole('radio', { name: 'Красные' }));
  expect(dialog).toHaveTextContent('Следующая параСиние — Жёлтые');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Записать и перейти' }));
  await settle();
  expect(api.send).toHaveBeenCalledWith('POST', '/api/events/7/games/results', expect.objectContaining({ firstRestTeamIndex: 0 }));
});

test('an unclear answer keeps the request, and a retry after a reload sends the same one', async () => {
  (api.send as Mock).mockRejectedValueOnce(new TypeError('network'));
  const { dialog, unmount } = sheet(won);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Записать и перейти' }));
  await settle();
  expect(dialog).toHaveTextContent('Не удалось подтвердить запись. Повтори — игра не продублируется.');
  const first = (api.send as Mock).mock.calls[0][2].requestId;
  expect(within(dialog).getByRole('button', { name: 'Повторить' })).toBeEnabled();
  unmount();
  (api.send as Mock).mockResolvedValue({});
  const again = sheet([[], []]);
  expect(within(again.dialog).getByRole('group', { name: 'Красные 2, Синие 1' })).toBeVisible();
  await userEvent.click(within(again.dialog).getByRole('button', { name: 'Повторить' }));
  await settle();
  expect((api.send as Mock).mock.calls.at(-1)?.[2].requestId).toBe(first);
});

test('a conflict drops the request and explains it', async () => {
  writeGameAdvance(7, organizer.userId, { version: 1, requestId: 'old', expectedRevision: 0, gameSequence: 1, input: { score: [2, 0], scorers: [] } });
  (api.send as Mock).mockRejectedValue(new ApiError(409, 'conflict'));
  const { dialog } = sheet(won);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Повторить' }));
  await settle();
  expect(dialog).toHaveTextContent('Данные матча изменились. Проверь счёт и повтори.');
  expect(within(dialog).getByRole('button', { name: 'Записать и перейти' })).toBeVisible();
});

test('a result recorded by another phone while the sheet is open blocks this one', async () => {
  const later = makeProtocol({ revision: 2, games: [{ id: 'g1', sequence: 1, pair: [0, 1], score: [1, 0], scorers: [], firstRestTeamIndex: 1, recordedAt: 1, recordedBy: 2, updatedAt: 1, updatedBy: 2 }], currentPair: [0, 2], restingTeamIndex: 1 });
  let moveOn = () => {};
  function Host() {
    const [state, setState] = useState({ protocol: makeProtocol(), runs: won });
    moveOn = () => setState({ protocol: later, runs: [[], []] });
    return <NextGameSheet ev={ev} protocol={state.protocol} runs={state.runs} onClose={vi.fn()} onDone={vi.fn()} />;
  }
  renderWithApp(<Host />, { me: organizer });
  act(() => moveOn());
  const dialog = screen.getByRole('dialog', { name: 'Записать игру 1?' });
  expect(within(dialog).getByRole('group', { name: 'Красные 2, Синие 1' })).toBeVisible();
  expect(within(dialog).getByRole('alert')).toHaveTextContent('Данные матча изменились — закрой шторку и проверь счёт.');
  expect(within(dialog).getByRole('button', { name: 'Записать и перейти' })).toBeDisabled();
  expect(api.send).not.toHaveBeenCalled();
});
