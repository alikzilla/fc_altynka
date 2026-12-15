import { addProtocolChemistry, balanceTeams, chemistryBoards, chemistryPeople, emptyChemistry, makeRng, mergeChemistry, pairSynergy, rankDuels, rankLinks, rankTrios, rosterSynergy, spread, SYNERGY_CAP, synergyKey, type GameResult, type GameState } from '../src';

let seq = 0;
const game = (pair: [number, number], score: [number, number], assists: { from: number; to: number; goals?: number }[] = []): GameResult => ({
  id: `g${++seq}`, sequence: seq, pair, score, scorers: [], firstRestTeamIndex: null, recordedAt: 1, recordedBy: 1, updatedAt: 1, updatedBy: 1,
  assists: assists.map(a => ({ scorerSignupId: a.to, assistSignupId: a.from, goals: a.goals ?? 1 })),
});
/** Три команды: 1,2,3 (+гость 90) — команда 0; 4,5,6 — команда 1; 7,8 — команда 2. signupId = userId + 100. */
const roster = [[1, 2, 3], [4, 5, 6], [7, 8]].flatMap((team, teamIndex) => team.map(userId => ({ signupId: userId + 100, userId, name: `P${userId}`, teamIndex })));
const protocol = (games: GameResult[]): GameState => ({ teamCount: 3, roster: [...roster, { signupId: 190, userId: null, name: 'Гость', teamIndex: 0 }],
  initialPair: [0, 1], currentPair: [0, 1], receipts: [], finishParticipants: null, games });
const everyone = new Set([1, 2, 3, 4, 5, 6, 7, 8]);
/** Команда 0 обыгрывает 1 и 2, 1 и 2 играют вничью; 2 отдаёт 1 дважды, 1 отдаёт 2 один раз, гость отдаёт 1. */
const night = () => protocol([
  game([0, 1], [2, 0], [{ from: 102, to: 101 }, { from: 190, to: 101 }]),
  game([0, 2], [2, 1], [{ from: 102, to: 101 }, { from: 101, to: 102 }]),
  game([1, 2], [1, 1]),
  game([0, 1], [2, 1], [{ from: 105, to: 104 }]),
]);

test('a protocol records team-mates once per match, rivals per head-to-head and passes between members only', () => {
  const counts = emptyChemistry();
  addProtocolChemistry(counts, night(), everyone);
  expect(Object.fromEntries(counts.passes)).toEqual({ '2:1': 2, '1:2': 1, '5:4': 1 });
  expect(counts.pairs.get('1:2')).toEqual({ meetings: 1, games: 3, wins: 3, draws: 0 });
  expect(counts.pairs.get('7:8')).toEqual({ meetings: 1, games: 2, wins: 0, draws: 1 });
  expect(counts.trios.get('1:2:3')).toEqual({ meetings: 1, games: 3, wins: 3, draws: 0 });
  expect(counts.trios.size).toBe(2);
  // 1 против 4: две игры команды 0 против команды 1; 4 против 7: одна ничья.
  expect(counts.duels.get('1:4')).toEqual({ meetings: 1, games: 2, wins: 2, draws: 0 });
  expect(counts.duels.get('4:7')).toEqual({ meetings: 1, games: 1, wins: 0, draws: 1 });
  expect(counts.duels.has('1:2')).toBe(false);
});

test('people outside the group never enter a combination', () => {
  const counts = emptyChemistry();
  addProtocolChemistry(counts, night(), new Set([1, 4, 5]));
  expect(Object.fromEntries(counts.passes)).toEqual({ '5:4': 1 });
  expect([...counts.pairs.keys()]).toEqual(['4:5']);
  expect(counts.trios.size).toBe(0);
  expect([...counts.duels.keys()].sort()).toEqual(['1:4', '1:5']);
});

test('links rank by goals together and put the main passer first; a single goal is not a link yet', () => {
  const counts = emptyChemistry();
  addProtocolChemistry(counts, night(), everyone);
  expect(rankLinks(counts)).toEqual([{ players: [2, 1], passes: [2, 1], together: { meetings: 1, games: 3, wins: 3, draws: 0 } }]);
});

