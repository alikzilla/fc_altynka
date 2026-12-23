import {
  addDays, CHALLENGE_DAYS_AHEAD, CHALLENGE_MESSAGE_MAX, CHALLENGES_PENDING_MAX, compareLeague, escapeHtml, formatDateRu, isCity, leagueRecords, matchStartsAt,
  RESULT_CONFIRM_HOURS, SCORE_MAX, todayAlmaty, type City, type LeagueDto, type LeagueRowDto, type NewChallengeInput, type PlayedMatch, type TeamLeagueDto,
  type TeamMatchDto, type TeamMatchesDto, type TeamMatchStatus, type TeamRefDto,
} from '@altynka/core';
import { and, eq, inArray, lt, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { communities, events, teamMatches, type TeamMatchRow } from '../db/schema';
import type { TgClient } from '../telegram/client';
import { miniAppLink, type LinkEnv } from '../telegram/links';
import { recordActivity } from './activity';
import { createEvent, syncEvent, type Deps } from './events';
import { managersOf, tell } from './find';
import { openTeamSql } from './visibility';

/**
 * Матчи команд (openspec/changes/team-matches): вызов открытой команды, два обычных матча после принятия,
 * результат с подтверждением второй стороной и рейтинг Эло по подтверждённым матчам.
 */
const HOUR_MS = 3_600_000;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const ACTIVE: TeamMatchStatus[] = ['accepted', 'reported', 'disputed'];

type Side = 'home' | 'away';
const other = (side: Side): Side => side === 'home' ? 'away' : 'home';
const teamOf = (m: TeamMatchRow, side: Side) => side === 'home' ? m.homeCommunityId : m.awayCommunityId;

async function teamRefs(db: Db, ids: number[]): Promise<Map<number, TeamRefDto>> {
  if (!ids.length) return new Map();
  const rows = await db.select({ id: communities.id, title: communities.title, city: communities.city }).from(communities).where(inArray(communities.id, [...new Set(ids)]));
  return new Map(rows.map(r => [r.id, { id: r.id, title: r.title, city: isCity(r.city) ? r.city : null }]));
}

const startedAt = (m: Pick<TeamMatchRow, 'date' | 'startTime'>) => matchStartsAt({ date: m.date, startTime: m.startTime ?? '00:00' }) ?? Infinity;
const pair = (h: number | null, a: number | null): [number, number] | null => h === null || a === null ? null : [h, a];

function toDto(m: TeamMatchRow, refs: Map<number, TeamRefDto>, manages: ReadonlySet<number>, now: number): TeamMatchDto {
  const side: Side | null = manages.has(m.homeCommunityId) ? 'home' : manages.has(m.awayCommunityId) ? 'away' : null;
  const homeReport = pair(m.homeReportHome, m.homeReportAway), awayReport = pair(m.awayReportHome, m.awayReportAway);
  return {
    id: m.id, home: refs.get(m.homeCommunityId)!, away: refs.get(m.awayCommunityId)!, status: m.status, date: m.date, startTime: m.startTime, place: m.place, message: m.message,
    homeReport, awayReport, score: m.status === 'confirmed' ? homeReport ?? awayReport : null, side,
    myEventId: side === 'home' ? m.homeEventId : side === 'away' ? m.awayEventId : null,
    canReport: side !== null && ACTIVE.includes(m.status) && startedAt(m) <= now,
    createdAt: m.createdAt,
  };
}

async function notifySide(d: Deps, tg: TgClient, env: LinkEnv, m: TeamMatchRow, side: Side, actorId: number, html: string) {
  for (const id of await managersOf(d.db, teamOf(m, side))) {
    if (id === actorId) continue;
    await recordActivity(d, { userId: id, kind: 'challenge', actorUserId: actorId, targetKind: 'team_match', targetId: m.id, preview: html.replace(/<[^>]+>/g, '').slice(0, 120) });
    await tell(d.db, tg, id, html, { text: 'Открыть матчи команд', url: miniAppLink(env, 'tm') });
  }
}

// ——— Вызов ———

export type ChallengeResult = { id: number } | 'forbidden' | 'not_found' | 'own' | 'invalid' | 'too_many' | 'exists';

/** Вызов: от команды, которой человек управляет, открытой активной команде, на дату от сегодня до +60 дней. */
export async function createChallenge(d: Deps, tg: TgClient, env: LinkEnv, userId: number, manages: ReadonlySet<number>, input: NewChallengeInput): Promise<ChallengeResult> {
  if (!manages.has(input.fromCommunityId)) return 'forbidden';
  if (input.fromCommunityId === input.toCommunityId) return 'own';
  const today = todayAlmaty(new Date(d.now));
  const message = input.message.trim();
  const place = input.place?.trim() || null;
  if (input.date < today || input.date > addDays(today, CHALLENGE_DAYS_AHEAD) || input.startTime !== null && !TIME.test(input.startTime)
    || [...message].length > CHALLENGE_MESSAGE_MAX || place !== null && [...place].length > 120) return 'invalid';
  const [target] = await d.db.all<{ id: number }>(sql`SELECT c.id FROM communities c WHERE c.id = ${input.toCommunityId} AND ${openTeamSql('c')}`);
  if (!target) return 'not_found';
  const [{ pending, pairPending }] = await d.db.all<{ pending: number; pairPending: number }>(sql`SELECT
    (SELECT count(*) FROM team_matches WHERE home_community_id = ${input.fromCommunityId} AND status = 'pending') AS pending,
    (SELECT count(*) FROM team_matches WHERE status = 'pending' AND ((home_community_id = ${input.fromCommunityId} AND away_community_id = ${input.toCommunityId})
      OR (home_community_id = ${input.toCommunityId} AND away_community_id = ${input.fromCommunityId}))) AS pairPending`);
  if (Number(pairPending) > 0) return 'exists';
  if (Number(pending) >= CHALLENGES_PENDING_MAX) return 'too_many';
  const [row] = await d.db.insert(teamMatches).values({
    homeCommunityId: input.fromCommunityId, awayCommunityId: input.toCommunityId, date: input.date, startTime: input.startTime, place, message, createdBy: userId, createdAt: d.now,
  }).returning();
  const refs = await teamRefs(d.db, [row.homeCommunityId, row.awayCommunityId]);
  await notifySide(d, tg, env, row, 'away', userId, `⚔️ <b>${escapeHtml(refs.get(row.homeCommunityId)!.title)}</b> вызывает вас на матч ${escapeHtml(formatDateRu(row.date))}${row.startTime ? ` в ${row.startTime}` : ''}.${message ? ` «${escapeHtml(message)}»` : ''}`);
  return { id: row.id };
}

async function load(db: Db, id: number): Promise<TeamMatchRow | undefined> {
  return (await db.select().from(teamMatches).where(eq(teamMatches.id, id)))[0];
}

/** Сторона, за которую может действовать человек в этом матче. */
function sideFor(m: TeamMatchRow, manages: ReadonlySet<number>): Side | null {
  return manages.has(m.homeCommunityId) ? 'home' : manages.has(m.awayCommunityId) ? 'away' : null;
}

export type DecideChallengeResult = 'ok' | 'not_found' | 'forbidden' | 'closed';

/** Ответ на вызов: «Принять» создаёт матч в записи в каждой группе, «Отклонить» закрывает вызов. */
export async function decideChallenge(d: Deps, tg: TgClient, env: LinkEnv, userId: number, manages: ReadonlySet<number>, id: number, accept: boolean): Promise<DecideChallengeResult> {
  const m = await load(d.db, id);
  if (!m || !sideFor(m, manages)) return 'not_found';
  if (!manages.has(m.awayCommunityId)) return 'forbidden';
  if (m.status !== 'pending') return 'closed';
  if (m.date < todayAlmaty(new Date(d.now))) return 'closed';
  const refs = await teamRefs(d.db, [m.homeCommunityId, m.awayCommunityId]);
  const home = refs.get(m.homeCommunityId)!, away = refs.get(m.awayCommunityId)!;
  if (!accept) {
    await d.db.update(teamMatches).set({ status: 'declined', decidedBy: userId, decidedAt: d.now }).where(and(eq(teamMatches.id, id), eq(teamMatches.status, 'pending')));
    await notifySide(d, tg, env, m, 'home', userId, `<b>${escapeHtml(away.title)}</b> отказались от матча ${escapeHtml(formatDateRu(m.date))}. Можно вызвать другую команду.`);
    return 'ok';
  }
  // Сначала занимаем вызов, чтобы двойное нажатие не создало два матча.
  const claimed = await d.db.update(teamMatches).set({ status: 'accepted', decidedBy: userId, decidedAt: d.now })
    .where(and(eq(teamMatches.id, id), eq(teamMatches.status, 'pending'))).returning({ id: teamMatches.id });
  if (!claimed.length) return 'closed';
  const makeEvent = async (communityId: number, rival: TeamRefDto, createdBy: number) => {
    const eventId = await createEvent(d, { communityId, date: m.date, comment: `Матч против команды «${rival.title}»${m.message ? `. ${m.message}` : ''}`, createdBy });
    await d.db.update(events).set({ startTime: m.startTime, durationHours: m.startTime ? 2 : null, place: m.place, teamMatchId: m.id }).where(eq(events.id, eventId));
    await syncEvent(d, eventId, []);
    return eventId;
  };
  const homeEventId = await makeEvent(m.homeCommunityId, away, m.createdBy ?? userId);
  const awayEventId = await makeEvent(m.awayCommunityId, home, userId);
  await d.db.update(teamMatches).set({ homeEventId, awayEventId }).where(eq(teamMatches.id, id));
  await notifySide(d, tg, env, m, 'home', userId, `✅ <b>${escapeHtml(away.title)}</b> приняли вызов на ${escapeHtml(formatDateRu(m.date))}. В группе открыта запись на матч.`);
  return 'ok';
}

/** Отмена до результата: вызвавший отзывает вызов, любая сторона отменяет принятый матч (матчи групп не трогаем — их отменяет организатор). */
export async function cancelChallenge(d: Deps, tg: TgClient, env: LinkEnv, userId: number, manages: ReadonlySet<number>, id: number): Promise<'ok' | 'not_found' | 'closed'> {
  const m = await load(d.db, id);
  const side = m && sideFor(m, manages);
  if (!m || !side) return 'not_found';
  if (m.status !== 'pending' && m.status !== 'accepted' || m.status === 'pending' && side !== 'home') return 'closed';
  await d.db.update(teamMatches).set({ status: 'cancelled', decidedBy: userId, decidedAt: d.now }).where(eq(teamMatches.id, id));
  const refs = await teamRefs(d.db, [m.homeCommunityId, m.awayCommunityId]);
  if (m.status === 'accepted') await notifySide(d, tg, env, m, other(side), userId,
    `<b>${escapeHtml(refs.get(teamOf(m, side))!.title)}</b> отменили матч ${escapeHtml(formatDateRu(m.date))}. Матч в группе можно отменить на его странице.`);
  return 'ok';
}

// ——— Результат ———

export type ReportResult = { status: TeamMatchStatus } | 'not_found' | 'closed' | 'early' | 'invalid';

/**
 * Счёт от стороны: первый — `reported`; совпал с счётом другой стороны — `confirmed`; не совпал — `disputed`.
 * Счёт всегда в порядке «хозяева : гости», как на экране.
 */
export async function reportScore(d: Deps, tg: TgClient, env: LinkEnv, userId: number, manages: ReadonlySet<number>, id: number, homeGoals: number, awayGoals: number): Promise<ReportResult> {
  const m = await load(d.db, id);
  const side = m && sideFor(m, manages);
  if (!m || !side) return 'not_found';
  if (![homeGoals, awayGoals].every(g => Number.isInteger(g) && g >= 0 && g <= SCORE_MAX)) return 'invalid';
  if (!ACTIVE.includes(m.status)) return 'closed';
  if (startedAt(m) > d.now) return 'early';
  const theirs = side === 'home' ? pair(m.awayReportHome, m.awayReportAway) : pair(m.homeReportHome, m.homeReportAway);
  const agreed = theirs !== null && theirs[0] === homeGoals && theirs[1] === awayGoals;
  const status: TeamMatchStatus = agreed ? 'confirmed' : theirs ? 'disputed' : 'reported';
  await d.db.update(teamMatches).set({
    ...(side === 'home' ? { homeReportHome: homeGoals, homeReportAway: awayGoals } : { awayReportHome: homeGoals, awayReportAway: awayGoals }),
    status, reportedBy: userId, reportedAt: d.now, confirmedAt: agreed ? d.now : null,
  }).where(eq(teamMatches.id, id));
  const refs = await teamRefs(d.db, [m.homeCommunityId, m.awayCommunityId]);
  const score = `${escapeHtml(refs.get(m.homeCommunityId)!.title)} ${homeGoals}:${awayGoals} ${escapeHtml(refs.get(m.awayCommunityId)!.title)}`;
  await notifySide(d, tg, env, m, other(side), userId, agreed ? `🏁 Результат подтверждён: ${score}. Рейтинг обновлён.`
    : theirs ? `⚠️ Счёт не совпал: соперник ввёл ${score}. Проверьте и введите верный.`
    : `📝 Соперник ввёл счёт ${score}. Подтвердите или исправьте: без ответа через ${RESULT_CONFIRM_HOURS} часа он засчитается.`);
  return { status };
}

/** Крон: счёт без ответа второй стороны через 72 часа засчитывается. */
export async function confirmStaleResults(d: Deps): Promise<number> {
  const rows = await d.db.update(teamMatches).set({ status: 'confirmed', confirmedAt: d.now })
    .where(and(eq(teamMatches.status, 'reported'), lt(teamMatches.reportedAt, d.now - RESULT_CONFIRM_HOURS * HOUR_MS))).returning({ id: teamMatches.id });
  return rows.length;
}

// ——— Списки ———

/** «Матчи команд» организатора: вызовы и матчи всех групп, которыми он управляет. */
export async function myTeamMatches(d: Deps, manages: ReadonlySet<number>): Promise<TeamMatchesDto> {
  const ids = [...manages];
  if (!ids.length) return { incoming: [], outgoing: [], upcoming: [], played: [] };
  const rows = await d.db.select().from(teamMatches)
    .where(or(inArray(teamMatches.homeCommunityId, ids), inArray(teamMatches.awayCommunityId, ids)))
    .orderBy(sql`${teamMatches.date} DESC`, sql`${teamMatches.id} DESC`).limit(100);
  const refs = await teamRefs(d.db, rows.flatMap(r => [r.homeCommunityId, r.awayCommunityId]));
  const today = todayAlmaty(new Date(d.now));
  const out: TeamMatchesDto = { incoming: [], outgoing: [], upcoming: [], played: [] };
  for (const r of rows) {
    const dto = toDto(r, refs, manages, d.now);
    if (r.status === 'pending') {
      if (r.date < today) continue;
      (manages.has(r.awayCommunityId) ? out.incoming : out.outgoing).push(dto);
    } else if (r.status === 'accepted' && !dto.canReport) out.upcoming.push(dto);
    else if (ACTIVE.includes(r.status) || r.status === 'confirmed') out.played.push(dto);
  }
  out.upcoming.reverse(); out.incoming.reverse(); out.outgoing.reverse();
  return out;
}

async function confirmedMatches(db: Db): Promise<(PlayedMatch & { row: TeamMatchRow })[]> {
  const rows = await db.select().from(teamMatches).where(eq(teamMatches.status, 'confirmed'));
  return rows.flatMap(row => {
    const score = pair(row.homeReportHome, row.homeReportAway) ?? pair(row.awayReportHome, row.awayReportAway);
    return score ? [{ id: row.id, home: row.homeCommunityId, away: row.awayCommunityId, homeGoals: score[0], awayGoals: score[1], date: row.date, row }] : [];
  });
}

/** Таблица города: открытые активные команды, рейтинг по всем подтверждённым матчам (в том числе с командами других городов). */
export async function league(d: Deps, city: City): Promise<LeagueDto> {
  const teams = await d.db.all<{ id: number; title: string; players: number }>(sql`SELECT c.id, c.title,
    (SELECT count(*) FROM memberships m WHERE m.community_id = c.id AND m.active = 1) AS players
    FROM communities c WHERE ${openTeamSql('c')} AND c.city = ${city}`);
  const records = leagueRecords(await confirmedMatches(d.db));
  const blank = { rating: 1000, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, points: 0 };
  const rows = teams.map(t => ({ ...blank, ...records.get(t.id), title: t.title, t }))
    .sort((a, b) => (b.played > 0 ? 1 : 0) - (a.played > 0 ? 1 : 0) || compareLeague(a, b));
  return { city, rows: rows.map((r, i): LeagueRowDto => ({
    team: { id: r.t.id, title: r.t.title, city, players: Number(r.t.players) }, place: i + 1, rating: r.rating, played: r.played,
    won: r.won, drawn: r.drawn, lost: r.lost, goalsFor: r.goalsFor, goalsAgainst: r.goalsAgainst, points: r.points,
  })) };
}

/** Рейтинг команды на её странице: место в таблице своего города и последние подтверждённые матчи. */
export async function teamLeague(d: Deps, communityId: number): Promise<TeamLeagueDto> {
  const [c] = await d.db.select({ city: communities.city }).from(communities).where(eq(communities.id, communityId));
  const city = isCity(c?.city) ? c.city : null;
  const played = await confirmedMatches(d.db);
  const r = leagueRecords(played).get(communityId);
  const table = city ? await league(d, city) : null;
  const place = table?.rows.find(row => row.team.id === communityId && row.played > 0)?.place ?? null;
  const mine = played.filter(p => p.home === communityId || p.away === communityId).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).slice(0, 5).map(p => p.row);
  const refs = await teamRefs(d.db, mine.flatMap(m => [m.homeCommunityId, m.awayCommunityId]));
  return { rating: r?.rating ?? 1000, place, city, played: r?.played ?? 0, won: r?.won ?? 0, drawn: r?.drawn ?? 0, lost: r?.lost ?? 0,
    recent: mine.map(m => toDto(m, refs, new Set(), d.now)) };
}

