import { POLL_OPTIONS_MAX, type PollDto, type StoriesDto, type StoryViewersDto, type UserPostDto } from '@altynka/core';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../auth/middleware';
import { markStoryViewed, savedRows, setPinned, setSaved, stories, storyViewers, votePoll } from '../domain/engage';
import { activeMemberships } from '../domain/members';
import { postsEnabled, renderUserPosts, viewerOf } from '../domain/posts';
import { socialEnabled } from '../domain/visibility';
import { body, idParam } from './validate';

/** Истории, опросы, «Сохранённое» и закреплённые посты (openspec/changes/social-mechanics); как и свои посты, за `USER_POSTS_ENABLED`. */
export const engageApi = new Hono<AppEnv>();
for (const path of ['/stories', '/stories/*', '/saved', '/posts/:id/poll', '/posts/:id/save', '/posts/:id/pin']) {
  engageApi.use(path, async (c, next) => {
    if (!postsEnabled(c.env)) return c.json({ error: 'not_found' }, 404);
    await next();
  });
}

async function viewer(c: Context<AppEnv>) {
  return viewerOf(c.get('user').id, await activeMemberships(c.get('deps').db, c.env, c.get('user')), socialEnabled(c.env));
}
const notFound = (c: Context<AppEnv>) => c.json({ error: 'not_found' }, 404);

engageApi.get('/stories', async c => c.json<StoriesDto>(await stories(c.get('deps'), c.env, await viewer(c))));
engageApi.post('/stories/:id/view', async c => {
  const id = idParam(c.req.param('id'));
  return id !== null && await markStoryViewed(c.get('deps'), await viewer(c), id) ? c.json({ ok: true }) : notFound(c);
});
engageApi.get('/stories/:id/viewers', async c => {
  const id = idParam(c.req.param('id'));
  const r = id === null ? null : await storyViewers(c.get('deps'), await viewer(c), id);
  return r ? c.json<StoryViewersDto>(r) : notFound(c);
});

engageApi.put('/posts/:id/poll', body(z.object({ option: z.number().int().min(0).max(POLL_OPTIONS_MAX - 1).nullable() }).strict()), async c => {
  const id = idParam(c.req.param('id'));
  const r = id === null ? 'not_found' : await votePoll(c.get('deps'), c.env, await viewer(c), id, c.req.valid('json').option);
  return typeof r === 'string' ? c.json({ error: r }, r === 'invalid' ? 400 : 404) : c.json<PollDto>(r);
});

engageApi.put('/posts/:id/save', body(z.object({ saved: z.boolean() }).strict()), async c => {
  const id = idParam(c.req.param('id'));
  return id !== null && await setSaved(c.get('deps'), await viewer(c), id, c.req.valid('json').saved) ? c.json({ saved: c.req.valid('json').saved }) : notFound(c);
});
engageApi.get('/saved', async c => {
  const v = await viewer(c);
  const d = c.get('deps');
  return c.json<{ posts: UserPostDto[] }>({ posts: await renderUserPosts(d, c.env, await savedRows(d.db, v), v) });
});

engageApi.put('/posts/:id/pin', body(z.object({ pinned: z.boolean() }).strict()), async c => {
  const id = idParam(c.req.param('id'));
  const r = id === null ? 'not_found' : await setPinned(c.get('deps'), await viewer(c), id, c.req.valid('json').pinned);
  return r === 'ok' ? c.json({ pinned: c.req.valid('json').pinned }) : c.json({ error: r }, r === 'forbidden' ? 403 : 404);
});
