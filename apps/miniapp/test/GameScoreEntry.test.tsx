import type { EventDetailDto, GoalRuns } from '@altynka/core';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GameScoreEntry } from '../src/components/GameScoreEntry';
import { organizer, renderWithApp } from './render';
import { makeProtocol } from './gameFixtures';

vi.mock('../src/lib/api'); vi.mock('../src/lib/tg');
const ev={id:7} as EventDetailDto;
const entry=(runs:GoalRuns,onChange=vi.fn(),maxGoals?:number)=>{
  renderWithApp(<GameScoreEntry ev={ev} protocol={makeProtocol()} pair={[0,1]} runs={runs} editable maxGoals={maxGoals} onChange={onChange}/>,{me:organizer});
  return onChange;
};

test('disables both plus buttons at the goal limit',()=>{
  entry([[{signupId:null,goals:2}],[]],vi.fn(),2);
  const plus=screen.getAllByRole('button',{name:/^Добавить гол команды/});
  expect(plus).toHaveLength(2);
  for(const button of plus) expect(button).toBeDisabled();
  expect(screen.getAllByRole('button',{name:/^Убрать гол команды/})[0]).toBeEnabled();
});

test('calls onChange with an update that adds a goal to the latest runs',async()=>{
  const onChange=entry([[],[]]);
  await userEvent.click(screen.getAllByRole('button',{name:/^Добавить гол команды/})[0]);
  const update=onChange.mock.calls[0][0] as (current:GoalRuns)=>GoalRuns;
  expect(update([[],[]])).toEqual([[expect.objectContaining({signupId:null,goals:1})],[]]);
  // Applied to a newer value (another tap landed first), the update builds on it instead of the rendered runs.
  expect(update([[{signupId:1,assist:null,goals:1}],[]])).toEqual([[{signupId:1,assist:null,goals:1},{signupId:null,assist:null,goals:1}],[]]);
});
