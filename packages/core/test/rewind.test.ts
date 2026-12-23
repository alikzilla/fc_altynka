import { buildRewind, rewindArchetype, rewindYearAllowed, rewindYearAt, emptyAwardCounts, type GameResult, type GameState, type RewindInput, type RewindPerson } from '../src';

let seq = 0;
/** Счёт со стороны первой команды пары; голы и пасы — по signupId (userId + 100). */
const game = (pair: [number, number], score: [number, number], scorers: Record<number, number> = {}, assists: { from: number; to: number }[] = []): GameResult => ({
  id: `g${++seq}`, sequence: seq, pair, score, firstRestTeamIndex: null, recordedAt: 1, recordedBy: 1, updatedAt: 1, updatedBy: 1,
  scorers: Object.entries(scorers).map(([id, goals]) => ({ signupId: Number(id) + 100, goals })),
  assists: assists.map(a => ({ scorerSignupId: a.to + 100, assistSignupId: a.from + 100, goals: 1 })),
});
/** Команда 0: 1, 2, 3 и гость; команда 1: 4, 5, 6. */
const roster = [[1, 2, 3], [4, 5, 6]].flatMap((team, teamIndex) => team.map(userId => ({ signupId: userId + 100, userId, name: `P${userId}`, teamIndex })));
const protocol = (games: GameResult[]): GameState => ({ teamCount: 2, roster: [...roster, { signupId: 190, userId: null, name: 'Гость', teamIndex: 0 }],
  initialPair: [0, 1], currentPair: [0, 1], receipts: [], finishParticipants: null, games });
const people = new Map<number, RewindPerson>([1, 2, 3, 4, 5, 6].map(id => [id, { userId: id, displayName: `P${id}`, photoUrl: null }]));

const win = () => protocol([game([0, 1], [2, 0], { 1: 2 }, [{ from: 2, to: 1 }, { from: 2, to: 1 }]), game([0, 1], [2, 1], { 1: 1, 3: 1, 4: 1 }, [{ from: 1, to: 3 }])]);
const loss = () => protocol([game([0, 1], [0, 2], { 4: 2 }), game([0, 1], [1, 2], { 1: 1, 4: 2 })]);

function input(overrides: Partial<RewindInput> = {}): RewindInput {
  const meetings = [
    { eventId: 1, communityId: 7, date: '2025-11-01', place: 'Арена', state: win(), score: 9 },
    { eventId: 2, communityId: 7, date: '2026-03-04', place: 'Арена', state: win(), score: 7.5 },
    { eventId: 3, communityId: 7, date: '2026-03-11', place: 'Арена', state: loss(), score: null },
    { eventId: 4, communityId: 7, date: '2026-10-10', place: 'Спартак', state: win(), score: 8.5 },
  ];
  return {
    year: 2026, userId: 1, meetings, people,
    awards: [{ date: '2025-11-01', award: 'mvp' }, { date: '2026-10-10', award: 'mvp' }],
    groups: [{ community: { id: 7, title: 'Алтынка' }, members: new Set([1, 2, 3, 4, 5, 6]), protocols: meetings.map(m => ({ date: m.date, state: m.state })) }],
    ...overrides,
  };
}

test('only the chosen year is counted, with months, weekday, venue, first and best meeting', () => {
  const r = buildRewind(input());
  expect(r).toMatchObject({ year: 2026, meetings: 3, games: 6, goals: 7, assists: 2, wins: 4, losses: 2, draws: 0, winPercentage: 67, hatTricks: 2 });
  expect(r.months[2]).toBe(2);
  expect(r.months[9]).toBe(1);
  expect(r.busiestMonth).toBe(2);
  // 4 и 11 марта 2026 — среды.
  expect(r.favoriteWeekday).toBe(2);
  expect(r.favoriteVenue).toEqual({ name: 'Арена', meetings: 2 });
  expect(r.firstMeeting).toMatchObject({ eventId: 2, date: '2026-03-04', goals: 3, assists: 1 });
  expect(r.bestMeeting?.eventId).toBe(2);
  expect(r.awards.mvp).toBe(1);
});

