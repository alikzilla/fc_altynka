import { weekStart } from '../src/availability';
import { popularScore, weekStreak } from '../src/engage';

test('weeks start on Monday', () => {
  expect(weekStart('2026-12-23')).toBe('2026-12-21');
  expect(weekStart('2026-12-21')).toBe('2026-12-21');
  expect(weekStart('2026-12-27')).toBe('2026-12-21');
});

test('streak counts weeks in a row; this week without a match does not break it yet', () => {
  const dates = ['2026-12-20', '2026-12-13', '2026-12-06', '2026-11-22'];
  expect(weekStreak(dates, '2026-12-23')).toBe(3);
  expect(weekStreak([...dates, '2026-12-22'], '2026-12-23')).toBe(4);
  expect(weekStreak(dates, '2026-12-30')).toBe(0);
  expect(weekStreak(['2026-12-28'], '2026-12-23')).toBe(0);
  expect(weekStreak([], '2026-12-23')).toBe(0);
});

test('popular: engagement up, age down', () => {
  expect(popularScore(10, 0, 1)).toBeGreaterThan(popularScore(1, 0, 1));
  expect(popularScore(0, 5, 1)).toBeGreaterThan(popularScore(5, 0, 1));
  expect(popularScore(10, 2, 2)).toBeGreaterThan(popularScore(10, 2, 48));
});
