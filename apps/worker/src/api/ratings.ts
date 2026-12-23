import { MVP_PLACES, rewindYearAllowed, SKILLS, type ChemistryDto, type RewindDto, type RewindReleaseDto, type LeaderboardDto, type PlayersDto, type SkillAnswers } from '@altynka/core';
import { and, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireRole, type AppEnv } from '../auth/middleware';
import type { Db } from '../db/client';
import { memberships, skillAssessments } from '../db/schema';
import { activeMemberships } from '../domain/members';
import { canManage, getEvent } from '../domain/events';
import { closeReview, finishMatch, matchReview, playerProfile, playerRatings, submitReview, submitReviewAwards } from '../domain/ratings';
import { leaderboard } from '../domain/leaderboard';
import { chemistry } from '../domain/chemistry';
import { rewind } from '../domain/rewind';
import { deliverRewindRelease, isAppOwner, publishRewind, rewindRelease, rewindVisible } from '../domain/rewindRelease';
import { makeTgClient } from '../telegram/client';
import { body, idParam } from './validate';

export const ratingsApi = new Hono<AppEnv>();
const score = z.number().int().min(1).max(10);
const skillsBody = z.object({ teamwork: score, dribbling: score, technique: score, shooting: score, stamina: score, physical: score, passing: score, defending: score }).strict();
const pick = z.number().int().positive().optional();
/** MVP — число (старый мини-апп) или бюллетень игроков по местам; полноту и повторы проверяет домен. */
const mvpPick = z.union([z.number().int().positive(), z.array(z.number().int().positive()).min(1).max(MVP_PLACES)]).optional();
const awardPicks = z.object({ mvp: mvpPick, forward: pick, midfielder: pick, defender: pick, goalkeeper: pick }).strict();
const reviewBody = z.object({ scores: z.array(z.object({ userId: z.number().int().positive(), score }).strict()).max(100), gameScore: score.nullable(), skipped: z.boolean(), awards: awardPicks.optional(), awardsSkipped: z.literal(true).optional() }).strict()
  .refine(v => v.skipped ? v.scores.length === 0 && v.gameScore === null && !Object.keys(v.awards ?? {}).length : v.scores.length > 0 || v.gameScore !== null);

const myRating = async (db: Db, userId: number, now: number) => (await playerRatings(db, [userId], now)).get(userId)!.rating;

ratingsApi.get('/me/skills', async c => c.json(await myRating(c.get('deps').db, c.get('user').id, c.get('deps').now)));
ratingsApi.put('/me/skills', body(skillsBody), async c => {
  const answers = c.req.valid('json');
  const { db, now } = c.get('deps');
  const userId = c.get('user').id;
  await db.insert(skillAssessments).values({ userId, ...answers, createdAt: now }).onConflictDoNothing();
  const [saved] = await db.select().from(skillAssessments).where(eq(skillAssessments.userId, userId));
  if (SKILLS.some(s => saved[s.key] !== answers[s.key as keyof SkillAnswers])) return c.json({ error: 'already_assessed' }, 409);
  return c.json(await myRating(db, userId, now));
});
/** One section per group of the viewer (by title); a person in several groups has the same rating everywhere. */
ratingsApi.get('/players', async c => {
  const { db, now } = c.get('deps');
  const groups = await activeMemberships(db, c.env, c.get('user'));
  const rows = groups.length ? await db.select({ communityId: memberships.communityId, userId: memberships.userId, injured: memberships.injured, reigningMvp: memberships.reigningMvp }).from(memberships)
    .where(and(inArray(memberships.communityId, groups.map(g => g.community.id)), eq(memberships.active, true))) : [];
  const ratings = await playerRatings(db, rows.map(r => r.userId), now);
  return c.json<PlayersDto>({ groups: groups.map(g => ({
    community: { id: g.community.id, title: g.community.title },
    role: g.role,
    players: rows.filter(r => r.communityId === g.community.id).flatMap(r => { const p = ratings.get(r.userId); return p ? [{ ...p, injured: r.injured, reigningMvp: r.reigningMvp }] : []; })
      .sort((a, b) => a.displayName.localeCompare(b.displayName, 'ru')),
  })) });
});
/** Person-scoped like /players: every group of the viewer, never a foreign one. */
ratingsApi.get('/statistics', async c => {
  const { db, now } = c.get('deps');
  const groups = await activeMemberships(db, c.env, c.get('user'));
  return c.json<LeaderboardDto>(await leaderboard(db, groups.map(g => g.community), now));
});
/** Связки, тройки и дуэли по тем же группам, что и таблица статистики. */
ratingsApi.get('/statistics/chemistry', async c => {
  const groups = await activeMemberships(c.get('deps').db, c.env, c.get('user'));
  return c.json<ChemistryDto>(await chemistry(c.get('deps').db, groups.map(g => g.community)));
});
const rewindYear = (raw: string, now: number) => /^\d{4}$/.test(raw) && rewindYearAllowed(Number(raw), now) ? Number(raw) : null;
/** Итоги года — только свои: чужой ревайнд не открывается. До публикации их видит только владелец приложения. */
ratingsApi.get('/rewind/:year', async c => {
  const { db, now } = c.get('deps');
  const year = rewindYear(c.req.param('year'), now);
  if (year === null || !await rewindVisible(db, c.env, c.get('user'), year)) return c.json({ error: 'not_found' }, 404);
  const groups = await activeMemberships(db, c.env, c.get('user'));
  return c.json<RewindDto>(await rewind(db, c.get('user').id, year, groups.map(g => g.community), now));
});
/** Выпуск итогов: состояние и число получателей — только владельцу приложения, остальным как будто нет. */
ratingsApi.get('/rewind/:year/release', async c => {
  const { db, now } = c.get('deps');
  const year = rewindYear(c.req.param('year'), now);
  if (year === null || !isAppOwner(c.env, c.get('user'))) return c.json({ error: 'not_found' }, 404);
  return c.json<RewindReleaseDto>(await rewindRelease(db, year));
});
/** «Опубликовать рекап»: открывает итоги всем и запускает рассылку. Второй раз — 409, без повторной рассылки. */
ratingsApi.post('/rewind/:year/release', body(z.object({ confirm: z.literal('publish') }).strict()), async c => {
  const { db, now } = c.get('deps');
  const year = rewindYear(c.req.param('year'), now);
  if (year === null || !isAppOwner(c.env, c.get('user'))) return c.json({ error: 'not_found' }, 404);
  if (!await publishRewind(db, year, now)) return c.json({ error: 'already_published' }, 409);
  // Первая порция сразу, остальное — крон раз в 5 минут.
  await deliverRewindRelease({ db, tg: makeTgClient(c.env), env: c.env }, year);
  return c.json<RewindReleaseDto>(await rewindRelease(db, year));
});
ratingsApi.get('/players/:userId', async c => {
  const userId = idParam(c.req.param('userId'));
  const profile = userId === null ? null : await playerProfile(c.get('deps').db, userId, c.get('user').id, c.get('deps').now);
  return profile ? c.json(profile) : c.json({ error: 'not_found' }, 404);
});

