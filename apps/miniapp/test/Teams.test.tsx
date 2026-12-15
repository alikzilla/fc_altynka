import type { EventDetailDto, SignupDto } from '@altynka/core';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Mock } from 'vitest';
import { api } from '../src/lib/api';
import { queryClient, resourceKey } from '../src/lib/queryClient';
import { Teams } from '../src/screens/Teams';
import { organizer, player, renderWithApp } from './render';
import { makeProtocol } from './gameFixtures';
import { useState } from 'react';

vi.mock('../src/lib/api');
vi.mock('../src/lib/tg');

const s = (id: number, level: number): SignupDto => ({
  id, seq: id, name: `Игрок${id}`, userId: id + 100, guestOfName: null, invitedByUserId: null, level,
});
const main = Array.from({ length: 10 }, (_, i) => s(i + 1, 10 - i));
const ev: EventDetailDto = {
  id: 5, community: { id: 1, title: 'FC Altynka' }, viewerRole: 'organizer', date: '2026-11-07', status: 'scheduled', startTime: '21:00', durationHours: 1, place: null, comment: null,
  limit: 10, mainCount: 10, reserveCount: 0, my: 'main', main, reserve: [], teams: null, bill: null,
};
const team = (name: string) => screen.getByRole('group', { name });
const namesIn = (name: string) => within(team(name)).getAllByRole('button', { name: /^Игрок\d+$/ }).map(b => b.getAttribute('aria-label') ?? b.textContent);

beforeEach(() => (api.send as Mock).mockReset().mockResolvedValue({ kind: 'ok' }));

test('manual start confirms the full-session lineup and moves to games', async () => {
  const reload=vi.fn();
  const manual={...ev,protocolVersion:1 as const,gameProtocol:makeProtocol({state:'not_started',startedAt:null,currentPair:null,canStart:true,canRecord:false}),teams:{teamCount:2 as const,teams:[main.slice(0,5).map(p=>p.id),main.slice(5).map(p=>p.id)],publishedAt:1,stale:false}};
  queryClient.setQueryData(resourceKey('/api/events/5'),manual);
  const {history}=renderWithApp(<Teams ev={manual} reload={reload}/>,{me:organizer});
  (api.send as Mock).mockResolvedValueOnce({protocol:makeProtocol({teamCount:2,currentPair:[0,1],restingTeamIndex:null,kickoffTeamIndex:1})});
  await userEvent.click(screen.getByRole('button',{name:'Начать матч'}));
  const dialog=screen.getByRole('dialog',{name:'Начинаем матч'});
  expect(within(dialog).getByText('Кто начинает с мячом?')).toBeVisible();
  await userEvent.click(within(dialog).getByRole('button',{name:'Подбросить монету'}));
  expect(api.send).toHaveBeenCalledWith('POST','/api/events/5/games/start',expect.objectContaining({expectedRevision:1,requestId:expect.any(String)}));
  expect(within(dialog).queryByText('С мячом начинают Синие')).toBeNull();
  expect(await within(dialog).findByText('С мячом начинают Синие',{},{timeout:4000})).toBeVisible();
  await userEvent.click(within(dialog).getByRole('button',{name:'К игре 1'}));
  expect(reload).toHaveBeenCalled(); expect(history.at(-1)).toBe('/event/5/game');
  // The game screen opens on the started match even before the refresh answers.
  expect(queryClient.getQueryData<EventDetailDto>(resourceKey('/api/events/5'))?.gameProtocol).toMatchObject({state:'playing',currentPair:[0,1]});
});

