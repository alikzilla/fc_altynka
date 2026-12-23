import { COMMENT_TEXT_MAX, FEED_REACTIONS, POLL_OPTION_MAX, POLL_OPTIONS_MAX, POST_AUDIENCES, POST_MEDIA_MAX, POST_TEXT_MAX, type ActivityDto, type PostPageDto, type UserPostDto } from '@altynka/core';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../auth/middleware';
import { listActivity, markActivityRead } from '../domain/activity';
import { addComment, canComment, deleteComment, listComments, resolveTarget } from '../domain/comments';
import { matchPost } from '../domain/feed';
import { signedUrl, uploadMedia } from '../domain/media';
import { activeMemberships } from '../domain/members';
import {
  authorPostRows, createPost, deletePost, editPost, postsEnabled, renderUserPosts, setPostReaction, viewerOf, visiblePost,
} from '../domain/posts';
import { socialEnabled } from '../domain/visibility';
import { makeTgClient } from '../telegram/client';
import { body, idParam } from './validate';

/**
 * Свои посты, фото, комментарии и «Активность» (openspec/changes/user-posts). Пока флаг `USER_POSTS_ENABLED`
 * выключен, этих маршрутов как будто нет.
 */
export const postsApi = new Hono<AppEnv>();
const PATHS = ['/media', '/posts', '/posts/*', '/match-posts/*', '/users/:id/posts', '/activity', '/activity/*'];
for (const path of PATHS) {
  postsApi.use(path, async (c, next) => {
    if (!postsEnabled(c.env)) return c.json({ error: 'not_found' }, 404);
    await next();
  });
}

type C = Context<AppEnv>;
async function viewer(c: C) {
  const groups = await activeMemberships(c.get('deps').db, c.env, c.get('user'));
  return { v: viewerOf(c.get('user').id, groups, socialEnabled(c.env)), communityIds: groups.map(g => g.community.id) };
}

/** Фото: сырой JPEG в теле, мини-апп уже уменьшил его и убрал метаданные. */
postsApi.post('/media', async c => {
  if (!(c.req.header('content-type') ?? '').startsWith('image/jpeg')) return c.json({ error: 'bad_image' }, 400);
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  const r = await uploadMedia(c.get('deps'), c.get('user').id, bytes);
  if (typeof r === 'string') return c.json({ error: r }, r === 'too_many' ? 429 : r === 'too_large' ? 413 : 400);
  return c.json({ id: r.id, width: r.width, height: r.height, url: await signedUrl(c.env, r.key, c.get('deps').now) });
});

const newPost = z.object({
  text: z.string().max(POST_TEXT_MAX * 2),
  mediaIds: z.array(z.number().int().positive()).max(POST_MEDIA_MAX),
  audience: z.enum(POST_AUDIENCES),
  communityId: z.number().int().positive().optional(),
  story: z.boolean().optional(),
  poll: z.array(z.string().max(POLL_OPTION_MAX * 2)).max(POLL_OPTIONS_MAX * 2).optional(),
}).strict();

const ERROR_STATUS = { empty: 400, too_long: 400, bad_poll: 400, forbidden: 403, audience: 409, too_many: 429, not_found: 404, blocked: 403 } as const;
const fail = (c: C, error: keyof typeof ERROR_STATUS) => c.json({ error }, ERROR_STATUS[error]);

postsApi.post('/posts', body(newPost), async c => {
  const { v } = await viewer(c);
  const d = c.get('deps');
  const r = await createPost(d, v, c.req.valid('json'));
  if (typeof r === 'string') return fail(c, r);
  const post = await visiblePost(d.db, v, r.id);
  return c.json<{ post: UserPostDto }>({ post: (await renderUserPosts(d, c.env, [post!], v))[0] }, 201);
});

