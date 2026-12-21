import type { GameState } from './games';

/**
 * «Химия» между игроками: кто кому отдаёт голевые пасы, какие тройки в одной команде чаще выигрывают
 * и кто против кого. Всё считается по сохранённым протоколам матчей: составы внутри матча не меняются,
 * поэтому игрок играет каждую короткую игру своей команды. Гости и не участники группы не входят ни в одно сочетание.
 */

/** Итог коротких игр одного сочетания; `meetings` — матчи, где оно сыграло хотя бы одну игру. */
export interface ChemistryRecord { meetings: number; games: number; wins: number; draws: number }
/** Пас за матч, внутри набора сумма по всем матчам: `from` отдал, `to` забил. */
export interface ChemistryPass { from: number; to: number; goals: number }

/** Сырые счётчики; ключи — id людей через «:», по возрастанию (у пасов — отдал:забил). */
export interface ChemistryCounts {
  passes: Map<string, number>;
  /** Двое в одной команде. */
  pairs: Map<string, ChemistryRecord>;
  /** Трое в одной команде. */
  trios: Map<string, ChemistryRecord>;
  /** Двое в разных командах; итог записан за меньшего id. */
  duels: Map<string, ChemistryRecord>;
  /** Итог каждого игрока в своей команде: база, с которой сравнивается пара. */
  players: Map<string, ChemistryRecord>;
}

/** Связка двух игроков по голевым пасам между ними и их итог в одной команде. */
export interface ChemistryLinkDto {
  /** Первым стоит тот, кто чаще отдаёт; при равенстве — меньший id. */
  players: [number, number];
  /** Голы с пасом первого второму и второго первому. */
  passes: [number, number];
  together: ChemistryRecord;
}
export interface ChemistryTrioDto { players: [number, number, number]; record: ChemistryRecord; winPercentage: number }
export interface ChemistryDuelDto {
  /** Первым стоит тот, кто чаще выигрывал; при равенстве — меньший id. */
  players: [number, number];
  /** Победы первого, победы второго, ничьи. */
  wins: [number, number]; draws: number; meetings: number; games: number;
}
export interface ChemistryBoardsDto { links: ChemistryLinkDto[]; trios: ChemistryTrioDto[]; duels: ChemistryDuelDto[] }
export interface ChemistryPersonDto { userId: number; displayName: string; photoUrl: string | null }
/** Доски по каждой группе смотрящего и по всем вместе; люди — один справочник на все доски. */
export interface ChemistryDto {
  people: ChemistryPersonDto[];
  all: ChemistryBoardsDto;
  groups: { community: { id: number; title: string }; boards: ChemistryBoardsDto }[];
}

/** Сколько строк в каждой доске. */
export const CHEMISTRY_LIMIT = 10;
/** Связка видна от двух голов вместе: один гол — случайность. */
export const CHEMISTRY_MIN_LINK_GOALS = 2;
/**
 * Тройка и дуэль видны от двух матчей и шести коротких игр: за один вечер одна команда может просто
 * оказаться сильнее, и тогда «лучшей тройкой» станет любая тройка из неё.
 */
export const CHEMISTRY_MIN_MEETINGS = 2;
export const CHEMISTRY_MIN_GAMES = 6;

export function emptyChemistry(): ChemistryCounts {
  return { passes: new Map(), pairs: new Map(), trios: new Map(), duels: new Map(), players: new Map() };
}

const key = (ids: readonly number[]) => ids.join(':');
const sorted = (ids: readonly number[]) => [...ids].sort((a, b) => a - b);

function addRecord(map: Map<string, ChemistryRecord>, k: string, games: number, wins: number, draws: number) {
  if (!games) return;
  const row = map.get(k) ?? { meetings: 0, games: 0, wins: 0, draws: 0 };
  row.meetings++; row.games += games; row.wins += wins; row.draws += draws;
  map.set(k, row);
}

/**
 * Добавляет один протокол. `members` — кого считать: обычно действующие участники группы матча.
 * Итог команды в матче один на всех её игроков, поэтому пары и тройки считаются по командам, а не по играм.
 */