/** Пометка на странице матча группы: соперник и итоговый счёт. */
export async function eventRival(db: Db, eventId: number): Promise<{ teamMatchId: number; rival: TeamRefDto; score: [number, number] | null; side: Side } | null> {
  const [m] = await db.select().from(teamMatches).where(or(eq(teamMatches.homeEventId, eventId), eq(teamMatches.awayEventId, eventId)));
  if (!m) return null;
  const side: Side = m.homeEventId === eventId ? 'home' : 'away';
  const refs = await teamRefs(db, [m.homeCommunityId, m.awayCommunityId]);
  const score = m.status === 'confirmed' ? pair(m.homeReportHome, m.homeReportAway) ?? pair(m.awayReportHome, m.awayReportAway) : null;
  return { teamMatchId: m.id, rival: refs.get(teamOf(m, other(side)))!, score, side };
}

/** «Удалить мои данные»: матчи и результаты остаются у команд, без автора. */
export async function forgetTeamMatches(db: Db, userId: number): Promise<void> {
  await db.update(teamMatches).set({ createdBy: null }).where(eq(teamMatches.createdBy, userId));
  await db.update(teamMatches).set({ decidedBy: null }).where(eq(teamMatches.decidedBy, userId));
  await db.update(teamMatches).set({ reportedBy: null }).where(eq(teamMatches.reportedBy, userId));
}

