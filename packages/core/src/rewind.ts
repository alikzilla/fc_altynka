import { emptyAwardCounts, type AwardKey } from './awards';
import { playerAchievements, type AchievementId, type AchievementTier } from './achievements';
import type { GameState } from './games';
import { aggregatePlayerStatistics, summarizePlayerProtocol, type PlayerProtocolSummary } from './playerStatistics';
import { TIME_ZONE } from './format';

/**
 * «Ревайнд» — личные итоги футбольного года в духе Spotify Wrapped и YouTube Recap: сторис из карточек
 * по сохранённым протоколам матчей. Считается при чтении, ничего нового не хранится.
 */

/** Итоги года открываются 1 декабря и остаются на главной до конца января следующего года. */
export const REWIND_OPENS_MONTH = 12;
export const REWIND_CLOSES_MONTH = 1;
/** Процент «больше, чем у N% игроков» показывается только среди хотя бы стольких игроков. */
export const REWIND_MIN_PEERS = 5;
/** Соперник года — от стольких коротких игр друг против друга. */
export const REWIND_MIN_RIVAL_GAMES = 4;
/** Сколько партнёров по команде показывает карточка. */
export const REWIND_TEAMMATES = 3;

/** За какой год показывать итоги на главной в этот момент; null вне окна. */
export function rewindYearAt(now: number): number | null {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: 'numeric' }).formatToParts(new Date(now));
  const year = Number(parts.find(p => p.type === 'year')!.value);
  const month = Number(parts.find(p => p.type === 'month')!.value);
  if (month === REWIND_OPENS_MONTH) return year;
  if (month <= REWIND_CLOSES_MONTH) return year - 1;
  return null;
}

