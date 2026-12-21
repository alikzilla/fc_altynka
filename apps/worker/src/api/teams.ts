import { Hono } from 'hono';
import { z } from 'zod';
import { TEAM_COLORS, type TeamChemistryDto, type TeamColor } from '@altynka/core';
import { requireRole, type AppEnv } from '../auth/middleware';
import { getEvent } from '../domain/events';
import { publishTeams, saveTeams, updateTeamColors } from '../domain/teams';
import { teamChemistry } from '../domain/chemistry';
import { body, idParam, statusFor } from './validate';

export const teamsApi = new Hono<AppEnv>();

teamsApi.use('/events/:id/teams/*', requireRole('organizer'));
teamsApi.use('/events/:id/teams', requireRole('organizer'));

const teamsBody = z.object({
  teamCount: z.union([z.literal(2), z.literal(3)]),
  teams: z.array(z.array(z.number().int())).max(3),
  guestLevels: z.record(z.string().regex(/^\d+$/), z.number().int()).default({}),
  refreshRatings: z.boolean().optional(),
  ratingSnapshot: z.record(z.string().regex(/^\d+$/), z.number().min(1).max(10)).optional(),
});

teamsApi.put('/events/:id/teams', body(teamsBody), async c => {
  const id = idParam(c.req.param('id'));
  const ev = id === null ? null : await getEvent(c.get('deps').db, id);
  if (!ev || ev.communityId !== c.get('community').id) return c.json({ error: 'not_found' }, 404);
  const v = c.req.valid('json');
  const guestLevels = Object.fromEntries(Object.entries(v.guestLevels).map(([k, lvl]) => [Number(k), lvl]));
  const r = await saveTeams(c.get('deps'), ev.id, { teamCount: v.teamCount, teams: v.teams, guestLevels, refreshRatings: v.refreshRatings, ratingSnapshot: v.ratingSnapshot });
  return c.json({ kind: r }, r === 'invalid' ? 400 : statusFor(r));
});

/** Химия пар основы для «Разделить» и «Перемешать»: сильные связки расходятся по разным командам. */
teamsApi.get('/events/:id/teams/chemistry', async c => {
  const id = idParam(c.req.param('id'));
  const ev = id === null ? null : await getEvent(c.get('deps').db, id);
  if (!ev || ev.communityId !== c.get('community').id) return c.json({ error: 'not_found' }, 404);
  return c.json<TeamChemistryDto>(await teamChemistry(c.get('deps').db, ev.id, ev.communityId));
});

teamsApi.post('/events/:id/teams/publish', async c => {
  const id = idParam(c.req.param('id'));
  const ev = id === null ? null : await getEvent(c.get('deps').db, id);
  if (!ev || ev.communityId !== c.get('community').id) return c.json({ error: 'not_found' }, 404);
  const r = await publishTeams(c.get('deps'), ev.id);
  return c.json({ kind: r }, r === 'no_teams' ? 409 : statusFor(r));
});

const colorsBody = z.object({
  colors: z.array(z.enum(TEAM_COLORS.map(color => color.key) as [TeamColor, ...TeamColor[]])).min(2).max(3),
  expectedRevision: z.number().int().nonnegative(),
});

teamsApi.patch('/events/:id/teams/colors', body(colorsBody), async c => {
  const id = idParam(c.req.param('id'));
  const ev = id === null ? null : await getEvent(c.get('deps').db, id);
  if (!ev || ev.communityId !== c.get('community').id) return c.json({ error: 'not_found' }, 404);
  const value = c.req.valid('json');
  const kind = await updateTeamColors(c.get('deps'), ev.id, value);
  return c.json({ kind, ...(kind === 'ok' ? { colors: value.colors, colorsRevision: value.expectedRevision + 1 } : {}) }, kind === 'invalid' ? 400 : statusFor(kind));
});
