import type { ActivityDto, CommentsDto, FeedDto, MeDto, PostPageDto, TeamPageDto, UserPostDto } from '@altynka/core';
import { SELF } from 'cloudflare:test';
import { eq } from 'drizzle-orm';
import { comments, feedPosts, media, userPosts, users } from '../../src/db/schema';
import { deleteMyData } from '../../src/domain/privacy';
import { resolveReport, restoreReport } from '../../src/domain/safety';
import { cleanupOrphanMedia, jpegSize } from '../../src/domain/media';
import { flushCommentNotices } from '../../src/domain/comments';
import { apiRequest, db, seedUser, signInitData } from '../helpers';
import { setupApiWorld, teardownApiWorld, type ApiWorld } from './setup';
import { FakeSync } from '../fakes/fakeSync';

let w: ApiWorld;
const stranger = { id: 3003, first_name: 'Чужой' };
let strangerId: number;
beforeEach(async () => {
  w = await setupApiWorld();
  strangerId = (await seedUser('Чужой', { tgId: 3003 })).id;
});
afterEach(teardownApiWorld);

type As = { id: number; first_name: string };
const get = async <T>(path: string, as: As) => { const r = await apiRequest(path, { as }); return { status: r.status, body: await r.json() as T }; };
const send = (method: string, path: string, as: As, body?: unknown) => apiRequest(path, { method, as, body });
const write = async (as: As, body: Record<string, unknown>) => {
  const r = await send('POST', '/api/posts', as, { mediaIds: [], audience: 'groups', ...body });
  return { status: r.status, body: await r.json() as { post: UserPostDto; error?: string } };
};

/** Самый маленький JPEG, который понимает `jpegSize`: только SOF0 с размером 32×16. */
function tinyJpeg(width = 32, height = 16): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
}
async function upload(as: As, bytes: Uint8Array, type = 'image/jpeg') {
  const auth = `tma ${await signInitData(as, 'test-token', Math.floor(Date.now() / 1000))}`;
  const r = await SELF.fetch('https://altynka.test/api/media', { method: 'POST', headers: { Authorization: auth, 'content-type': type }, body: bytes });
  return { status: r.status, body: await r.json() as { id: number; url: string; width: number; height: number; error?: string } };
}

test('jpegSize reads the frame size and refuses other bytes', () => {
  expect(jpegSize(tinyJpeg())).toEqual({ width: 32, height: 16 });
  expect(jpegSize(new TextEncoder().encode('<svg></svg>'))).toBeNull();
});

test('a player writes a post with a photo; teammates see it in the feed, a stranger does not', async () => {
  const photo = await upload(w.player, tinyJpeg());
  expect(photo.status).toBe(200);
  expect(photo.body).toMatchObject({ width: 32, height: 16 });
  // Фото отдаётся только по подписанной ссылке.
  const img = await SELF.fetch(`https://altynka.test${photo.body.url}`);
  expect(img.status).toBe(200);
  expect(img.headers.get('content-type')).toBe('image/jpeg');
  expect((await SELF.fetch(`https://altynka.test${photo.body.url.replace(/s=[^&]+/, 's=bad')}`)).status).toBe(404);

  const created = await write(w.player, { text: '  Отличная игра сегодня!  ', mediaIds: [photo.body.id] });
  expect(created.status).toBe(201);
  expect(created.body.post).toMatchObject({ text: 'Отличная игра сегодня!', audience: 'groups', comments: 0, canEdit: true, canDelete: true,
    author: { name: 'Игрок' }, team: null });
  expect(created.body.post.media).toHaveLength(1);

  const feed = (await get<FeedDto>('/api/feed', w.org)).body;
  expect(feed.userPosts?.map(p => p.text)).toEqual(['Отличная игра сегодня!']);
  expect(feed.userPosts?.[0]).toMatchObject({ canEdit: false, canDelete: false });
  expect((await get<FeedDto>('/api/feed', stranger)).body.userPosts).toEqual([]);
  expect((await get(`/api/posts/${created.body.post.id}`, stranger)).status).toBe(404);
  // Фото нельзя прикрепить второй раз и чужое фото — тоже.
  expect((await write(w.org, { text: '', mediaIds: [photo.body.id] })).body.error).toBe('empty');
});

test('uploads refuse non-JPEG bytes and oversized frames', async () => {
  expect((await upload(w.player, new TextEncoder().encode('GIF89a......................'), 'image/jpeg')).body.error).toBe('bad_image');
  expect((await upload(w.player, tinyJpeg(), 'image/png')).body.error).toBe('bad_image');
  expect((await upload(w.player, tinyJpeg(4000, 16))).body.error).toBe('bad_image');
});

