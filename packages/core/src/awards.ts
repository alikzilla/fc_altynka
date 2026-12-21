import { plural } from './format';

/** Награды матча: порядок здесь — порядок шагов опроса, строк итогов и ключей в сохранённом ответе. */
export const AWARDS = ['mvp', 'forward', 'midfielder', 'defender', 'goalkeeper'] as const;
export type AwardKey = typeof AWARDS[number];
/** Столько голосов нужно лидеру, чтобы награда была присуждена. */
export const MIN_AWARD_VOTES = 2;
/**
 * MVP выбирают как «Золотой мяч»: голосующий ставит трёх игроков по местам, места дают очки.
 * Пропорции — как у первых трёх мест «Золотого мяча» (15, 12, 10): второе и третье место весят почти
 * как первое, поэтому побеждает тот, кого высоко ставят многие, а не тот, кого первым назвали двое.
 */
export const MVP_PLACE_POINTS = [15, 12, 10] as const;
export const MVP_PLACES = MVP_PLACE_POINTS.length;
/** Сколько человек в тройке итогов MVP вместе с победителями. */
export const MVP_PODIUM = 3;
export const pointsWord = (n: number): string => `${n} ${plural(n, 'очко', 'очка', 'очков')}`;

export const AWARD_LABEL: Record<AwardKey, string> = {
  mvp: 'MVP матча', forward: 'Лучший нападающий', midfielder: 'Лучший полузащитник', defender: 'Лучший защитник', goalkeeper: 'Лучший вратарь',
};
export const AWARD_SHORT_LABEL: Record<AwardKey, string> = {
  mvp: 'MVP матча', forward: 'Нападающий', midfielder: 'Полузащитник', defender: 'Защитник', goalkeeper: 'Вратарь',
};
export const AWARD_QUESTION: Record<AwardKey, string> = {
  mvp: 'Кто лучшие игроки матча? Выбери трёх по порядку.',
  forward: 'Кто опаснее всех играл в атаке?',
  midfielder: 'Кто лучше всех вёл игру в центре?',
  defender: 'Кто лучше всех сыграл в обороне?',
  goalkeeper: 'Кто лучше всех сыграл в воротах?',
};

/**
 * Выбор одного голосующего: `userId` получателя по каждой награде; пропущенной награды в объекте нет.
 * MVP — бюллетень по местам (первое — первым); один выбранный игрок хранится числом, как до бюллетеня.
 */
export type AwardPicks = Partial<Record<Exclude<AwardKey, 'mvp'>, number>> & { mvp?: number | number[] };
/** Сколько голосующих поставили игрока на это место (`place` с 1; у наград по позициям место всегда 1). */
export interface AwardTally { award: AwardKey; userId: number; votes: number; place?: number }
/**
 * Ближайший к MVP игрок, его очки и место (как в спорте: при MVP на двоих следующий — третий, полностью равные
 * делят место); сколько человек его назвали, наружу не уходит.
 */
export interface MvpContender { userId: number; points: number; place: number }
/**
 * `votes` — сколько голосующих назвали победителя; `points` — его очки за места (только у MVP);
 * `contenders` — у MVP следующие за победителями до трёх человек в тройке (равные последнему входят все).
 */
export type AwardResult = { winners: number[]; votes: number; points?: number; contenders?: MvpContender[] } | null;
export type MatchAwardResults = Record<AwardKey, AwardResult>;
export interface AwardPersonDto { userId: number; name: string; photoUrl?: string | null }
export type MatchAwardsDto = Record<AwardKey, {
  winners: AwardPersonDto[]; votes: number; points?: number;
  /** Только у MVP: ближайшие претенденты по порядку, с очками. */
  contenders?: (AwardPersonDto & { points: number; place: number })[];
} | null>;

/** Бюллетень MVP по местам; старый ответ с одним числом — это первое место. */
export const mvpBallot = (picks: AwardPicks | undefined): number[] =>
  picks?.mvp === undefined ? [] : Array.isArray(picks.mvp) ? [...picks.mvp] : [picks.mvp];
/** Все, кого голосующий назвал хоть в одной награде. */
export const pickedUserIds = (picks: AwardPicks | undefined): number[] =>
  AWARDS.flatMap(key => key === 'mvp' ? mvpBallot(picks) : picks?.[key] === undefined ? [] : [picks[key]!]);
export const placePoints = (award: AwardKey, place: number): number => award === 'mvp' ? MVP_PLACE_POINTS[place - 1] ?? 0 : 1;

export const emptyAwardCounts = (): Record<AwardKey, number> => ({ mvp: 0, forward: 0, midfielder: 0, defender: 0, goalkeeper: 0 });

