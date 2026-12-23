import { CITIES, isCity, OPEN_SPOTS_MAX, PLAYING_POSITIONS, WANTED_KINDS, WANTED_TEXT_MAX, type City, type MatchOpenDto, type OpenGamesDto, type WantedAdsDto } from '@altynka/core';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { requireRole, type AppEnv } from '../auth/middleware';
import {
  cancelRequest, closeWanted, createWanted, decideRequest, listWanted, matchOpen, openGames, requestToPlay, respondWanted, setOpenSpots, setTeamCity, setUserCity,
} from '../domain/find';
import { activeMemberships } from '../domain/members';
import { teamsInCity } from '../domain/social';
import { socialEnabled } from '../domain/visibility';
import { makeTgClient } from '../telegram/client';
import { body, idParam } from './validate';

/** Поиск игры (openspec/changes/find-games). Пока выключен `PUBLIC_PROFILES_ENABLED`, этих маршрутов как будто нет. */
export const findApi = new Hono<AppEnv>();
for (const path of ['/find/*', '/communities/:id/city', '/events/:id/open', '/events/:id/requests', '/events/:id/requests/*']) {
  findApi.use(path, async (c, next) => {
    if (!socialEnabled(c.env)) return c.json({ error: 'not_found' }, 404);
    await next();
  });
}

/** `?city=` — город, `all` — все города, нет параметра — город человека. */
function cityOf(c: Context<AppEnv>): City | null {
  const q = c.req.query('city');
  if (q === 'all') return null;
  if (isCity(q)) return q;
  const mine = c.get('user').city;
  return isCity(mine) ? mine : null;
}

findApi.put('/find/city', body(z.object({ city: z.enum(CITIES).nullable() }).strict()), async c => {
  await setUserCity(c.get('deps').db, c.get('user').id, c.req.valid('json').city);
  return c.json({ city: c.req.valid('json').city });
});

findApi.put('/communities/:id/city', body(z.object({ city: z.enum(CITIES).nullable() }).strict()), async c => {
  const id = idParam(c.req.param('id'));
  const groups = await activeMemberships(c.get('deps').db, c.env, c.get('user'));
  const mine = groups.find(g => g.community.id === id);
  if (!mine || id === null) return c.json({ error: 'not_found' }, 404);
  if (mine.role === 'player') return c.json({ error: 'forbidden' }, 403);
  await setTeamCity(c.get('deps').db, id, c.req.valid('json').city);
  return c.json({ city: c.req.valid('json').city });
});

findApi.get('/find/teams', async c => {
  const city = cityOf(c);
  return c.json({ city, teams: city ? await teamsInCity(c.get('deps'), c.get('user').id, city) : [] });
});

findApi.get('/find/games', async c => {
  const city = cityOf(c);
  return c.json<OpenGamesDto>({ city, games: await openGames(c.get('deps'), c.get('user').id, city) });
});

const STATUS = { not_found: 404, member: 409, full: 409, too_many: 429, exists: 409, closed: 409, invalid: 400, forbidden: 403, own: 409 } as const;

findApi.post('/find/games/:id/request', async c => {
  const id = idParam(c.req.param('id'));
  const r = id === null ? 'not_found' : await requestToPlay(c.get('deps'), makeTgClient(c.env), c.env, id, c.get('user').id);
  return r === 'ok' ? c.json({ status: 'pending' }) : c.json({ error: r }, STATUS[r]);
});
findApi.delete('/find/games/:id/request', async c => {
  const id = idParam(c.req.param('id'));
  if (id !== null) await cancelRequest(c.get('deps').db, id, c.get('user').id);
  return c.json({ status: 'cancelled' });
});

findApi.put('/events/:id/open', requireRole('organizer'), body(z.object({ spots: z.number().int().min(1).max(OPEN_SPOTS_MAX).nullable() }).strict()), async c => {
  const id = Number(c.req.param('id'));
  const r = await setOpenSpots(c.get('deps'), id, c.req.valid('json').spots);
  return r === 'ok' ? c.json<MatchOpenDto>(await matchOpen(c.get('deps'), id)) : c.json({ error: r }, STATUS[r]);
});
findApi.get('/events/:id/requests', requireRole('organizer'), async c => c.json<MatchOpenDto>(await matchOpen(c.get('deps'), Number(c.req.param('id')))));
findApi.post('/events/:id/requests/:requestId', requireRole('organizer'), body(z.object({ approve: z.boolean() }).strict()), async c => {
  const id = Number(c.req.param('id'));
  const requestId = idParam(c.req.param('requestId'));
  const r = requestId === null ? 'not_found' : await decideRequest(c.get('deps'), makeTgClient(c.env), c.env, id, requestId, c.get('user').id, c.req.valid('json').approve);
  return r === 'ok' ? c.json<MatchOpenDto>(await matchOpen(c.get('deps'), id)) : c.json({ error: r }, STATUS[r]);
});

findApi.get('/find/ads', async c => {
  const city = cityOf(c);
  const kind = c.req.query('kind');
  return c.json<WantedAdsDto>({ city, ads: await listWanted(c.get('deps'), c.get('user').id, city, kind === 'player' || kind === 'team' ? kind : undefined) });
});
findApi.post('/find/ads', body(z.object({
  kind: z.enum(WANTED_KINDS), city: z.enum(CITIES), position: z.enum(PLAYING_POSITIONS).nullable(), text: z.string().max(WANTED_TEXT_MAX * 2),
  communityId: z.number().int().positive().optional(),
}).strict()), async c => {
  const groups = await activeMemberships(c.get('deps').db, c.env, c.get('user'));
  const manages = new Set(groups.filter(g => g.role !== 'player').map(g => g.community.id));
  const r = await createWanted(c.get('deps'), c.get('user').id, manages, c.req.valid('json'));
  return typeof r === 'string' ? c.json({ error: r }, STATUS[r]) : c.json(r, 201);
});
findApi.delete('/find/ads/:id', async c => {
  const id = idParam(c.req.param('id'));
  const r = id === null ? 'not_found' : await closeWanted(c.get('deps').db, c.get('user').id, id, c.get('deps').now);
  return r === 'ok' ? c.json({ ok: true }) : c.json({ error: r }, 404);
});
findApi.post('/find/ads/:id/respond', async c => {
  const id = idParam(c.req.param('id'));
  const r = id === null ? 'not_found' : await respondWanted(c.get('deps'), makeTgClient(c.env), c.env, c.get('user').id, id);
  return r === 'ok' ? c.json({ responded: true }) : c.json({ error: r }, STATUS[r]);
});