test('«Все» needs an open profile; then a follower sees the post in «Подписки»', async () => {
  expect((await write(w.player, { text: 'Всем привет', audience: 'public' })).body.error).toBe('audience');
  await send('PATCH', '/api/me', w.player, { profileVisibility: 'public' });
  const created = await write(w.player, { text: 'Всем привет', audience: 'public' });
  expect(created.status).toBe(201);
  await send('PUT', `/api/follows/user/${w.playerUserId}`, stranger);
  const following = (await get<FeedDto>('/api/feed?tab=following', stranger)).body;
  expect(following.userPosts?.map(p => p.text)).toEqual(['Всем привет']);
  expect((await get<{ posts: UserPostDto[] }>(`/api/users/${w.playerUserId}/posts`, stranger)).body.posts).toHaveLength(1);
  // Закрыл профиль — пост «Все» пропал у посторонних, но остался у своих.
  await send('PATCH', '/api/me', w.player, { profileVisibility: 'groups' });
  expect((await get<FeedDto>('/api/feed?tab=following', stranger)).body.userPosts).toEqual([]);
  expect((await get<FeedDto>('/api/feed', w.org)).body.userPosts).toHaveLength(1);
  // Подписка попала в «Активность» игрока.
  const act = (await get<ActivityDto>('/api/activity', w.player)).body;
  expect(act.items.map(i => i.kind)).toEqual(['follow']);
});

test('only organizers post for the team; the team page shows the post without the author to strangers', async () => {
  expect((await write(w.player, { text: 'От команды', communityId: w.communityId })).status).toBe(403);
  const created = await write(w.org, { text: 'Сбор в субботу', communityId: w.communityId });
  expect(created.status).toBe(201);
  expect(created.body.post).toMatchObject({ team: { id: w.communityId, title: 'Футбол' }, author: { name: 'Орг' } });
  // Админ группы удаляет пост команды, игрок — нет.
  const page = (await get<TeamPageDto>(`/api/teams/${w.communityId}`, w.player)).body;
  expect(page.userPosts?.map(p => [p.text, p.canDelete])).toEqual([['Сбор в субботу', false]]);
  await send('PATCH', `/api/communities/${w.communityId}/visibility`, w.admin, { public: true });
  const open = await write(w.org, { text: 'Ищем соперников', communityId: w.communityId, audience: 'public' });
  expect(open.status).toBe(201);
  const seen = (await get<TeamPageDto>(`/api/teams/${w.communityId}`, stranger)).body;
  expect(seen.userPosts?.map(p => [p.text, p.author])).toEqual([['Ищем соперников', null]]);
  expect((await send('DELETE', `/api/posts/${open.body.post.id}`, w.player)).status).toBe(403);
  expect((await send('DELETE', `/api/posts/${open.body.post.id}`, w.admin)).status).toBe(200);
  expect((await get(`/api/posts/${open.body.post.id}`, w.org)).status).toBe(404);
});

test('edit, reactions and the daily limit', async () => {
  const { body: { post } } = await write(w.player, { text: 'Было' });
  expect((await send('PATCH', `/api/posts/${post.id}`, w.org, { text: 'Чужая правка' })).status).toBe(404);
  const edited = await (await send('PATCH', `/api/posts/${post.id}`, w.player, { text: 'Стало' })).json() as { post: UserPostDto };
  expect(edited.post).toMatchObject({ text: 'Стало', editedAt: w.clock.now });
  const reacted = await (await send('PUT', `/api/posts/${post.id}/reaction`, w.org, { reaction: 'fire' })).json();
  expect(reacted).toEqual({ reactions: { fire: 1, good: 0, bad: 0 }, myReaction: 'fire' });
  await send('PUT', `/api/posts/${post.id}/reaction`, w.admin, { reaction: 'good' });
  const act = (await get<ActivityDto>('/api/activity', w.player)).body;
  expect(act.items).toHaveLength(1);
  expect(act.items[0]).toMatchObject({ kind: 'reaction', others: 1, unread: true, target: { kind: 'user_post', id: post.id } });
  expect((await get<MeDto>('/api/me', w.player)).body.posts).toEqual({ unreadActivity: 1 });
  await send('POST', '/api/activity/read', w.player);
  expect((await get<MeDto>('/api/me', w.player)).body.posts).toEqual({ unreadActivity: 0 });
  for (let i = 1; i < 10; i++) expect((await write(w.player, { text: `пост ${i}` })).status).toBe(201);
  expect((await write(w.player, { text: 'одиннадцатый' })).body.error).toBe('too_many');
});