postsApi.patch('/posts/:id', body(z.object({ text: z.string().max(POST_TEXT_MAX * 2) }).strict()), async c => {
  const id = idParam(c.req.param('id'));
  const { v } = await viewer(c);
  const d = c.get('deps');
  const r = id === null ? 'not_found' : await editPost(d, v, id, c.req.valid('json').text);
  if (r !== 'ok') return fail(c, r);
  return c.json<{ post: UserPostDto }>({ post: (await renderUserPosts(d, c.env, [(await visiblePost(d.db, v, id!))!], v))[0] });
});

postsApi.delete('/posts/:id', async c => {
  const id = idParam(c.req.param('id'));
  const { v } = await viewer(c);
  const r = id === null ? 'not_found' : await deletePost(c.get('deps'), v, id);
  return r === 'ok' ? c.json({ ok: true }) : fail(c, r);
});

postsApi.put('/posts/:id/reaction', body(z.object({ reaction: z.enum(FEED_REACTIONS).nullable() })), async c => {
  const id = idParam(c.req.param('id'));
  const { v } = await viewer(c);
  const r = id === null ? null : await setPostReaction(c.get('deps'), v, id, c.req.valid('json').reaction);
  return r ? c.json(r) : fail(c, 'not_found');
});

/** Посты игрока от себя: соигроку по группе — все, постороннему — «Все» при открытом профиле. */
postsApi.get('/users/:id/posts', async c => {
  const id = idParam(c.req.param('id'));
  if (id === null) return fail(c, 'not_found');
  const { v } = await viewer(c);
  const d = c.get('deps');
  return c.json<{ posts: UserPostDto[] }>({ posts: await renderUserPosts(d, c.env, await authorPostRows(d.db, v, id), v) });
});

/** Экран поста: `/posts/:id` — свой пост, `/match-posts/:id` — пост о матче. */
for (const [prefix, source] of [['/posts', 'user'], ['/match-posts', 'match']] as const) {
  const target = async (c: C) => {
    const id = idParam(c.req.param('id') ?? '');
    if (id === null) return null;
    const { v, communityIds } = await viewer(c);
    const t = await resolveTarget(c.get('deps'), v, source, id, communityIds);
    return t ? { v, t, communityIds, id } : null;
  };

  postsApi.get(`${prefix}/:id`, async c => {
    const found = await target(c);
    if (!found) return fail(c, 'not_found');
    const { v, t, communityIds, id } = found;
    const d = c.get('deps');
    const post: PostPageDto['post'] = t.kind === 'user_post'
      ? { source: 'user', item: (await renderUserPosts(d, c.env, [t.post], v))[0] }
      : { source: 'match', item: (await matchPost(d, id, v.id, communityIds, v.social))!.dto };
    return c.json<PostPageDto>({ post, comments: await listComments(d.db, v, t), canComment: await canComment(d.db, v, t) });
  });

  postsApi.get(`${prefix}/:id/comments`, async c => {
    const found = await target(c);
    if (!found) return fail(c, 'not_found');
    const before = idParam(c.req.query('before') ?? '');
    return c.json(await listComments(c.get('deps').db, found.v, found.t, before ?? undefined));
  });

  postsApi.post(`${prefix}/:id/comments`, body(z.object({ text: z.string().max(COMMENT_TEXT_MAX * 2) }).strict()), async c => {
    const found = await target(c);
    if (!found) return fail(c, 'not_found');
    const r = await addComment(c.get('deps'), makeTgClient(c.env), c.env, found.v, found.t, c.req.valid('json').text);
    return typeof r === 'string' ? fail(c, r) : c.json(r, 201);
  });

  postsApi.delete(`${prefix}/:id/comments/:commentId`, async c => {
    const found = await target(c);
    const commentId = idParam(c.req.param('commentId'));
    if (!found || commentId === null) return fail(c, 'not_found');
    const r = await deleteComment(c.get('deps'), found.v, found.t, commentId);
    return r === 'ok' ? c.json({ ok: true }) : fail(c, r);
  });
}

postsApi.get('/activity', async c => c.json<ActivityDto>(await listActivity(c.get('deps').db, c.get('user').id)));
postsApi.post('/activity/read', async c => {
  await markActivityRead(c.get('deps'), c.get('user').id);
  return c.json({ ok: true });
});