test('swapping a guest changes the draft and requires publishing before start', async () => {
  const roster=main.map(p=>p.id===10?{...p,userId:null,name:'Гость'}:p);
  const manual={...ev,main:roster,protocolVersion:1 as const,gameProtocol:makeProtocol({state:'not_started',canStart:true}),teams:{teamCount:2 as const,teams:[main.slice(0,5).map(p=>p.id),main.slice(5).map(p=>p.id)],publishedAt:1,stale:false}};
  renderWithApp(<Teams ev={manual} reload={()=>{}}/>,{me:organizer});
  await userEvent.click(within(team('Красные')).getByRole('button',{name:'Игрок1'}));
  await userEvent.click(within(team('Синие')).getByRole('button',{name:'Гость'}));
  expect(screen.queryByRole('button',{name:'Начать матч'})).toBeNull();
  await userEvent.click(screen.getByRole('button',{name:'Опубликовать составы'}));
  expect((api.send as Mock).mock.calls[0][2].teams[0]).toContain(10);
  expect((api.send as Mock).mock.calls[0][2].teams[1]).toContain(1);
});

test('a failed start keeps one request identity for a safe retry', { timeout: 10000 }, async () => {
  (api.send as Mock).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({});
  const manual={...ev,protocolVersion:1 as const,gameProtocol:makeProtocol({state:'not_started',canStart:true}),teams:{teamCount:2 as const,teams:[main.slice(0,5).map(p=>p.id),main.slice(5).map(p=>p.id)],publishedAt:1,stale:false}};
  renderWithApp(<Teams ev={manual} reload={()=>{}}/>,{me:organizer});
  await userEvent.click(screen.getByRole('button',{name:'Начать матч'}));
  const dialog=screen.getByRole('dialog',{name:'Начинаем матч'});
  await userEvent.click(within(dialog).getByRole('button',{name:'Подбросить монету'}));
  expect(await within(dialog).findByRole('alert',{},{timeout:4000})).toHaveTextContent('Попробуй ещё раз');
  await act(async()=>{await new Promise(r=>setTimeout(r,2300));});
  await userEvent.click(within(dialog).getByRole('button',{name:'Подбросить монету'}));
  expect((api.send as Mock).mock.calls[0][2]).toEqual((api.send as Mock).mock.calls[1][2]);
});