test('comments: reply by name, delete rights, block and DM window', async () => {
  await db().update(users).set({ pmAvailable: true, notificationsEnabled: true });
  const { body: { post } } = await write(w.player, { text: 'Кто в субботу?' });
  const c1 = await send('POST', `/api/posts/${post.id}/comments`, w.org, { text: 'Я буду' });
  expect(c1.status).toBe(201);
  // Автору поста — сразу личное сообщение со ссылкой на обсуждение.
  expect(w.tg.sent.filter(m => m.chatId === 2002)).toHaveLength(1);
  expect(w.tg.sent[0].keyboard?.inline_keyboard[0][0]).toMatchObject({ text: 'Открыть обсуждение' });
  await send('POST', `/api/posts/${post.id}/comments`, w.admin, { text: 'Орг, а во сколько?' });
  // Второй комментарий за полчаса копится; ответ по имени уходит Оргу.
  expect(w.tg.sent.filter(m => m.chatId === 2002)).toHaveLength(1);
  expect(w.tg.sent.filter(m => m.chatId === 2001).map(m => m.html)).toEqual([expect.stringContaining('ответил(а) тебе')]);
  const orgActivity = (await get<ActivityDto>('/api/activity', w.org)).body;
  expect(orgActivity.items.map(i => [i.kind, i.preview])).toEqual([['reply', 'Орг, а во сколько?']]);

  w.clock.now += 31 * 60_000;
  await flushCommentNotices({ db: db(), now: w.clock.now, sync: new FakeSync() }, w.tg, { BOT_USERNAME: 'bot', MINIAPP_SHORT_NAME: 'app' });
  expect(w.tg.sent.filter(m => m.chatId === 2002).at(-1)?.html).toBe('В обсуждении твоего поста ещё 1 комментарий.');

  const page = (await get<PostPageDto>(`/api/posts/${post.id}`, w.player)).body;
  expect(page.canComment).toBe(true);
  expect(page.comments.comments.map(c => [c.text, c.canDelete])).toEqual([['Я буду', true], ['Орг, а во сколько?', true]]);
  const orgView = (await get<PostPageDto>(`/api/posts/${post.id}`, w.org)).body.comments.comments;
  expect(orgView.map(c => c.canDelete)).toEqual([true, false]);
  expect((await send('DELETE', `/api/posts/${post.id}/comments/${orgView[1].id}`, w.org)).status).toBe(403);
  expect((await send('DELETE', `/api/posts/${post.id}/comments/${orgView[1].id}`, w.player)).status).toBe(200);
  const after = (await get<CommentsDto>(`/api/posts/${post.id}/comments`, w.org)).body.comments;
  expect(after[1]).toMatchObject({ deleted: true, text: '', author: null });

  // Блокировка: заблокированный не пишет и не видит комментарии заблокировавшего.
  await send('PUT', `/api/blocks/${(await db().select().from(users).where(eq(users.tgId, 2001)))[0].id}`, w.player);
  expect((await send('POST', `/api/posts/${post.id}/comments`, w.org, { text: 'ещё' })).status).toBe(403);
  expect((await get<FeedDto>('/api/feed', w.player)).body.userPosts?.[0].comments).toBe(1);
});

test('match posts take comments keyed by match and slot', async () => {
  const created = await send('POST', '/api/events', w.org, { date: '2026-11-07', communityId: w.communityId });
  const { id: eventId } = await created.json() as { id: number };
  const [row] = await db().insert(feedPosts).values({ communityId: w.communityId, eventId, kind: 'winner', slot: 'winner', variant: 0,
    text: 'Победили синие', highlightsJson: '[]', userId: w.playerUserId, createdAt: w.clock.now, peopleJson: '[]' } as never).returning();
  expect((await send('POST', `/api/match-posts/${row.id}/comments`, w.org, { text: 'Красиво!' })).status).toBe(201);
  expect((await send('POST', `/api/match-posts/${row.id}/comments`, stranger, { text: 'Чужой' })).status).toBe(404);
  const page = (await get<PostPageDto>(`/api/match-posts/${row.id}`, w.player)).body;
  expect(page.post).toMatchObject({ source: 'match', item: { text: 'Победили синие', comments: 1 } });
  // Активность автора ведёт на текущую строку ленты, даже когда пост переписали.
  await db().delete(feedPosts).where(eq(feedPosts.id, row.id));
  const [again] = await db().insert(feedPosts).values({ communityId: w.communityId, eventId, kind: 'winner', slot: 'winner', variant: 1,
    text: 'Победили синие!', highlightsJson: '[]', userId: w.playerUserId, createdAt: w.clock.now, peopleJson: '[]' } as never).returning();
  const act = (await get<ActivityDto>('/api/activity', w.player)).body;
  expect(act.items.map(i => i.target)).toEqual([{ kind: 'feed', id: again.id }]);
  expect((await get<PostPageDto>(`/api/match-posts/${again.id}`, w.player)).body.comments.comments.map(c => c.text)).toEqual(['Красиво!']);
});

