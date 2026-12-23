import { matchPhase, myMatchResult, splitQueue, teamColorsFor, type GameState, type CommunityDto, type EventDetailDto, type EventsListDto, type EventSummaryDto, type MatchArchiveDto, type QueueSplit, type Role, type SignupDto } from '@altynka/core';
import { and, asc, desc, eq, getTableColumns, inArray, isNull, lt, or } from 'drizzle-orm';
import type { Db } from '../db/client';
import { events, memberships, signups, venues, type EventRow, type SignupRow } from '../db/schema';
import { usersById } from '../sync/parts';
import { getEvent, loadQueue } from './events';
import { teamsDtoFromEvent } from './teams';
import { matchReview, playerRatings } from './ratings';
import { billDtoFromRow, getBillByEvent } from './bills';
import { gameProtocolFromEvent } from './gameStart';
import { activeEventFilter, pastEventFilter } from './eventPhase';
import { guestView } from './guests';

const { gameStateJson: _protocolJson, ...summaryColumns } = getTableColumns(events);
type SummaryEvent = Omit<EventRow, 'gameStateJson'>;

function summary(ev: SummaryEvent, q: QueueSplit<SignupRow>, viewerUserId: number, now: number, community: CommunityDto): EventSummaryDto {
  const reserveIndex = q.reserve.findIndex(s => s.userId === viewerUserId);
  const my = q.main.some(s => s.userId === viewerUserId) ? 'main' : reserveIndex >= 0 ? 'reserve' : null;
  return {
    id: ev.id,
    protocolVersion: ev.protocolVersion, startedAt: ev.startedAt, completedAt: ev.completedAt,
    date: ev.date,
    status: matchPhase(ev, now),
    serverNow: now,
    startTime: ev.startTime,
    durationHours: ev.durationHours,
    place: ev.place,
    limit: q.limit,
    mainCount: q.main.length,
    reserveCount: q.reserve.length,
    my,
    myReservePosition: reserveIndex >= 0 ? reserveIndex + 1 : null,
    community: { id: community.id, title: community.title },
  };
}

const groupsById = (groups: CommunityDto[]) => new Map(groups.map(g => [g.id, g]));

/** Feed of all the viewer's groups, each match labelled with its group. */
export async function listEvents(db: Db, groups: CommunityDto[], viewerUserId: number, now = Date.now()): Promise<EventsListDto> {
  if (!groups.length) return { active: [], past: [] };
  const byId = groupsById(groups);
  const ids = [...byId.keys()];
  const active = await db
    .select(summaryColumns)
    .from(events)
    .where(and(inArray(events.communityId, ids), activeEventFilter()))
    .orderBy(asc(events.date), asc(events.id));
  const past = await db
    .select(summaryColumns)
    .from(events)
    .where(and(inArray(events.communityId, ids), pastEventFilter(false)))
    .orderBy(desc(events.date), desc(events.id))
    .limit(5);
  const queues = new Map<number, SignupRow[]>();
  const eventIds = [...new Set([...active, ...past].map(ev => ev.id))];
  for (let offset = 0; offset < eventIds.length; offset += 50) {
    const rows = await db.select().from(signups).where(and(inArray(signups.eventId,eventIds.slice(offset,offset+50)),isNull(signups.leftAt)));
    for (const row of rows) queues.set(row.eventId,[...(queues.get(row.eventId) ?? []),row]);
  }
  const sum = (ev: SummaryEvent) => summary(ev, splitQueue(queues.get(ev.id) ?? [],ev.baseLimit), viewerUserId, now, byId.get(ev.communityId)!);
  const result = { active: active.map(sum), past: past.map(sum) };
  await attachMyResults(db, [...result.active, ...result.past], viewerUserId);
  return result;
}

/** The home result card needs the viewer's outcome of the latest finished matches only. */
async function attachMyResults(db: Db, list: EventSummaryDto[], viewerUserId: number) {
  const finished = list.filter(ev => ev.protocolVersion === 1 && ev.startedAt != null && (ev.status === 'billing' || ev.status === 'closed'))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).slice(0, 3);
  if (!finished.length) return;
  const rows = await db.select({ id: events.id, state: events.gameStateJson, colors: events.teamColors }).from(events).where(inArray(events.id, finished.map(ev => ev.id)));
  for (const row of rows) {
    if (!row.state) continue;
    const state = JSON.parse(row.state) as GameState;
    const target = finished.find(ev => ev.id === row.id)!;
    target.myResult = myMatchResult(state, viewerUserId, teamColorsFor(state.teamCount, row.colors ? JSON.parse(row.colors) as string[] : null));
  }
}

export interface ArchiveCursor { date: string; id: number }

/** Cursor is a complete descending (date, id) key, including same-day ties. */
export function parseArchiveCursor(raw: string): ArchiveCursor | null {
  const match = /^(\d{4}-\d{2}-\d{2}):([1-9]\d*)$/.exec(raw);
  if (!match) return null;
  const [, date, idText] = match;
  const id = Number(idText);
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isSafeInteger(id) || !Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) return null;
  return { date, id };
}

