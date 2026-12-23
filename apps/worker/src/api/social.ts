import { FOLLOW_KINDS, REPORT_COMMENT_MAX, REPORT_REASONS, REPORT_TARGETS, type BlocksDto, type DiscoverDto, type FollowingDto, type SuggestionsDto, type TeamPageDto } from '@altynka/core';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../auth/middleware';
import { activeMemberships } from '../domain/members';
import { block, listBlocks, submitReport, unblock } from '../domain/safety';
import { discover, follow, followingList, setTeamPublic, suggestions, teamPage, unfollow } from '../domain/social';
import { socialEnabled, teamAccess } from '../domain/visibility';
import { makeTgClient } from '../telegram/client';
import { postsEnabled, renderUserPosts, teamPostRows, viewerOf } from '../domain/posts';
import { body, idParam } from './validate';

/**
 * Соцсеть: открытые команды, поиск, подписки, блокировки и жалобы (openspec/changes/public-profiles-follows).
 * Пока флаг `PUBLIC_PROFILES_ENABLED` выключен, всех этих маршрутов как будто нет.
 */
export const socialApi = new Hono<AppEnv>();
const SOCIAL_PATHS = ['/communities/:id/visibility', '/teams/*', '/discover', '/discover/*', '/follows', '/follows/*', '/blocks', '/blocks/*', '/reports'];
for (const path of SOCIAL_PATHS) {
  socialApi.use(path, async (c, next) => {
    if (!socialEnabled(c.env)) return c.json({ error: 'not_found' }, 404);
    await next();
  });
}

/** «Открытая команда» меняет только администратор Telegram-группы. */
socialApi.patch('/communities/:id/visibility', body(z.object({ public: z.boolean() }).strict()), async c => {
  const id = idParam(c.req.param('id'));
  const groups = await activeMemberships(c.get('deps').db, c.env, c.get('user'));
  const mine = groups.find(g => g.community.id === id);
  if (!mine || id === null) return c.json({ error: 'not_found' }, 404);
  if (mine.role !== 'admin') return c.json({ error: 'forbidden' }, 403);
  const r = await setTeamPublic(c.get('deps').db, id, c.req.valid('json').public);
  return r === 'ok' ? c.json({ public: c.req.valid('json').public }) : c.json({ error: r }, r === 'not_found' ? 404 : 409);
});

socialApi.get('/teams/:id', async c => {
  const id = idParam(c.req.param('id'));
  const d = c.get('deps');
  const access = id === null ? null : await teamAccess(d.db, c.get('user').id, id, true);
  const page = access && id !== null ? await teamPage(d, c.get('user').id, id, access) : null;
  if (!page) return c.json({ error: 'not_found' }, 404);
  if (postsEnabled(c.env)) {
    const v = viewerOf(c.get('user').id, await activeMemberships(d.db, c.env, c.get('user')), true);
    page.userPosts = await renderUserPosts(d, c.env, await teamPostRows(d.db, v, id!), v);
  }
  return c.json<TeamPageDto>(page);
});

socialApi.get('/discover/suggestions', async c => c.json<SuggestionsDto>(await suggestions(c.get('deps'), c.get('user').id)));
socialApi.get('/follows', async c => c.json<FollowingDto>(await followingList(c.get('deps'), c.get('user').id)));
socialApi.get('/discover', async c => c.json<DiscoverDto>(await discover(c.get('deps'), c.get('user').id, (c.req.query('q') ?? '').slice(0, 60))));

const followTarget = (c: { req: { param: (k: string) => string } }) => {
  const kind = z.enum(FOLLOW_KINDS).safeParse(c.req.param('kind'));
  const id = idParam(c.req.param('id'));
  return kind.success && id !== null ? { kind: kind.data, id } : null;
};
socialApi.put('/follows/:kind/:id', async c => {
  const t = followTarget(c);
  const r = t ? await follow(c.get('deps'), c.get('user').id, t.kind, t.id) : 'not_found';
  return r === 'ok' ? c.json({ following: true }) : c.json({ error: r }, 404);
});
socialApi.delete('/follows/:kind/:id', async c => {
  const t = followTarget(c);
  if (!t) return c.json({ error: 'not_found' }, 404);
  await unfollow(c.get('deps').db, c.get('user').id, t.kind, t.id);
  return c.json({ following: false });
});

socialApi.get('/blocks', async c => c.json<BlocksDto>(await listBlocks(c.get('deps').db, c.get('user').id)));
socialApi.put('/blocks/:userId', async c => {
  const id = idParam(c.req.param('userId'));
  const r = id === null ? 'not_found' : await block(c.get('deps'), c.get('user').id, id);
  return r === 'ok' ? c.json({ blocked: true }) : c.json({ error: r }, 404);
});
socialApi.delete('/blocks/:userId', async c => {
  const id = idParam(c.req.param('userId'));
  if (id === null) return c.json({ error: 'not_found' }, 404);
  await unblock(c.get('deps').db, c.get('user').id, id);
  return c.json({ blocked: false });
});

const reportBody = z.object({
  target: z.enum(REPORT_TARGETS), id: z.number().int().positive(), reason: z.enum(REPORT_REASONS),
  comment: z.string().max(REPORT_COMMENT_MAX).optional(), block: z.boolean().optional(),
}).strict();
socialApi.post('/reports', body(reportBody), async c => {
  const r = await submitReport(c.get('deps'), makeTgClient(c.env), Number(c.env.ADMIN_TG_ID) || 0, c.get('user').id, c.req.valid('json'));
  if (r === 'ok') return c.json({ reported: true });
  return c.json({ error: r }, r === 'too_many' ? 429 : 404);
});
