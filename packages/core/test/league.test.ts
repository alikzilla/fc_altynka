import { compareLeague, eloDelta, ELO_START, leagueRecords } from '../src/league';

test('equal teams: a win moves 16 points, a bigger margin moves more, a draw nothing', () => {
  expect(eloDelta(1000, 1000, 1, 0)).toBe(Math.round(32 * (Math.log(2) + 1) * 0.5));
  expect(eloDelta(1000, 1000, 5, 0)).toBeGreaterThan(eloDelta(1000, 1000, 1, 0));
  expect(eloDelta(1000, 1000, 2, 2)).toBe(0);
  expect(eloDelta(1000, 1000, 0, 1)).toBe(-eloDelta(1000, 1000, 1, 0));
});

test('an upset moves more than the expected result', () => {
  expect(eloDelta(800, 1200, 1, 0)).toBeGreaterThan(eloDelta(1200, 800, 1, 0));
  expect(eloDelta(1200, 800, 1, 1)).toBeLessThan(0);
});

test('records: rating is zero-sum, results and points add up, order by date', () => {
  const r = leagueRecords([
    { id: 2, home: 2, away: 3, homeGoals: 2, awayGoals: 2, date: '2026-12-10' },
    { id: 1, home: 1, away: 2, homeGoals: 3, awayGoals: 1, date: '2026-12-01' },
  ]);
  expect(r.get(1)).toMatchObject({ played: 1, won: 1, points: 3, goalsFor: 3, goalsAgainst: 1 });
  expect(r.get(2)).toMatchObject({ played: 2, lost: 1, drawn: 1, points: 1 });
  expect(r.get(3)).toMatchObject({ played: 1, drawn: 1, points: 1 });
  expect([...r.values()].reduce((s, x) => s + x.rating, 0)).toBe(ELO_START * 3);
  expect(r.get(1)!.rating).toBeGreaterThan(ELO_START);
});

test('table order: rating, then points, goal difference and name', () => {
  const row = (title: string, rating: number, points = 0, goalsFor = 0, goalsAgainst = 0) => ({ title, rating, points, goalsFor, goalsAgainst });
  const sorted = [row('Б', 1000), row('А', 1000), row('В', 1010), row('Г', 1000, 3)].sort(compareLeague).map(r => r.title);
  expect(sorted).toEqual(['В', 'Г', 'А', 'Б']);
});