test('started sessions show frozen names and no team editing controls', () => {
  const started={...ev,status:'playing' as const,protocolVersion:1 as const,gameProtocol:makeProtocol(),teams:{teamCount:2 as const,teams:[main.slice(0,5).map(p=>p.id),main.slice(5).map(p=>p.id)],publishedAt:1,stale:false}};
  renderWithApp(<Teams ev={started} reload={()=>{}}/>,{me:organizer});
  expect(screen.queryByRole('button',{name:'Разделить на команды'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Начать матч'})).toBeNull();
  expect(screen.getByRole('button',{name:'Али'})).toBeVisible();
});

test('organizer splits 10 players into 2 teams of 5 with visible averages', async () => {
  renderWithApp(<Teams ev={ev} reload={() => {}} />, { me: organizer });
  await userEvent.click(screen.getByRole('button', { name: 'Разделить на команды' }));
  expect(namesIn('Красные')).toHaveLength(5);
  expect(namesIn('Синие')).toHaveLength(5);
  expect(screen.queryByRole('group', { name: 'Жёлтые' })).toBeNull();
  expect(within(team('Красные')).getByText(/5 игроков · \d,\d/)).toBeInTheDocument();
});

test('past chemistry keeps a winning pair apart and the balance card shows the gap with chemistry', async () => {
  // Четверо: 1 и 2 по рейтингу уравновешиваются только вместе, но вместе они выигрывают заметно чаще.
  const four = [s(1, 6), s(2, 4), s(3, 6), s(4, 4)];
  const small = { ...ev, main: four, mainCount: 4 };
  queryClient.setQueryData(resourceKey('/api/events/5/teams/chemistry'), { pairs: [{ a: 1, b: 2, value: 1, games: 30 }] });
  for (let i = 0; i < 5; i++) {
    const { unmount } = renderWithApp(<Teams ev={small} reload={() => {}} />, { me: organizer });
    await userEvent.click(screen.getByRole('button', { name: 'Разделить на команды' }));
    expect([namesIn('Красные'), namesIn('Синие')].some(names => names.includes('Игрок1') && names.includes('Игрок2'))).toBe(false);
    expect(screen.queryByText(/С учётом химии/)).toBeNull();
    unmount();
  }
  renderWithApp(<Teams ev={{ ...small, teams: { teamCount: 2, teams: [[1, 2], [3, 4]], publishedAt: null, stale: false } }} reload={() => {}} />, { me: organizer });
  expect(screen.getByText('Разница средних — 0,0')).toBeInTheDocument();
  expect(screen.getByText(/С учётом химии — 0,5/)).toBeInTheDocument();
  queryClient.removeQueries({ queryKey: resourceKey('/api/events/5/teams/chemistry') });
});

test('switching to 3 teams splits into three groups', async () => {
  renderWithApp(<Teams ev={ev} reload={() => {}} />, { me: organizer });
  await userEvent.click(screen.getByRole('button', { name: '3 команды' }));
  await userEvent.click(screen.getByRole('button', { name: 'Разделить на команды' }));
  expect(namesIn('Жёлтые').length).toBeGreaterThan(0);
});

test('two taps swap players across teams and notification undo restores both players', async () => {
  renderWithApp(<Teams ev={ev} reload={() => {}} />, { me: organizer });
  await userEvent.click(screen.getByRole('button', { name: 'Разделить на команды' }));
  const a = namesIn('Красные')[0]!;
  const b = namesIn('Синие')[0]!;
  await userEvent.click(within(team('Красные')).getByRole('button', { name: a }));
  expect(within(team('Красные')).getByRole('button', { name: a })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('region', { name: 'Обмен игроков' })).toHaveTextContent(`Обмен: ${a}`);
  await userEvent.click(within(team('Синие')).getByRole('button', { name: b }));
  expect(namesIn('Красные')).toContain(b);
  expect(namesIn('Синие')).toContain(a);
  const notification = screen.getByRole('status');
  await userEvent.click(within(notification).getByRole('button', { name: 'Отменить' }));
  expect(namesIn('Красные')).toContain(a);
  expect(namesIn('Синие')).toContain(b);
});

test('publish sends PUT then POST', async () => {
  const reload = vi.fn();
  renderWithApp(<Teams ev={ev} reload={reload} />, { me: organizer });
  await userEvent.click(screen.getByRole('button', { name: 'Разделить на команды' }));
  await userEvent.click(screen.getByRole('button', { name: 'Опубликовать составы' }));
  const calls = (api.send as Mock).mock.calls;
  expect(calls[0][0]).toBe('PUT');
  expect(calls[0][1]).toBe('/api/events/5/teams');
  expect(calls[0][2]).toMatchObject({ teamCount: 2 });
  expect(calls[0][2].refreshRatings).toBe(true);
  expect(calls[0][2].ratingSnapshot).toEqual(Object.fromEntries(main.map(m => [m.id, m.level])));
  expect(calls[0][2].teams.flat().sort((x: number, y: number) => x - y)).toEqual(main.map(m => m.id));
  expect(calls[1]).toEqual(['POST', '/api/events/5/teams/publish']);
  expect(reload).toHaveBeenCalled();
});

test('manual edits preserve the reviewed snapshot until a new split is generated', async () => {
  const ratingSnapshot = Object.fromEntries(main.map(m => [m.id, 5]));
  const saved = { ...ev, teams: { teamCount: 2 as const, teams: [[1, 2, 3, 4, 5], [6, 7, 8, 9, 10]], publishedAt: 1, stale: false, ratingSnapshot } };
  renderWithApp(<Teams ev={saved} reload={() => {}} />, { me: organizer });
  expect(screen.getAllByText(/5 игроков · 5/)).toHaveLength(2);
  await userEvent.click(screen.getByRole('button',{name:'Игрок1'}));
  await userEvent.click(screen.getByRole('button',{name:'Игрок6'}));
  await userEvent.click(screen.getByRole('button', { name: 'Опубликовать составы' }));
  expect(api.send).toHaveBeenCalledWith('PUT', '/api/events/5/teams', expect.objectContaining({ refreshRatings: false, ratingSnapshot }));
  await userEvent.click(screen.getByRole('button', { name: 'Перемешать' }));
  await userEvent.click(screen.getByRole('button', { name: 'Опубликовать составы' }));
  expect(api.send).toHaveBeenCalledWith('PUT', '/api/events/5/teams', expect.objectContaining({ refreshRatings: true, ratingSnapshot: Object.fromEntries(main.map(m => [m.id, m.level])) }));
});

test('choosing an occupied uniform color swaps colors and publishes them without moving players', async () => {
  const saved = { ...ev, teams: { teamCount: 2 as const, teams: [[1,2,3,4,5], [6,7,8,9,10]], publishedAt: 1, stale: false, colors: ['red','blue'] as const, colorsRevision: 3 } };
  renderWithApp(<Teams ev={{...saved, teams:{...saved.teams, colors:[...saved.teams.colors]}}} reload={() => {}} />, { me: organizer });
  await userEvent.click(screen.getByRole('button', { name: 'Изменить цвет: Красные' }));
  const sheet=screen.getByRole('dialog',{name:'Форма: Красные'});
  expect(within(sheet).getByRole('button',{name:'Красный, сейчас'})).toHaveAttribute('aria-pressed','true');
  await userEvent.click(within(sheet).getByRole('button',{name:'Синий, у Синих'}));
  expect(namesIn('Синие')).toEqual(['Игрок1','Игрок2','Игрок3','Игрок4','Игрок5']);
  await userEvent.click(screen.getByRole('button',{name:'Опубликовать составы'}));
  expect(api.send).toHaveBeenCalledWith('PATCH','/api/events/5/teams/colors',{colors:['blue','red'],expectedRevision:3});
  expect(api.send).not.toHaveBeenCalledWith('PUT','/api/events/5/teams',expect.anything());
});

test('a roster saved before a failed color request remains retryable without losing selected colors',async()=>{
  const saved:EventDetailDto={...ev,teams:{teamCount:2,teams:[[1,2,3,4,5],[6,7,8,9,10]],colors:['red','blue'],colorsRevision:0,publishedAt:1,stale:false}};
  (api.send as Mock).mockResolvedValueOnce({kind:'ok'}).mockRejectedValueOnce(new Error('offline'));
  function Harness(){const[detail,setDetail]=useState(saved);return <Teams ev={detail} reload={()=>setDetail({...saved,teams:{...saved.teams!,teams:[[2,3,4,5,6],[1,7,8,9,10]],publishedAt:null}})}/>;}
  renderWithApp(<Harness/>,{me:organizer});
  await userEvent.click(screen.getByRole('button',{name:'Игрок1'}));
  await userEvent.click(screen.getByRole('button',{name:'Игрок6'}));
  await userEvent.click(screen.getByRole('button',{name:'Изменить цвет: Красные'}));
  await userEvent.click(screen.getByRole('button',{name:'Зелёный'}));
  await userEvent.click(screen.getByRole('button',{name:'Опубликовать составы'}));
  expect(screen.getByRole('button',{name:'Опубликовать составы'})).toBeEnabled();
  expect(namesIn('Зелёные')).toContain('Игрок6');
  await userEvent.click(screen.getByRole('button',{name:'Отменить последнее изменение'}));
  await userEvent.click(screen.getByRole('button',{name:'Отменить последнее изменение'}));
  expect(namesIn('Красные')).toContain('Игрок1');
  expect(namesIn('Красные')).not.toContain('Игрок6');
});

test('an active color sheet submits its opening revision even after a background refresh',async()=>{
  const started:EventDetailDto={...ev,status:'playing',protocolVersion:1,gameProtocol:makeProtocol(),teams:{teamCount:2,teams:[[1,2,3,4,5],[6,7,8,9,10]],colors:['red','blue'],colorsRevision:2,publishedAt:1,stale:false}};
  let refresh=()=>{};
  function Harness(){const[detail,setDetail]=useState(started);refresh=()=>setDetail({...started,teams:{...started.teams!,colors:['white','blue'],colorsRevision:3}});return <Teams ev={detail} reload={()=>{}}/>;}
  renderWithApp(<Harness/>,{me:organizer});
  await userEvent.click(screen.getByRole('button',{name:'Изменить цвет: Красные'}));
  act(()=>refresh());
  await userEvent.click(screen.getByRole('button',{name:'Зелёный'}));
  expect(api.send).toHaveBeenCalledWith('PATCH','/api/events/5/teams/colors',{colors:['green','blue'],expectedRevision:2});
});

test.each([false,true])('a lost color response is recovered without resending an old revision (undo: %s)',async(undoBeforeRetry)=>{
  const saved:EventDetailDto={...ev,teams:{teamCount:2,teams:[[1,2,3,4,5],[6,7,8,9,10]],colors:['red','blue'],colorsRevision:0,publishedAt:1,stale:false}};
  (api.send as Mock).mockRejectedValueOnce(new Error('response lost'));
  function Harness(){const[detail,setDetail]=useState(saved);return <Teams ev={detail} reload={()=>setDetail({...saved,teams:{...saved.teams!,colors:['green','blue'],colorsRevision:1}})}/>;}
  renderWithApp(<Harness/>,{me:organizer});
  await userEvent.click(screen.getByRole('button',{name:'Изменить цвет: Красные'}));
  await userEvent.click(screen.getByRole('button',{name:'Зелёный'}));
  await userEvent.click(screen.getByRole('button',{name:'Опубликовать составы'}));
  if(undoBeforeRetry)await userEvent.click(screen.getByRole('button',{name:'Отменить последнее изменение'}));
  await userEvent.click(screen.getByRole('button',{name:'Опубликовать составы'}));
  expect((api.send as Mock).mock.calls.filter(([method])=>method==='PATCH')).toHaveLength(undoBeforeRetry?2:1);
  if(undoBeforeRetry)expect(api.send).toHaveBeenCalledWith('PATCH','/api/events/5/teams/colors',{colors:['red','blue'],expectedRevision:1});
  expect((api.send as Mock).mock.calls.at(-1)).toEqual(['POST','/api/events/5/teams/publish']);
  expect(screen.queryByRole('alert')).toBeNull();
});

test('changing team count persists reviewed colors in both directions',async()=>{
  const saved:EventDetailDto={...ev,teams:{teamCount:3,teams:[[1,2,3,4],[5,6,7],[8,9,10]],colors:['red','blue','green'],colorsRevision:4,publishedAt:1,stale:false}};
  const first=renderWithApp(<Teams ev={saved} reload={()=>{}}/>,{me:organizer});
  await userEvent.click(screen.getByRole('button',{name:'2 команды'}));
  await userEvent.click(screen.getByRole('button',{name:'Опубликовать составы'}));
  expect(api.send).toHaveBeenCalledWith('PATCH','/api/events/5/teams/colors',{colors:['red','blue'],expectedRevision:4});
  first.unmount();(api.send as Mock).mockClear();
  renderWithApp(<Teams ev={{...saved,teams:{...saved.teams!,teamCount:2,teams:[[1,2,3,4,5],[6,7,8,9,10]],colors:['red','blue'],colorsRevision:5}}} reload={()=>{}}/>,{me:organizer});
  await userEvent.click(screen.getByRole('button',{name:'3 команды'}));
  await userEvent.click(screen.getByRole('button',{name:'Опубликовать составы'}));
  expect(api.send).toHaveBeenCalledWith('PATCH','/api/events/5/teams/colors',{colors:['red','blue','yellow'],expectedRevision:5});
});

test('a failed publication retains the reviewed lineup', async () => {
  (api.send as Mock).mockRejectedValueOnce(new Error('offline'));
  renderWithApp(<Teams ev={ev} reload={()=>{}}/>,{me:organizer});
  await userEvent.click(screen.getByRole('button',{name:'Разделить на команды'}));
  const red=namesIn('Красные');
  await userEvent.click(screen.getByRole('button',{name:'Опубликовать составы'}));
  expect(namesIn('Красные')).toEqual(red);
  expect(screen.getByRole('button',{name:'Опубликовать составы'})).toBeEnabled();
});

test('a failed publish can be retried after the server returns the saved unpublished draft', async () => {
  const saved={...ev,teams:{teamCount:2 as const,teams:[[1,2,3,4,5],[6,7,8,9,10]],publishedAt:1,stale:false}};
  (api.send as Mock).mockResolvedValueOnce({kind:'ok'}).mockRejectedValueOnce(new Error('offline'));
  function Harness() {
    const [detail,setDetail]=useState<EventDetailDto>(saved);
    return <Teams ev={detail} reload={()=>setDetail({...saved,teams:{...saved.teams,teams:[[6,2,3,4,5],[1,7,8,9,10]],publishedAt:null}})}/>;
  }
  renderWithApp(<Harness/>,{me:organizer});
  await userEvent.click(screen.getByRole('button',{name:'Игрок1'}));
  await userEvent.click(screen.getByRole('button',{name:'Игрок6'}));
  await userEvent.click(screen.getByRole('button',{name:'Опубликовать составы'}));
  expect(screen.getByRole('button',{name:'Опубликовать составы'})).toBeEnabled();
  expect(namesIn('Красные')).toContain('Игрок6');
});

test('a failed republication never leaves the start action enabled', async () => {
  (api.send as Mock).mockRejectedValueOnce(new Error('offline'));
  const manual={...ev,protocolVersion:1 as const,gameProtocol:makeProtocol({state:'not_started',canStart:true}),teams:{teamCount:2 as const,teams:[[1,2,3,4,5],[6,7,8,9,10]],publishedAt:1,stale:false}};
  renderWithApp(<Teams ev={manual} reload={()=>{}}/>,{me:organizer});
  expect(screen.getByRole('button',{name:'Начать матч'})).toBeVisible();
  await userEvent.click(screen.getByRole('button',{name:'Игрок1'}));
  await userEvent.click(screen.getByRole('button',{name:'Игрок6'}));
  await userEvent.click(screen.getByRole('button',{name:'Опубликовать составы'}));
  expect(screen.queryByRole('button',{name:'Начать матч'})).toBeNull();
});

test('an organizer can change uniform colors after kickoff without editing the lineup', async () => {
  const started={...ev,status:'playing' as const,protocolVersion:1 as const,gameProtocol:makeProtocol(),teams:{teamCount:2 as const,teams:[[1,2,3,4,5],[6,7,8,9,10]],publishedAt:1,stale:false,colorsRevision:2}};
  renderWithApp(<Teams ev={started} reload={()=>{}}/>,{me:organizer});
  expect(screen.queryByRole('region',{name:'Баланс команд'})).toBeNull();
  await userEvent.click(screen.getByRole('button',{name:'Изменить цвет: Красные'}));
  await userEvent.click(screen.getByRole('button',{name:'Зелёный'}));
  expect(api.send).toHaveBeenCalledWith('PATCH','/api/events/5/teams/colors',{colors:['green','blue'],expectedRevision:2});
  expect(api.send).toHaveBeenCalledTimes(1);
});

test('player sees published teams without levels', () => {
  const pub = { ...ev, main: main.map(({ level: _l, ...rest }) => rest), teams: { teamCount: 2 as const, teams: [[1, 2, 3, 4, 5], [6, 7, 8, 9, 10]], publishedAt: 1, stale: false } };
  renderWithApp(<Teams ev={{ ...pub, viewerRole: 'player' }} reload={() => {}} />, { me: player });
  expect(within(team('Красные')).getByText('Игрок1')).toBeInTheDocument();
  expect(screen.queryByText(/Сумма/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Разделить на команды' })).toBeNull();
});

test('player sees a placeholder before publication', () => {
  renderWithApp(<Teams ev={{ ...ev, viewerRole: 'player' }} reload={() => {}} />, { me: player });
  expect(screen.getByText('Составы ещё не опубликованы')).toBeInTheDocument();
});

test('stale banner', () => {
  renderWithApp(<Teams ev={{ ...ev, teams: { teamCount: 2, teams: [[1, 2, 3, 4, 5], [6, 7, 8, 9]], publishedAt: 1, stale: true } }} reload={() => {}} />, { me: organizer });
  expect(screen.getByText(/Состав изменился/)).toBeInTheDocument();
});

test('shuffle replaces the split at once and offers undo in the notification', async () => {
  renderWithApp(<Teams ev={ev} reload={() => {}} />, { me: organizer });
  await userEvent.click(screen.getByRole('button', { name: 'Разделить на команды' }));
  const before = namesIn('Красные');
  await userEvent.click(screen.getByRole('button', { name: 'Перемешать' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('Новый вариант готов');
  await userEvent.click(within(screen.getByRole('status')).getByRole('button', { name: 'Отменить' }));
  expect(namesIn('Красные')).toEqual(before);
  expect(screen.getByText(/Разница средних —/)).toBeVisible();
});

test('published teams on an earlier day explain when the match can start', () => {
  const tomorrow = { ...ev, date: '2999-01-01', protocolVersion: 1 as const, gameProtocol: makeProtocol({ state: 'not_started', canStart: false }), teams: { teamCount: 2 as const, teams: [[1,2,3,4,5],[6,7,8,9,10]], publishedAt: 1, stale: false } };
  renderWithApp(<Teams ev={tomorrow} reload={() => {}} />, { me: organizer });
  expect(screen.getByText('Опубликованы — видят все')).toBeVisible();
  expect(screen.getByText('Начать матч можно в день игры')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Начать матч' })).toBeNull();
});

test('a player sees own team first, marked, without ratings', () => {
  const pub = { ...ev, viewerRole: 'player' as const, main: main.map(({ level: _l, ...rest }) => rest), teams: { teamCount: 2 as const, teams: [[1, 2, 3, 4, 5], [6, 7, 8, 9, 10]], publishedAt: 1, stale: false } };
  renderWithApp(<Teams ev={pub} reload={() => {}} />, { me: { ...player, userId: 107 } });
  const groups = screen.getAllByRole('group');
  expect(groups[0]).toHaveAccessibleName('Синие');
  expect(within(groups[0]).getByText('Твоя команда')).toBeVisible();
  expect(screen.queryByText(/\d,\d/)).toBeNull();
});

test('a kit fixed from the start sheet saves at once and keeps the coin available', async () => {
  const manual={...ev,protocolVersion:1 as const,gameProtocol:makeProtocol({state:'not_started',startedAt:null,currentPair:null,canStart:true,canRecord:false}),teams:{teamCount:3 as const,teams:[[1,2,3,4],[5,6,7],[8,9,10]],colors:['red','blue','yellow'] as ('red'|'blue'|'yellow')[],colorsRevision:2,publishedAt:1,stale:false}};
  renderWithApp(<Teams ev={manual} reload={()=>{}}/>,{me:organizer});
  await userEvent.click(screen.getByRole('button',{name:'Начать матч'}));
  const dialog=screen.getByRole('dialog',{name:'Начинаем матч'});
  expect(within(dialog).getByText('Кто отдыхает первым?')).toBeVisible();
  await userEvent.click(within(dialog).getByRole('button',{name:'Изменить цвет: Жёлтые'}));
  await userEvent.click(screen.getByRole('button',{name:'Зелёный'}));
  expect(api.send).toHaveBeenCalledWith('PATCH','/api/events/5/teams/colors',{colors:['red','blue','green'],expectedRevision:2});
  expect(within(dialog).getByRole('button',{name:'Изменить цвет: Зелёные'})).toBeVisible();
  expect(within(dialog).getByRole('button',{name:'Подбросить монету'})).toBeEnabled();
});

test('a kit color changes at the tap and comes back with the sheet when the server refuses', async () => {
  const started: EventDetailDto = { ...ev, status: 'playing', protocolVersion: 1, gameProtocol: makeProtocol(), teams: { teamCount: 2, teams: [[1,2,3,4,5],[6,7,8,9,10]], colors: ['red','blue'], colorsRevision: 2, publishedAt: 1, stale: false } };
  let reject!: (error: Error) => void;
  (api.send as Mock).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
  renderWithApp(<Teams ev={started} reload={() => {}} />, { me: organizer });
  await userEvent.click(screen.getByRole('button', { name: 'Изменить цвет: Красные' }));
  await userEvent.click(screen.getByRole('button', { name: 'Зелёный' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('group', { name: 'Зелёные' })).toBeInTheDocument();
  await act(async () => reject(new Error('offline')));
  expect(screen.getByRole('group', { name: 'Красные' })).toBeInTheDocument();
  expect(screen.queryByRole('group', { name: 'Зелёные' })).toBeNull();
  expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent('Не получилось сохранить цвета');
});

test('the coin answer appears where its outline stood', async () => {
  const manual={...ev,protocolVersion:1 as const,gameProtocol:makeProtocol({state:'not_started',startedAt:null,currentPair:null,canStart:true,canRecord:false}),teams:{teamCount:2 as const,teams:[main.slice(0,5).map(p=>p.id),main.slice(5).map(p=>p.id)],publishedAt:1,stale:false}};
  (api.send as Mock).mockResolvedValue({protocol:makeProtocol({teamCount:2,currentPair:[0,1],restingTeamIndex:null,kickoffTeamIndex:1})});
  renderWithApp(<Teams ev={manual} reload={()=>{}}/>,{me:organizer});
  await userEvent.click(screen.getByRole('button',{name:'Начать матч'}));
  const dialog=screen.getByRole('dialog',{name:'Начинаем матч'});
  expect(within(dialog).getByText('Подбрось монету — здесь появится, кто начинает')).toBeVisible();
  expect(within(dialog).queryByRole('button',{name:'К игре 1'})).toBeNull();
  await userEvent.click(within(dialog).getByRole('button',{name:'Подбросить монету'}));
  expect(await within(dialog).findByText('С мячом начинают Синие',{},{timeout:4000})).toBeVisible();
  expect(within(dialog).queryByText('Подбрось монету — здесь появится, кто начинает')).toBeNull();
  expect(within(dialog).getByRole('status')).toHaveClass('reveal');
});

test('three teams: the coin outline says who rests', async () => {
  const three={...ev,protocolVersion:1 as const,gameProtocol:makeProtocol({state:'not_started',startedAt:null,currentPair:null,canStart:true,canRecord:false}),teams:{teamCount:3 as const,teams:[main.slice(0,3).map(p=>p.id),main.slice(3,6).map(p=>p.id),main.slice(6).map(p=>p.id)],publishedAt:1,stale:false}};
  renderWithApp(<Teams ev={three} reload={()=>{}}/>,{me:organizer});
  await userEvent.click(screen.getByRole('button',{name:'Начать матч'}));
  expect(within(screen.getByRole('dialog',{name:'Начинаем матч'})).getByText('Подбрось монету — здесь появится, кто отдыхает')).toBeVisible();
});