test('reports hide a post or a comment and «Вернуть» restores them', async () => {
  const { body: { post } } = await write(w.player, { text: 'Плохой пост' });
  const comment = await (await send('POST', `/api/posts/${post.id}/comments`, w.org, { text: 'Плохой комментарий' })).json() as { comment: { id: number } };
  expect((await send('POST', '/api/reports', w.admin, { target: 'user_post', id: post.id, reason: 'abuse' })).status).toBe(200);
  expect((await send('POST', '/api/reports', w.admin, { target: 'comment', id: comment.comment.id, reason: 'spam' })).status).toBe(200);
  const reports = await db().all<{ id: number; target_kind: string }>('SELECT id, target_kind FROM reports ORDER BY id' as never);
  const d = { db: db(), now: w.clock.now, sync: new FakeSync() };
  for (const r of reports) await resolveReport(d, r.id, 'hide', 1);
  // Скрытый пост видит только автор, с пометкой.
  expect((await get(`/api/posts/${post.id}`, w.org)).status).toBe(404);
  const own = (await get<PostPageDto>(`/api/posts/${post.id}`, w.player)).body;
  expect(own.post).toMatchObject({ source: 'user', item: { hidden: true } });
  expect(own.comments.comments[0]).toMatchObject({ deleted: true });
  for (const r of reports) await restoreReport(d, r.id);
  expect((await get(`/api/posts/${post.id}`, w.org)).status).toBe(200);
  expect((await get<PostPageDto>(`/api/posts/${post.id}`, w.org)).body.comments.comments[0].text).toBe('Плохой комментарий');
});

test('without the flag the routes do not exist', async () => {
  // vitest.config.ts включает флаг; здесь проверяем, что домен выключает маршруты по значению.
  const { postsEnabled } = await import('../../src/domain/posts');
  expect(postsEnabled({ USER_POSTS_ENABLED: '0' })).toBe(false);
  expect(postsEnabled({ USER_POSTS_ENABLED: '1' })).toBe(true);
});

test('orphan photos are cleaned up after a day', async () => {
  const photo = await upload(w.player, tinyJpeg());
  await cleanupOrphanMedia(db(), w.clock.now + 2 * 86_400_000);
  expect(await db().select().from(media).where(eq(media.id, photo.body.id))).toEqual([]);
});

test('«Удалить мои данные» removes own posts, comments, photos and activity; team posts stay without author', async () => {
  const photo = await upload(w.org, tinyJpeg());
  const own = await write(w.org, { text: 'Мой пост', mediaIds: [photo.body.id] });
  const team = await write(w.org, { text: 'Пост команды', communityId: w.communityId });
  const { body: { post } } = await write(w.player, { text: 'Пост игрока' });
  await send('POST', `/api/posts/${post.id}/comments`, w.org, { text: 'Комментарий орга' });
  await send('PUT', `/api/posts/${post.id}/reaction`, w.org, { reaction: 'fire' });
  const orgId = w.orgUserId;
  await deleteMyData({ db: db(), now: w.clock.now, sync: new FakeSync() }, orgId);
  expect((await db().select().from(userPosts).where(eq(userPosts.id, own.body.post.id)))[0]).toMatchObject({ deletedAt: w.clock.now, text: '' });
  expect((await db().select().from(userPosts).where(eq(userPosts.id, team.body.post.id)))[0]).toMatchObject({ authorUserId: null, text: 'Пост команды' });
  expect(await db().select().from(media)).toEqual([]);
  expect((await db().select().from(comments))[0]).toMatchObject({ authorUserId: null, text: '' });
  expect((await get<ActivityDto>('/api/activity', w.player)).body.items).toEqual([]);
  expect((await get<FeedDto>('/api/feed', w.player)).body.userPosts?.find(p => p.id === post.id)).toMatchObject({ reactions: { fire: 0 } });
});