test('unbeaten run, scores, teammates, passes and the rival', () => {
  const r = buildRewind(input());
  // В/В, П/П, В/В — серия две игры.
  expect(r.unbeatenRun).toBe(2);
  expect(r.bestScore).toEqual({ eventId: 4, date: '2026-10-10', score: 8.5 });
  expect(r.averageScore).toBe(8);
  expect(r.teammates.map(t => [t.person.userId, t.games, t.wins])).toEqual([[2, 6, 4], [3, 6, 4]]);
  expect(r.assistedBy).toEqual({ person: people.get(2), goals: 4 });
  expect(r.assistedTo).toEqual({ person: people.get(3), goals: 2 });
  // Против 4, 5, 6 игрок выиграл 4 и проиграл 2 — соперника, который его обыгрывает, нет.
  expect(r.rival).toBeNull();
  const rival = buildRewind(input({ userId: 4 })).rival;
  expect(rival).toMatchObject({ person: people.get(1), games: 6, wins: 2, losses: 4 });
});

test('places, percent and achievements unlocked during the year', () => {
  const r = buildRewind(input());
  expect(r.peers).toBe(6);
  expect(r.goalsPlace).toBe(1);
  // Все шестеро сыграли по три встречи: опередить некого.
  expect(r.aheadOfPercent).toBeNull();
  const veteran = r.achievements.find(a => a.id === 'veteran');
  // Одна встреча до года (дерево), четыре после — дерево остаётся, бронза с пяти.
  expect(veteran).toBeUndefined();
  expect(r.achievements.find(a => a.id === 'hat-trick')).toMatchObject({ tier: 'bronze', levels: 1 });
  expect(r.groups).toEqual([{ community: { id: 7, title: 'Алтынка' }, meetings: 3, goals: 15,
    topScorer: { person: people.get(1), goals: 7 } }]);
});

test('a year without matches is empty and keeps the default label', () => {
  const r = buildRewind(input({ year: 2024 }));
  expect(r).toMatchObject({ meetings: 0, goals: 0, firstMeeting: null, bestMeeting: null, busiestMonth: null, archetype: 'heart', teammates: [] });
});

test('archetypes follow their order', () => {
  const awards = emptyAwardCounts();
  expect(rewindArchetype(10, 25, 3, 30, 50, { ...awards, mvp: 3 }, null)).toBe('star');
  expect(rewindArchetype(10, 25, 3, 30, 50, awards, null)).toBe('sniper');
  expect(rewindArchetype(10, 4, 12, 30, 50, awards, null)).toBe('playmaker');
  expect(rewindArchetype(10, 4, 2, 30, 60, awards, null)).toBe('winner');
  expect(rewindArchetype(12, 4, 2, 30, 40, awards, 80)).toBe('ironman');
  expect(rewindArchetype(5, 1, 0, 10, 40, { ...awards, goalkeeper: 3 }, null)).toBe('wall');
  expect(rewindArchetype(5, 1, 0, 10, 40, awards, null)).toBe('heart');
});

test('the home banner shows December and January, by Almaty time', () => {
  expect(rewindYearAt(Date.parse('2026-12-01T00:00:00+05:00'))).toBe(2026);
  expect(rewindYearAt(Date.parse('2027-01-31T23:00:00+05:00'))).toBe(2026);
  expect(rewindYearAt(Date.parse('2027-02-01T00:30:00+05:00'))).toBeNull();
  expect(rewindYearAt(Date.parse('2026-11-30T18:59:00Z'))).toBeNull();
  expect(rewindYearAt(Date.parse('2026-11-30T19:01:00Z'))).toBe(2026);
  const now = Date.parse('2026-12-23T12:00:00Z');
  expect(rewindYearAllowed(2026, now)).toBe(true);
  expect(rewindYearAllowed(2027, now)).toBe(false);
  expect(rewindYearAllowed(2023, now)).toBe(false);
});