ratingsApi.post('/events/:id/finish', requireRole('organizer'), body(z.object({ participantSignupIds: z.array(z.number().int().positive()).min(1).max(100) }).strict()), async c => {
  const id = idParam(c.req.param('id'));
  const ev = id === null ? null : await getEvent(c.get('deps').db, id);
  if (!ev || ev.communityId !== c.get('community').id) return c.json({ error: 'not_found' }, 404);
  if (ev.protocolVersion === 1) return c.json({ error: 'use_game_finish' }, 409);
  const result = await finishMatch(c.get('deps'), ev, c.get('user').id, c.req.valid('json').participantSignupIds);
  if (result !== 'ok') return c.json({ error: result }, result === 'invalid' ? 400 : 409);
  return c.json(await matchReview(c.get('deps').db, ev, c.get('user').id, true, c.get('deps').now));
});
ratingsApi.get('/events/:id/review', async c => {
  const id = idParam(c.req.param('id'));
  const ev = id === null ? null : await getEvent(c.get('deps').db, id);
  if (!ev || ev.communityId !== c.get('community').id) return c.json({ error: 'not_found' }, 404);
  return c.json(await matchReview(c.get('deps').db, ev, c.get('user').id, canManage(c.get('role')), c.get('deps').now));
});
ratingsApi.post('/events/:id/review', body(reviewBody), async c => {
  const id = idParam(c.req.param('id'));
  const ev = id === null ? null : await getEvent(c.get('deps').db, id);
  if (!ev || ev.communityId !== c.get('community').id) return c.json({ error: 'not_found' }, 404);
  const result = await submitReview(c.get('deps'), ev, c.get('user').id, c.req.valid('json'));
  if (result !== 'ok') return c.json({ error: result }, result === 'invalid' ? 400 : result === 'forbidden' ? 403 : 409);
  return c.json(await matchReview(c.get('deps').db, ev, c.get('user').id, canManage(c.get('role')), c.get('deps').now));
});
// Награды к ответу, отправленному без них (например, пока прод работал без шага наград).
ratingsApi.post('/events/:id/review/awards', body(z.object({ awards: awardPicks.optional(), skipped: z.literal(true).optional() }).strict()), async c => {
  const id = idParam(c.req.param('id'));
  const ev = id === null ? null : await getEvent(c.get('deps').db, id);
  if (!ev || ev.communityId !== c.get('community').id) return c.json({ error: 'not_found' }, 404);
  const result = await submitReviewAwards(c.get('deps'), ev, c.get('user').id, c.req.valid('json'));
  if (result !== 'ok') return c.json({ error: result }, result === 'invalid' ? 400 : 409);
  return c.json(await matchReview(c.get('deps').db, ev, c.get('user').id, canManage(c.get('role')), c.get('deps').now));
});
ratingsApi.post('/events/:id/review/close', requireRole('organizer'), async c => {
  const id = idParam(c.req.param('id'));
  const ev = id === null ? null : await getEvent(c.get('deps').db, id);
  if (!ev || ev.communityId !== c.get('community').id) return c.json({ error: 'not_found' }, 404);
  if (ev.status === 'cancelled' || !await closeReview(c.get('deps'), ev.id)) return c.json({ error: 'closed' }, 409);
  return c.json(await matchReview(c.get('deps').db, ev, c.get('user').id, true, c.get('deps').now));
});