export function addProtocolChemistry(counts: ChemistryCounts, state: GameState, members: ReadonlySet<number>): void {
  const userOf = new Map<number, number>();
  const teams: number[][] = Array.from({ length: state.teamCount }, () => []);
  for (const p of state.roster) if (p.userId !== null && members.has(p.userId) && teams[p.teamIndex]) {
    userOf.set(p.signupId, p.userId);
    teams[p.teamIndex].push(p.userId);
  }
  const team = teams.map(() => ({ games: 0, wins: 0, draws: 0 }));
  /** head[t][u]: игры t против u, победы t, ничьи. */
  const head = teams.map(() => teams.map(() => ({ games: 0, wins: 0, draws: 0 })));
  for (const game of state.games) {
    for (const side of [0, 1] as const) {
      const t = game.pair[side], u = game.pair[1 - side];
      if (!team[t] || !team[u]) continue;
      const diff = game.score[side] - game.score[1 - side];
      for (const row of [team[t], head[t][u]]) { row.games++; if (diff > 0) row.wins++; else if (diff === 0) row.draws++; }
    }
    for (const pass of game.assists ?? []) {
      const from = userOf.get(pass.assistSignupId), to = userOf.get(pass.scorerSignupId);
      if (from === undefined || to === undefined || from === to || pass.goals <= 0) continue;
      const k = key([from, to]);
      counts.passes.set(k, (counts.passes.get(k) ?? 0) + pass.goals);
    }
  }
  teams.forEach((ids, t) => {
    const people = sorted([...new Set(ids)]);
    const { games, wins, draws } = team[t];
    for (const id of people) addRecord(counts.players, String(id), games, wins, draws);
    for (let i = 0; i < people.length; i++) for (let j = i + 1; j < people.length; j++) {
      addRecord(counts.pairs, key([people[i], people[j]]), games, wins, draws);
      for (let k = j + 1; k < people.length; k++) addRecord(counts.trios, key([people[i], people[j], people[k]]), games, wins, draws);
    }
  });
  for (let t = 0; t < teams.length; t++) for (let u = 0; u < teams.length; u++) {
    const h = head[t][u];
    if (t === u || !h.games) continue;
    for (const a of new Set(teams[t])) for (const b of new Set(teams[u])) {
      // Каждую встречу двух команд записываем один раз, за меньшего id.
      if (a < b) addRecord(counts.duels, key([a, b]), h.games, h.wins, h.draws);
    }
  }
}

export function mergeChemistry(target: ChemistryCounts, source: ChemistryCounts): ChemistryCounts {
  for (const [k, n] of source.passes) target.passes.set(k, (target.passes.get(k) ?? 0) + n);
  for (const name of ['pairs', 'trios', 'duels', 'players'] as const) for (const [k, r] of source[name]) {
    const row = target[name].get(k) ?? { meetings: 0, games: 0, wins: 0, draws: 0 };
    target[name].set(k, { meetings: row.meetings + r.meetings, games: row.games + r.games, wins: row.wins + r.wins, draws: row.draws + r.draws });
  }
  return target;
}

const ids = (k: string) => k.split(':').map(Number);
const percent = (r: ChemistryRecord) => Math.round(r.wins / r.games * 100);
const enough = (r: ChemistryRecord) => r.meetings >= CHEMISTRY_MIN_MEETINGS && r.games >= CHEMISTRY_MIN_GAMES;
const byIds = (a: readonly number[], b: readonly number[]) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };

/** Связки по числу голов с пасом друг другу; при равенстве — больше побед вместе, затем id. */
export function rankLinks(counts: ChemistryCounts, limit = CHEMISTRY_LIMIT): ChemistryLinkDto[] {
  const totals = new Map<string, [number, number]>();
  for (const [k, n] of counts.passes) {
    const [from, to] = ids(k);
    const pair = sorted([from, to]), pk = key(pair);
    const row = totals.get(pk) ?? [0, 0];
    row[from === pair[0] ? 0 : 1] += n;
    totals.set(pk, row);
  }
  const rows = [...totals].flatMap(([pk, passes]): ChemistryLinkDto[] => {
    if (passes[0] + passes[1] < CHEMISTRY_MIN_LINK_GOALS) return [];
    const [a, b] = ids(pk);
    const together = counts.pairs.get(pk) ?? { meetings: 0, games: 0, wins: 0, draws: 0 };
    return [passes[1] > passes[0] ? { players: [b, a], passes: [passes[1], passes[0]], together } : { players: [a, b], passes, together }];
  });
  const total = (r: ChemistryLinkDto) => r.passes[0] + r.passes[1];
  return rows.sort((x, y) => total(y) - total(x) || y.together.wins - x.together.wins
    || byIds(sorted(x.players), sorted(y.players))).slice(0, limit);
}