/**
 * Больше всех очков (у наград по позициям очко — это голос); при равенстве, как в «Золотом мяче», — больше
 * первых мест, затем вторых, затем третьих; затем выше средняя оценка за этот матч (игрок без оценок
 * уступает игроку с оценками); при полном равенстве награду делят. Награда присуждается, только если
 * победителя назвали не меньше MIN_AWARD_VOTES голосующих. `averages` — по всем оценкам, без порога.
 */
export function awardWinners(tallies: readonly AwardTally[], averages: ReadonlyMap<number, number>): MatchAwardResults {
  const result = Object.fromEntries(AWARDS.map(award => [award, null])) as MatchAwardResults;
  for (const award of AWARDS) {
    const places = award === 'mvp' ? MVP_PLACES : 1;
    const players = new Map<number, { points: number; votes: number; byPlace: number[] }>();
    for (const t of tallies) {
      const place = t.place ?? 1;
      if (t.award !== award || place < 1 || place > places) continue;
      const p = players.get(t.userId) ?? { points: 0, votes: 0, byPlace: Array<number>(places).fill(0) };
      p.points += placePoints(award, place) * t.votes; p.votes += t.votes; p.byPlace[place - 1] += t.votes;
      players.set(t.userId, p);
    }
    const average = (userId: number) => averages.get(userId) ?? -Infinity;
    const compare = (a: number, b: number) => {
      const x = players.get(a)!, y = players.get(b)!;
      if (x.points !== y.points) return y.points - x.points;
      for (let i = 0; i < places; i++) if (x.byPlace[i] !== y.byPlace[i]) return y.byPlace[i] - x.byPlace[i];
      const ax = average(a), ay = average(b);
      return ax === ay || Math.abs(ax - ay) < 1e-9 ? 0 : ay > ax ? 1 : -1;
    };
    const ranked = [...players.keys()].sort((a, b) => compare(a, b) || a - b);
    if (!ranked.length) continue;
    const winners = ranked.filter(id => compare(id, ranked[0]) === 0);
    const leader = players.get(ranked[0])!;
    if (leader.votes < MIN_AWARD_VOTES) continue;
    if (award !== 'mvp') { result[award] = { winners, votes: leader.votes }; continue; }
    // Тройка: следующие за победителями, пока не наберётся MVP_PODIUM; кто полностью равен последнему — тоже.
    const rest = ranked.slice(winners.length), slots = Math.max(0, MVP_PODIUM - winners.length);
    const cut = rest[Math.min(slots, rest.length) - 1];
    const contenders = cut === undefined ? [] : rest.filter((id, i) => i < slots || compare(id, cut) === 0)
      .map(userId => ({ userId, points: players.get(userId)!.points, place: 1 + ranked.filter(other => compare(other, userId) < 0).length }));
    result[award] = { winners, votes: leader.votes, points: leader.points, ...contenders.length ? { contenders } : {} };
  }
  return result;
}

/**
 * Ключи в порядке AWARDS, чтобы один и тот же выбор сохранялся одной и той же строкой. Бюллетень MVP из одного
 * игрока сохраняется числом, как ответы до бюллетеня; пустой бюллетень выпадает.
 */
export function normalizeAwardPicks(picks: AwardPicks | undefined): AwardPicks | undefined {
  const out: AwardPicks = {};
  for (const award of AWARDS) {
    if (award === 'mvp') {
      const ballot = mvpBallot(picks);
      if (ballot.length) out.mvp = ballot.length === 1 ? ballot[0] : ballot;
    } else if (picks?.[award] !== undefined) out[award] = picks[award];
  }
  return Object.keys(out).length ? out : undefined;
}

/** Сколько мест в полном бюллетене: три, а если кандидатов (кроме голосующего) меньше — все они. */
export const mvpBallotSize = (candidates: number): number => Math.max(0, Math.min(MVP_PLACES, candidates));

/** Вопрос шага MVP под число мест в бюллетене. */
export const mvpQuestion = (size: number): string =>
  size >= MVP_PLACES ? AWARD_QUESTION.mvp : size === 2 ? 'Кто лучшие игроки матча? Расставь обоих по местам.' : 'Кто лучший игрок матча?';

/**
 * Бюллетень MVP допустим, если он пропущен или полный: ровно `mvpBallotSize(candidates)` разных игроков.
 * Сохранённые раньше неполные бюллетени эта проверка не трогает: она только для новых ответов.
 */
export const validMvpBallot = (picks: AwardPicks | undefined, candidates: number): boolean => {
  const ballot = mvpBallot(picks);
  return picks?.mvp === undefined || (ballot.length > 0 && ballot.length === mvpBallotSize(candidates) && new Set(ballot).size === ballot.length);
};