/** Итоги можно открыть за любой прошедший год и за текущий; будущий год — нет. */
export function rewindYearAllowed(year: number, now: number): boolean {
  const current = Number(new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric' }).format(new Date(now)));
  return Number.isInteger(year) && year >= 2024 && year <= current;
}

export interface RewindPerson { userId: number; displayName: string; photoUrl: string | null }

/** Ярлык года, как «тип слушателя» у Spotify и «тип зрителя» у YouTube. */
export const REWIND_ARCHETYPES = ['star', 'sniper', 'playmaker', 'winner', 'ironman', 'wall', 'heart'] as const;
export type RewindArchetype = typeof REWIND_ARCHETYPES[number];
/** Тексты без рода: «ты сыграл/сыграла» не пишем, пол игрока неизвестен. */
export const REWIND_ARCHETYPE: Record<RewindArchetype, { title: string; text: string }> = {
  star: { title: 'Звезда вечера', text: 'Партнёры снова и снова отдавали тебе голос за MVP.' },
  sniper: { title: 'Снайпер', text: 'Голы почти в каждой встрече: тебе хватало полумомента.' },
  playmaker: { title: 'Диспетчер', text: 'Голевых передач больше, чем голов. Атака строилась через тебя.' },
  winner: { title: 'Победитель', text: 'Твоя команда выигрывала заметно чаще, чем проигрывала.' },
  ironman: { title: 'Мотор команды', text: 'Почти ни одного пропущенного сбора: на тебя можно рассчитывать всегда.' },
  wall: { title: 'Стена', text: 'Партнёры отмечали твою игру в обороне и в воротах.' },
  heart: { title: 'Душа команды', text: 'Футбол ради игры и людей вокруг. Это и есть главное.' },
};

export interface RewindMeeting {
  eventId: number; date: string; place: string | null;
  goals: number; assists: number; games: number; wins: number;
}
export interface RewindTeammate { person: RewindPerson; games: number; wins: number }
export interface RewindPartner { person: RewindPerson; goals: number }
export interface RewindRival { person: RewindPerson; games: number; wins: number; draws: number; losses: number }
export interface RewindAchievement { id: AchievementId; title: string; tier: AchievementTier; levels: number }
export interface RewindGroup {
  community: { id: number; title: string };
  meetings: number; goals: number;
  topScorer: { person: RewindPerson; goals: number } | null;
}

/** Выпуск итогов года — видит только владелец приложения. */
export interface RewindReleaseDto {
  year: number;
  /** Когда нажата «Опубликовать рекап»; null — итоги пока видит только владелец. */
  publishedAt: number | null;
  /** Сколько игроков получат (или получили) сообщение бота. */
  recipients: number;
  /** В чаты скольких групп уйдёт пост о выходе итогов. */
  groups: number;
  sent: number;
  done: boolean;
}

export interface RewindDto {
  year: number;
  meetings: number; games: number; goals: number; assists: number; assistsTracked: boolean;
  wins: number; draws: number; losses: number; winPercentage: number | null; hatTricks: number;
  /** Встречи по месяцам, январь — 0. */
  months: number[];
  busiestMonth: number | null;
  /** День недели большинства встреч, понедельник — 0. */
  favoriteWeekday: number | null;
  favoriteVenue: { name: string; meetings: number } | null;
  firstMeeting: RewindMeeting | null;
  /** Больше всего гол+пас, затем побед. */
  bestMeeting: RewindMeeting | null;
  /** Самая длинная серия коротких игр подряд без поражения. */
  unbeatenRun: number;
  /** Опубликованные оценки партнёров за матч. */
  bestScore: { eventId: number; date: string; score: number } | null;
  averageScore: number | null;
  awards: Record<AwardKey, number>;
  teammates: RewindTeammate[];
  /** Кто чаще всех отдавал тебе голевые. */
  assistedBy: RewindPartner | null;
  /** Кому ты чаще всех отдавал голевые. */
  assistedTo: RewindPartner | null;
  /** Соперник, которому ты чаще всего проигрывал. */
  rival: RewindRival | null;
  /** «Ты сыграл больше встреч, чем N% игроков твоих групп»; null — мало игроков или нечем хвастаться. */
  aheadOfPercent: number | null;
  /** Место по голам среди игроков твоих групп за год; null без голов. */
  goalsPlace: number | null;
  peers: number;
  archetype: RewindArchetype;
  achievements: RewindAchievement[];
  groups: RewindGroup[];
}

export interface RewindMeetingInput {
  eventId: number; communityId: number; date: string; place: string | null; state: GameState;
  /** Опубликованная оценка за матч, если голосование закрыто и голосов хватило. */
  score: number | null;
}
export interface RewindInput {
  year: number; userId: number;
  /** Все встречи игрока за всё время: прошлые годы нужны, чтобы понять, какие достижения открыты в этом. */
  meetings: RewindMeetingInput[];
  /** Награды игрока по закрытым голосованиям, с датой матча. */
  awards: { date: string; award: AwardKey }[];
  /** Протоколы групп игрока за год: для процентов, мест и итогов группы. */
  groups: { community: { id: number; title: string }; members: Set<number>; protocols: { date: string; state: GameState }[] }[];
  people: Map<number, RewindPerson>;
}

const inYear = (date: string, year: number) => date.startsWith(`${year}-`);
const weekday = (date: string) => (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
const argmax = (values: number[]) => values.some(v => v > 0) ? values.indexOf(Math.max(...values)) : null;
const bump = <K>(map: Map<K, number>, key: K, by = 1) => map.set(key, (map.get(key) ?? 0) + by);

function awardsUntil(awards: RewindInput['awards'], until: string): Record<AwardKey, number> {
  const counts = emptyAwardCounts();
  for (const a of awards) if (a.date < until) counts[a.award]++;
  return counts;
}

/** Тот, у кого счётчик больше; при равенстве — меньший id, чтобы итог не зависел от порядка. */
function topEntry(map: Map<number, number>): [number, number] | null {
  let best: [number, number] | null = null;
  for (const [id, n] of map) if (n > 0 && (!best || n > best[1] || (n === best[1] && id < best[0]))) best = [id, n];
  return best;
}

export function buildRewind(input: RewindInput): RewindDto {
  const { year, userId, people } = input;
  const yearStart = `${year}-01-01`;
  const nextStart = `${year + 1}-01-01`;
  const sorted = [...input.meetings].sort((a, b) => a.date.localeCompare(b.date) || a.eventId - b.eventId);
  const played = sorted.map(m => ({ m, s: summarizePlayerProtocol(m.state, userId) })).filter(r => r.s.games > 0);
  const ofYear = played.filter(r => inYear(r.m.date, year));

  const yearAwards = input.awards.filter(a => inYear(a.date, year));
  const awards = emptyAwardCounts();
  for (const a of yearAwards) awards[a.award]++;
  const stats = aggregatePlayerStatistics(ofYear.map(r => r.s), awards);

  const months = Array.from({ length: 12 }, () => 0);
  const weekdays = Array.from({ length: 7 }, () => 0);
  const venues = new Map<string, number>();
  for (const { m } of ofYear) {
    months[Number(m.date.slice(5, 7)) - 1]++;
    weekdays[weekday(m.date)]++;
    const place = m.place?.trim();
    if (place) bump(venues, place);
  }
  let favoriteVenue: RewindDto['favoriteVenue'] = null;
  for (const [name, n] of venues) if (!favoriteVenue || n > favoriteVenue.meetings) favoriteVenue = { name, meetings: n };

  const meetingOf = (m: RewindMeetingInput, s: PlayerProtocolSummary): RewindMeeting =>
    ({ eventId: m.eventId, date: m.date, place: m.place, goals: s.goals, assists: s.assists, games: s.games, wins: s.wins });
  const best = ofYear.reduce<typeof ofYear[number] | null>((top, r) => {
    if (!top) return r;
    const a = r.s.goals + r.s.assists, b = top.s.goals + top.s.assists;
    return a > b || (a === b && r.s.wins > top.s.wins) ? r : top;
  }, null);

  let unbeatenRun = 0, run = 0;
  for (const { s } of ofYear) for (const g of [...s.results].sort((a, b) => a.sequence - b.sequence)) {
    run = g.outcome === 'loss' ? 0 : run + 1;
    unbeatenRun = Math.max(unbeatenRun, run);
  }

  const scored = ofYear.filter(r => r.m.score !== null);
  const bestScored = scored.reduce<typeof scored[number] | null>((top, r) => !top || r.m.score! > top.m.score! ? r : top, null);
  const averageScore = scored.length ? Math.round(scored.reduce((n, r) => n + r.m.score!, 0) / scored.length * 10) / 10 : null;

  // Партнёры, пасы и соперники — по составам своих встреч года.
  const together = new Map<number, number>(), togetherWins = new Map<number, number>();
  const assistedBy = new Map<number, number>(), assistedTo = new Map<number, number>();
  const rivalGames = new Map<number, [number, number, number]>();
  for (const { m } of ofYear) {
    const me = m.state.roster.find(p => p.userId === userId);
    if (!me) continue;
    const userOf = new Map(m.state.roster.map(p => [p.signupId, p.userId]));
    for (const game of m.state.games) {
      const side = game.pair.indexOf(me.teamIndex);
      if (side < 0) continue;
      const diff = game.score[side] - game.score[1 - side];
      const opponent = game.pair[1 - side];
      for (const p of m.state.roster) {
        if (p.userId === null || p.userId === userId || !people.has(p.userId)) continue;
        if (p.teamIndex === me.teamIndex) {
          bump(together, p.userId);
          if (diff > 0) bump(togetherWins, p.userId);
        } else if (p.teamIndex === opponent) {
          const r = rivalGames.get(p.userId) ?? [0, 0, 0];
          r[diff > 0 ? 0 : diff < 0 ? 2 : 1]++;
          rivalGames.set(p.userId, r);
        }
      }
      for (const a of game.assists ?? []) {
        const scorer = userOf.get(a.scorerSignupId), helper = userOf.get(a.assistSignupId);
        if (scorer === userId && helper != null && helper !== userId && people.has(helper)) bump(assistedBy, helper, a.goals);
        if (helper === userId && scorer != null && scorer !== userId && people.has(scorer)) bump(assistedTo, scorer, a.goals);
      }
    }
  }
  const teammates = [...together].sort((a, b) => b[1] - a[1] || (togetherWins.get(b[0]) ?? 0) - (togetherWins.get(a[0]) ?? 0) || a[0] - b[0])
    .slice(0, REWIND_TEAMMATES).map(([id, games]) => ({ person: people.get(id)!, games, wins: togetherWins.get(id) ?? 0 }));
  const partner = (map: Map<number, number>) => { const top = topEntry(map); return top ? { person: people.get(top[0])!, goals: top[1] } : null; };
  let rival: RewindRival | null = null;
  for (const [id, [wins, draws, losses]] of rivalGames) {
    const games = wins + draws + losses;
    if (games < REWIND_MIN_RIVAL_GAMES || losses <= wins) continue;
    if (!rival || losses - wins > rival.losses - rival.wins || (losses - wins === rival.losses - rival.wins && games > rival.games))
      rival = { person: people.get(id)!, games, wins, draws, losses };
  }

  // Группы: сколько встреч и голов за год, лучший бомбардир; по всем группам — проценты и места.
  const peerMeetings = new Map<number, number>(), peerGoals = new Map<number, number>();
  const groups: RewindGroup[] = input.groups.map(({ community, members, protocols }) => {
    const goals = new Map<number, number>();
    let meetings = 0, total = 0;
    for (const p of protocols) {
      if (!inYear(p.date, year) || !p.state.games.length) continue;
      meetings++;
      for (const g of p.state.games) total += g.score[0] + g.score[1];
      for (const person of p.state.roster) {
        if (person.userId === null || !members.has(person.userId)) continue;
        const s = summarizePlayerProtocol(p.state, person.userId);
        if (!s.games) continue;
        bump(goals, person.userId, s.goals);
        bump(peerGoals, person.userId, s.goals);
        bump(peerMeetings, person.userId);
      }
    }
    const top = topEntry(goals);
    return { community, meetings, goals: total,
      topScorer: top && people.has(top[0]) ? { person: people.get(top[0])!, goals: top[1] } : null };
  });
  peerMeetings.set(userId, stats.meetings);
  peerGoals.set(userId, stats.goals);
  const peers = peerMeetings.size;
  const behind = [...peerMeetings.values()].filter(n => n < stats.meetings).length;
  const ahead = peers >= REWIND_MIN_PEERS && stats.meetings ? Math.round(behind / (peers - 1) * 100) : null;
  const goalsPlace = stats.goals ? [...peerGoals.values()].filter(n => n > stats.goals).length + 1 : null;

  // Достижения: уровни на конец года против уровней на его начало.
  const before = playerAchievements(aggregatePlayerStatistics(played.filter(r => r.m.date < yearStart).map(r => r.s), awardsUntil(input.awards, yearStart)));
  const after = playerAchievements(aggregatePlayerStatistics(played.filter(r => r.m.date < nextStart).map(r => r.s), awardsUntil(input.awards, nextStart)));
  const achievements = after.flatMap((a, i) => a.level > before[i].level && a.tier
    ? [{ id: a.id, title: a.title, tier: a.tier, levels: a.level - before[i].level }] : []);

  const busiestMonth = argmax(months);
  return {
    year, meetings: stats.meetings, games: stats.games, goals: stats.goals, assists: stats.assists, assistsTracked: stats.assistsTracked,
    wins: stats.wins, draws: stats.draws, losses: stats.losses, winPercentage: stats.winPercentage, hatTricks: stats.hatTricks,
    months, busiestMonth, favoriteWeekday: argmax(weekdays), favoriteVenue,
    firstMeeting: ofYear[0] ? meetingOf(ofYear[0].m, ofYear[0].s) : null,
    bestMeeting: best ? meetingOf(best.m, best.s) : null,
    unbeatenRun,
    bestScore: bestScored ? { eventId: bestScored.m.eventId, date: bestScored.m.date, score: bestScored.m.score! } : null,
    averageScore, awards,
    teammates, assistedBy: partner(assistedBy), assistedTo: partner(assistedTo), rival,
    aheadOfPercent: ahead !== null && ahead >= 50 ? ahead : null, goalsPlace, peers,
    archetype: rewindArchetype(stats.meetings, stats.goals, stats.assists, stats.games, stats.winPercentage, awards, ahead),
    achievements, groups,
  };
}

/** Первый подходящий ярлык по порядку `REWIND_ARCHETYPES`; «Душа команды» — для всех остальных. */
export function rewindArchetype(meetings: number, goals: number, assists: number, games: number, winPercentage: number | null,
  awards: Record<AwardKey, number>, aheadOfPercent: number | null): RewindArchetype {
  if (!meetings) return 'heart';
  if (awards.mvp >= 3) return 'star';
  if (meetings >= 3 && goals / meetings >= 2) return 'sniper';
  if (meetings >= 3 && assists > goals && assists / meetings >= 1) return 'playmaker';
  if (games >= 10 && (winPercentage ?? 0) >= 55) return 'winner';
  if (meetings >= 10 && (aheadOfPercent ?? 0) >= 75) return 'ironman';
  if (awards.defender + awards.goalkeeper >= 3) return 'wall';
  return 'heart';
}

export const REWIND_MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'] as const;
export const REWIND_MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'] as const;
/** «По средам», «по субботам». */
export const REWIND_WEEKDAYS_ON = ['по понедельникам', 'по вторникам', 'по средам', 'по четвергам', 'по пятницам', 'по субботам', 'по воскресеньям'] as const;