/** Тройки по проценту побед; при равенстве — больше игр, больше ничьих, затем id. */
export function rankTrios(counts: ChemistryCounts, limit = CHEMISTRY_LIMIT): ChemistryTrioDto[] {
  return [...counts.trios].filter(([, r]) => enough(r))
    .map(([k, record]) => ({ players: ids(k) as [number, number, number], record, winPercentage: percent(record) }))
    .sort((x, y) => y.record.wins * x.record.games - x.record.wins * y.record.games || y.record.games - x.record.games
      || y.record.draws - x.record.draws || byIds(x.players, y.players))
    .slice(0, limit);
}

/** Дуэли по доле побед лидера во всех играх; при равенстве — больше игр, затем id. */
export function rankDuels(counts: ChemistryCounts, limit = CHEMISTRY_LIMIT): ChemistryDuelDto[] {
  return [...counts.duels].filter(([, r]) => enough(r)).map(([k, r]): ChemistryDuelDto => {
    const [a, b] = ids(k);
    const lost = r.games - r.wins - r.draws;
    return lost > r.wins
      ? { players: [b, a], wins: [lost, r.wins], draws: r.draws, meetings: r.meetings, games: r.games }
      : { players: [a, b], wins: [r.wins, lost], draws: r.draws, meetings: r.meetings, games: r.games };
  }).sort((x, y) => y.wins[0] * x.games - x.wins[0] * y.games || y.wins[0] - y.wins[1] - (x.wins[0] - x.wins[1])
    || y.games - x.games || byIds(sorted(x.players), sorted(y.players))).slice(0, limit);
}

export function chemistryBoards(counts: ChemistryCounts, limit = CHEMISTRY_LIMIT): ChemistryBoardsDto {
  return { links: rankLinks(counts, limit), trios: rankTrios(counts, limit), duels: rankDuels(counts, limit) };
}

/** Все люди, которые попали хотя бы в одну доску. */
export function chemistryPeople(boards: readonly ChemistryBoardsDto[]): number[] {
  const set = new Set<number>();
  for (const b of boards) for (const row of [...b.links, ...b.trios, ...b.duels]) for (const id of row.players) set.add(id);
  return [...set].sort((a, b) => a - b);
}

/*
 * Химия в составах. Сила команды = сумма рейтингов + синергия каждой пары внутри неё. Синергия пары — насколько
 * вместе они набирают больше результата (победа 1, ничья ½), чем в среднем каждый из них в любой команде,
 * переведённое в баллы рейтинга. Пара с малым числом игр вместе притянута к нулю: пока игр мало, решает рейтинг.
 */

/** Сколько игр вместе дают половину веса: 12 игр — примерно один-два вечера. */
export const SYNERGY_PRIOR_GAMES = 12;
/** Баллов рейтинга за всю шкалу доли результата: +10% результата вместе ≈ +0,4 балла команде. */
export const SYNERGY_SCALE = 4;
/** Одна пара не сдвигает команду больше чем на балл в любую сторону. */
export const SYNERGY_CAP = 1;

const share = (r: ChemistryRecord) => (r.wins + r.draws / 2) / r.games;

/** Синергия пары в баллах рейтинга; 0, если вместе не играли. */
export function pairSynergy(counts: ChemistryCounts, a: number, b: number): number {
  const together = counts.pairs.get(key(sorted([a, b])));
  const ra = counts.players.get(String(a)), rb = counts.players.get(String(b));
  if (!together?.games || !ra?.games || !rb?.games) return 0;
  const excess = share(together) - (share(ra) + share(rb)) / 2;
  const value = excess * SYNERGY_SCALE * together.games / (together.games + SYNERGY_PRIOR_GAMES);
  return Math.max(-SYNERGY_CAP, Math.min(SYNERGY_CAP, Math.round(value * 100) / 100));
}

/** Пара для составов: id людей, синергия и на скольких играх она основана. */
export interface SynergyPairDto { a: number; b: number; value: number; games: number }

/** Химия пар записавшихся на матч для редактора составов; `a` и `b` — id записей (signupId). */
export interface TeamChemistryDto { pairs: SynergyPairDto[] }

/** Синергии всех пар из списка людей, кроме нулевых. */
export function rosterSynergy(counts: ChemistryCounts, userIds: readonly number[]): SynergyPairDto[] {
  const people = sorted([...new Set(userIds)]);
  const out: SynergyPairDto[] = [];
  for (let i = 0; i < people.length; i++) for (let j = i + 1; j < people.length; j++) {
    const value = pairSynergy(counts, people[i], people[j]);
    if (value) out.push({ a: people[i], b: people[j], value, games: counts.pairs.get(key([people[i], people[j]]))!.games });
  }
  return out;
}