test('trios and duels need two matches and six games; ranks follow win share', () => {
  const counts = emptyChemistry();
  addProtocolChemistry(counts, night(), everyone);
  expect(rankTrios(counts)).toEqual([]);
  expect(rankDuels(counts)).toEqual([]);
  const second = emptyChemistry();
  // Второй вечер: 4,5,6 обыгрывают 1,2,3 трижды из четырёх, одна ничья.
  addProtocolChemistry(second, protocol([game([0, 1], [0, 2]), game([0, 1], [1, 2]), game([0, 1], [0, 2]), game([0, 1], [1, 1]), game([1, 2], [2, 0])]), everyone);
  mergeChemistry(counts, second);
  expect(counts.trios.get('1:2:3')).toEqual({ meetings: 2, games: 7, wins: 3, draws: 1 });
  expect(rankTrios(counts).map(t => [t.players, t.winPercentage])).toEqual([[[4, 5, 6], 50], [[1, 2, 3], 43]]);
  // 4 против 1: 2 победы 1 в первом вечере, 3 победы 4 и ничья во втором — лидер 4.
  const duel = rankDuels(counts).find(d => d.players.includes(1) && d.players.includes(4));
  expect(duel).toEqual({ players: [4, 1], wins: [3, 2], draws: 1, meetings: 2, games: 6 });
});

test('boards list everyone shown, once', () => {
  const counts = emptyChemistry();
  addProtocolChemistry(counts, night(), everyone);
  const boards = chemistryBoards(counts);
  expect(chemistryPeople([boards, boards])).toEqual([1, 2]);
  expect(chemistryBoards(emptyChemistry())).toEqual({ links: [], trios: [], duels: [] });
});

describe('chemistry in team splitting', () => {
  /** Пара 1+2 в одной команде выигрывает всё, а порознь каждый проигрывает; 3 и 4 — обычные игроки. */
  function history() {
    const counts = emptyChemistry();
    const state = (teams: number[][], scores: [number, number][]): GameState => ({ teamCount: 2, roster: teams.flatMap((ids, teamIndex) => ids.map(userId => ({ signupId: userId, userId, name: `P${userId}`, teamIndex }))),
      initialPair: [0, 1], currentPair: [0, 1], receipts: [], finishParticipants: null, games: scores.map(score => game([0, 1], score)) });
    for (let i = 0; i < 4; i++) addProtocolChemistry(counts, state([[1, 2], [3, 4]], [[2, 0], [2, 1], [2, 0], [2, 0], [2, 1], [2, 0]]), everyone);
    for (let i = 0; i < 2; i++) addProtocolChemistry(counts, state([[1, 3], [2, 4]], [[0, 2], [1, 1], [2, 0], [0, 2]]), everyone);
    return counts;
  }

  test('a pair that wins together more than each of them usually gets a positive synergy, shrunk and capped', () => {
    const counts = history();
    expect(counts.players.get('1')).toEqual({ meetings: 6, games: 32, wins: 26, draws: 2 });
    const strong = pairSynergy(counts, 1, 2);
    expect(strong).toBeGreaterThan(0.3);
    expect(strong).toBeLessThanOrEqual(SYNERGY_CAP);
    expect(pairSynergy(counts, 2, 1)).toBe(strong);
    expect(pairSynergy(counts, 1, 4)).toBe(0);
    expect(pairSynergy(emptyChemistry(), 1, 2)).toBe(0);
    expect(rosterSynergy(counts, [2, 1, 9]).map(p => [p.a, p.b, p.games])).toEqual([[1, 2, 24]]);
  });

  test('the balancer splits a strong pair when ratings alone would keep it together', () => {
    const players = [{ id: 1, level: 6 }, { id: 2, level: 4 }, { id: 3, level: 6 }, { id: 4, level: 4 }];
    const synergy = new Map([[synergyKey(2, 1), 1]]);
    // По рейтингу 1+2 и 3+4 равны (10:10); с химией такая пара сильнее на балл.
    expect(spread([[players[0], players[1]], [players[2], players[3]]])).toBe(0);
    expect(spread([[players[0], players[1]], [players[2], players[3]]], synergy)).toBe(1);
    for (let seed = 1; seed <= 20; seed++) {
      const teams = balanceTeams(players, 2, makeRng(seed), synergy);
      expect(teams.some(t => t.includes(1) && t.includes(2))).toBe(false);
    }
  });
});
