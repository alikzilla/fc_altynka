import type { EventDetailDto, GoalRuns } from '@altynka/core';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GoalSheet, goalTitle, placeGoal } from '../src/screens/GoalSheet';
import { organizer, renderWithApp } from './render';
import { makeProtocol } from './gameFixtures';

vi.mock('../src/lib/tg');

const ev = { id: 7, main: [], teams: null } as unknown as EventDetailDto;
const protocol = makeProtocol({ roster: [{ signupId: 1, userId: 1, name: 'Али', teamIndex: 0 }, { signupId: 4, userId: 4, name: 'Дамир', teamIndex: 0 }, { signupId: 2, userId: 2, name: 'Бека', teamIndex: 1 }] });

test('the title names the team in the genitive', () => {
  expect(goalTitle('Красные')).toBe('Гол Красных');
  expect(goalTitle('Синие')).toBe('Гол Синих');
  expect(goalTitle('Жёлтые')).toBe('Гол Жёлтых');
  expect(goalTitle('Барса')).toBe('Гол команды «Барса»');
});

test('placeGoal appends a new goal or rewrites an existing one, and a goal without an author has no pass', () => {
  const runs: GoalRuns = [[{ signupId: 1, assist: null, goals: 1 }], []];
  expect(placeGoal(runs, 0, null, 4, 1)).toEqual([[{ signupId: 1, assist: null, goals: 1 }, { signupId: 4, assist: 1, goals: 1 }], []]);
  expect(placeGoal(runs, 1, null, null, 1)).toEqual([[{ signupId: 1, assist: null, goals: 1 }], [{ signupId: null, assist: null, goals: 1 }]]);
  expect(placeGoal(runs, 0, 0, 4, null)).toEqual([[{ signupId: 4, assist: null, goals: 1 }], []]);
});

function sheet(runs: GoalRuns, index: number | null, onConfirm = vi.fn()) {
  renderWithApp(<GoalSheet ev={ev} protocol={protocol} side={0} runs={runs} index={index} onClose={vi.fn()} onConfirm={onConfirm} />, { me: organizer });
  return onConfirm;
}

test('adds a goal with its author and pass', async () => {
  const onConfirm = sheet([[], []], null);
  const dialog = screen.getByRole('dialog', { name: 'Гол Красных' });
  expect(within(dialog).getByRole('button', { name: 'Оставить без автора' })).toBeVisible();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Али' }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Пас к голу 1 команды Красные: выбрать' }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Дамир' }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Засчитать гол' }));
  const update = onConfirm.mock.calls[0][0] as (current: GoalRuns) => GoalRuns;
  expect(update([[], []])).toEqual([[{ signupId: 1, assist: 4, goals: 1 }], []]);
});

test('adds a goal without an author, after the goals another phone added meanwhile', async () => {
  const onConfirm = sheet([[], []], null);
  await userEvent.click(screen.getByRole('button', { name: 'Засчитать гол' }));
  const update = onConfirm.mock.calls[0][0] as (current: GoalRuns) => GoalRuns;
  expect(update([[{ signupId: 4, assist: null, goals: 1 }], []])).toEqual([[{ signupId: 4, assist: null, goals: 1 }, { signupId: null, assist: null, goals: 1 }], []]);
});

test('edits the author of an existing goal and offers the previous scorer again', async () => {
  const onConfirm = sheet([[{ signupId: 1, assist: null, goals: 1 }, { signupId: null, assist: null, goals: 1 }], []], 1);
  const dialog = screen.getByRole('dialog', { name: 'Гол Красных' });
  expect(dialog).toHaveAccessibleDescription('Гол 2');
  await userEvent.click(within(dialog).getByRole('button', { name: 'Али ещё раз' }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Сохранить' }));
  const update = onConfirm.mock.calls[0][0] as (current: GoalRuns) => GoalRuns;
  expect(update([[{ signupId: 1, assist: null, goals: 1 }, { signupId: null, assist: null, goals: 1 }], []])).toEqual([[{ signupId: 1, assist: null, goals: 2 }], []]);
});
