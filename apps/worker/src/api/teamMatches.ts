import { CHALLENGE_MESSAGE_MAX, isCity, SCORE_MAX, type LeagueDto, type TeamLeagueDto, type TeamMatchesDto } from '@altynka/core';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../auth/middleware';
import { activeMemberships } from '../domain/members';
import { teamAccess } from '../domain/visibility';
import { cancelChallenge, createChallenge, decideChallenge, eventRival, league, myTeamMatches, reportScore, teamLeague } from '../domain/teamMatches';
import { socialEnabled } from '../domain/visibility';
import { makeTgClient } from '../telegram/client';
import { body, idParam } from './validate';

/** Матчи команд (openspec/changes/team-matches). Пока выключен `PUBLIC_PROFILES_ENABLED`, этих маршрутов как будто нет. */
export const teamMatchesApi = new Hono<AppEnv>();
for (const path of ['/team-matches', '/team-matches/*', '/league', '/teams/:id/league', '/events/:id/rival']) {
  teamMatchesApi.use(path, async (c, next) => {
    if (!socialEnabled(c.env)) return c.json({ error: 'not_found' }, 404);
    await next();
  });
}

const STATUS = { forbidden: 403, not_found: 404, own: 409, invalid: 400, too_many: 429, exists: 409, closed: 409, early: 409 } as const;

/** Группы, где человек организатор или администратор. */
async function manages(c: Context<AppEnv>): Promise<Set<number>> {
  const groups = await activeMemberships(c.get('deps').db, c.env, c.get('user'));
  return new Set(groups.filter(g => g.role !== 'player').map(g => g.community.id));
}

teamMatchesApi.get('/team-matches', async c => c.json<TeamMatchesDto>(await myTeamMatches(c.get('deps'), await manages(c))));

teamMatchesApi.post('/team-matches', body(z.object({
  fromCommunityId: z.number().int().positive(), toCommunityId: z.number().int().positive(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().max(5).nullable(), place: z.string().max(240).nullable(), message: z.string().max(CHALLENGE_MESSAGE_MAX * 2),
}).strict()), async c => {
  const r = await createChallenge(c.get('deps'), makeTgClient(c.env), c.env, c.get('user').id, await manages(c), c.req.valid('json'));
  return typeof r === 'string' ? c.json({ error: r }, STATUS[r]) : c.json(r, 201);
});

teamMatchesApi.post('/team-matches/:id/decision', body(z.object({ accept: z.boolean() }).strict()), async c => {
  const id = idParam(c.req.param('id'));
  const r = id === null ? 'not_found' : await decideChallenge(c.get('deps'), makeTgClient(c.env), c.env, c.get('user').id, await manages(c), id, c.req.valid('json').accept);
  return r === 'ok' ? c.json(await myTeamMatches(c.get('deps'), await manages(c))) : c.json({ error: r }, STATUS[r]);
});

teamMatchesApi.post('/team-matches/:id/cancel', async c => {
  const id = idParam(c.req.param('id'));
  const r = id === null ? 'not_found' : await cancelChallenge(c.get('deps'), makeTgClient(c.env), c.env, c.get('user').id, await manages(c), id);
  return r === 'ok' ? c.json(await myTeamMatches(c.get('deps'), await manages(c))) : c.json({ error: r }, STATUS[r]);
});

const goals = z.number().int().min(0).max(SCORE_MAX);
teamMatchesApi.post('/team-matches/:id/score', body(z.object({ home: goals, away: goals }).strict()), async c => {
  const id = idParam(c.req.param('id'));
  const { home, away } = c.req.valid('json');
  const r = id === null ? 'not_found' : await reportScore(c.get('deps'), makeTgClient(c.env), c.env, c.get('user').id, await manages(c), id, home, away);
  return typeof r === 'string' ? c.json({ error: r }, STATUS[r]) : c.json(await myTeamMatches(c.get('deps'), await manages(c)));
});

teamMatchesApi.get('/league', async c => {
  const q = c.req.query('city');
  const mine = c.get('user').city;
  const city = isCity(q) ? q : isCity(mine) ? mine : null;
  return c.json<LeagueDto>(city ? await league(c.get('deps'), city) : { city: null, rows: [] });
});

teamMatchesApi.get('/teams/:id/league', async c => {
  const id = idParam(c.req.param('id'));
  const access = id === null ? null : await teamAccess(c.get('deps').db, c.get('user').id, id, true);
  if (!access || id === null) return c.json({ error: 'not_found' }, 404);
  return c.json<TeamLeagueDto>(await teamLeague(c.get('deps'), id));
});

/** Соперник на странице матча группы; маршрут под `/events/:id/*`, значит, только участникам этой группы и гостям матча. */
teamMatchesApi.get('/events/:id/rival', async c => c.json({ rival: await eventRival(c.get('deps').db, Number(c.req.param('id'))) }));
