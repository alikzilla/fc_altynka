import { FEED_REACTIONS, type FeedDto } from '@altynka/core';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../auth/middleware';
import { hideFeedPost, listFeed, listFollowingFeed, setFeedReaction } from '../domain/feed';
import { socialEnabled } from '../domain/visibility';
import { activeMemberships } from '../domain/members';
import { followingFeedRows, groupFeedRows, postsEnabled, renderUserPosts, viewerOf } from '../domain/posts';
import { popularRows } from '../domain/engage';
import { body, idParam } from './validate';

export const feedApi = new Hono<AppEnv>();

/** News of every group the person belongs to; a group they left disappears from their feed. */
feedApi.get('/feed', async c => {
  // «Подписки»: открытые команды и игроки, на которых подписан человек (соцсеть включена).
  const d = c.get('deps');
  const following = c.req.query('tab') === 'following';
  if (following && !socialEnabled(c.env)) return c.json({ error: 'not_found' }, 404);
  const groups = await activeMemberships(d.db, c.env, c.get('user'));
  // «Популярное»: только свои посты, по реакциям, комментариям и свежести (openspec/changes/social-mechanics).
  if (c.req.query('tab') === 'popular') {
    if (!postsEnabled(c.env)) return c.json({ error: 'not_found' }, 404);
    const v = viewerOf(c.get('user').id, groups, socialEnabled(c.env));
    return c.json<FeedDto>({ posts: [], userPosts: await renderUserPosts(d, c.env, await popularRows(d.db, v, d.now), v) });
  }
  const feed = following ? await listFollowingFeed(d, c.get('user').id)
    : await listFeed(d, groups.map(m => ({ id: m.community.id, title: m.community.title })), c.get('user').id);
  // Свои посты идут отдельным списком; мини-апп сливает его с постами о матчах по времени.
  if (postsEnabled(c.env)) {
    const v = viewerOf(c.get('user').id, groups, socialEnabled(c.env));
    feed.userPosts = await renderUserPosts(d, c.env, await (following ? followingFeedRows(d.db, v) : groupFeedRows(d.db, v)), v);
  }
  return c.json<FeedDto>(feed);
});

/** One reaction per person: a value sets or replaces it, null removes it. */
feedApi.put('/feed/:id/reaction', body(z.object({ reaction: z.enum(FEED_REACTIONS).nullable() })), async c => {
  const id = idParam(c.req.param('id'));
  const groups = await activeMemberships(c.get('deps').db, c.env, c.get('user'));
  const result = id === null ? null : await setFeedReaction(c.get('deps'), id, c.get('user').id, groups.map(m => m.community.id), c.req.valid('json').reaction, socialEnabled(c.env));
  return result ? c.json(result) : c.json({ error: 'not_found' }, 404);
});

/** Only an admin of the post's own group removes it; for everybody else it stays as it was. */
feedApi.delete('/feed/:id', async c => {
  const id = idParam(c.req.param('id'));
  const groups = await activeMemberships(c.get('deps').db, c.env, c.get('user'));
  const result = id === null ? 'not_found' : await hideFeedPost(c.get('deps'), id, c.get('user').id,
    groups.map(m => m.community.id), groups.filter(m => m.role === 'admin').map(m => m.community.id));
  return result === 'ok' ? c.json({ ok: true }) : c.json({ error: result }, result === 'forbidden' ? 403 : 404);
});