/** One archive across all the viewer's groups, paginated by (date desc, id desc). */
export async function matchArchive(db: Db, groups: CommunityDto[], viewerUserId: number, cursor: ArchiveCursor | null, now = Date.now()): Promise<MatchArchiveDto> {
  if (!groups.length) return { events: [], nextCursor: null };
  const byId = groupsById(groups);
  const rows = await db.select(summaryColumns).from(events).where(and(
    inArray(events.communityId, [...byId.keys()]),
    pastEventFilter(),
    cursor ? or(lt(events.date, cursor.date), and(eq(events.date, cursor.date), lt(events.id, cursor.id))) : undefined,
  )).orderBy(desc(events.date), desc(events.id)).limit(21);
  const page = rows.slice(0, 20);
  // All queue entries for the page are loaded together; no detail request/query per match.
  const entries = page.length ? await db.select().from(signups).where(and(inArray(signups.eventId, page.map(e => e.id)), isNull(signups.leftAt))) : [];
  const queues = new Map<number, SignupRow[]>();
  for (const entry of entries) {
    const queue = queues.get(entry.eventId) ?? [];
    queue.push(entry);
    queues.set(entry.eventId, queue);
  }
  const last = page.at(-1);
  return {
    events: page.map(ev => summary(ev, splitQueue(queues.get(ev.id) ?? [], ev.baseLimit), viewerUserId, now, byId.get(ev.communityId)!)),
    nextCursor: rows.length > 20 && last ? `${last.date}:${last.id}` : null,
  };
}

/** Деталь сбора; уровни — только для организатора и админа. Составы и счёт добавляют Tasks 10–11. */
export async function eventDetail(
  db: Db,
  eventId: number,
  viewer: { userId: number; role: Role; community: CommunityDto; guest?: boolean },
  now = Date.now(),
): Promise<EventDetailDto | null> {
  const ev = await getEvent(db, eventId);
  if (!ev || ev.communityId !== viewer.community.id) return null;
  const q = await loadQueue(db, eventId, ev.baseLimit);
  const all = [...q.main, ...q.reserve];
  const byId = await usersById(db, all.flatMap(s => [s.userId, s.invitedBy, s.addedBy]).filter((x): x is number => x !== null));
  const showLevels = viewer.role !== 'player';
  const playerIds = all.flatMap(s => s.userId === null ? [] : [s.userId]);
  // Травма и корона — флаги членства в группе матча: одна выборка, без пересчёта голосов прошлых матчей.
  const flags = playerIds.length ? await db.select({ userId: memberships.userId, injured: memberships.injured, reigningMvp: memberships.reigningMvp })
    .from(memberships).where(and(eq(memberships.communityId, ev.communityId), inArray(memberships.userId, playerIds),
      or(eq(memberships.injured, true), eq(memberships.reigningMvp, true)))) : [];
  const injured = new Set(flags.filter(f => f.injured).map(f => f.userId));
  const crowned = new Set(flags.filter(f => f.reigningMvp).map(f => f.userId));
  const levels = new Map<number, number>();
  if (showLevels) {
    const ratings = await playerRatings(db, all.flatMap(s => s.userId === null ? [] : [s.userId]), now, byId);
    ratings.forEach(p => levels.set(p.userId, p.rating.value));
  }
  const dto = (s: SignupRow): SignupDto => {
    const base: SignupDto = {
      id: s.id,
      seq: s.seq,
      name: s.userId !== null ? (byId.get(s.userId)?.displayName ?? '?') : (s.guestName ?? 'Гость'),
      userId: s.userId,
      guestOfName: s.userId === null && s.invitedBy !== null ? (byId.get(s.invitedBy)?.displayName ?? null) : null,
      invitedByUserId: s.userId === null ? s.invitedBy : null,
      addedByName: s.addedBy !== null ? (byId.get(s.addedBy)?.displayName ?? null) : null,
      addedByUserId: s.addedBy,
    };
    if (s.userId === null && s.inviteToken !== null && s.inviteExpiresAt !== null) base.invite = { expiresAt: s.inviteExpiresAt };
    if (s.userId !== null && s.invitedBy !== null) base.invitedByName = byId.get(s.invitedBy)?.displayName ?? null;
    if (s.userId !== null) base.photoUrl = byId.get(s.userId)?.photoUrl ?? null;
    if (showLevels) base.level = s.userId !== null ? (levels.get(s.userId) ?? 5) : (s.guestLevel ?? 5);
    if (showLevels && s.userId !== null) base.kaspiPhone = byId.get(s.userId)?.kaspiPhone ?? null;
    if (s.userId !== null && injured.has(s.userId)) base.injured = true;
    if (s.userId !== null && crowned.has(s.userId)) base.reigningMvp = true;
    return base;
  };
  // A match keeps the venue's name, not the venue: the link is looked up in the group's current catalogue.
  const venue = ev.place ? (await db.select({ mapUrl: venues.mapUrl }).from(venues)
    .where(and(eq(venues.communityId, ev.communityId), eq(venues.name, ev.place))).limit(1))[0] : undefined;
  const { state, canFinish, completedAt, closesAt, gameScore } = await matchReview(db, ev, viewer.userId, showLevels, now);
  const teams = await teamsDtoFromEvent(db, ev, q.main.map(s => s.id));
  return {
    review: { state, canFinish, completedAt, closesAt, gameScore },
    gameProtocol: await gameProtocolFromEvent({db,now,sync:{request:async()=>{}}}, ev, showLevels, { teams, mainCount: q.main.length }),
    ...summary(ev, q, viewer.userId, now, viewer.community),
    viewerRole: viewer.role,
    ...(viewer.guest ? { guest: await guestView(db, ev.communityId, viewer.userId) } : {}),
    placeMapUrl: venue?.mapUrl ?? null,
    comment: ev.comment,
    teamMatchId: ev.teamMatchId ?? null,
    main: q.main.map(dto),
    reserve: q.reserve.map(dto),
    teams,
    bill: await (async () => {
      const b = await getBillByEvent(db, eventId);
      return b ? billDtoFromRow(db, b, byId) : null;
    })(),
  };
}
