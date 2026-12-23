import type { TeamPageDto, FeedDto, PlayerProfileDto, PollDto, StoriesDto, StoryViewersDto, UserPostDto } from '@altynka/core';
import { eq } from 'drizzle-orm';
import { users } from '../../src/db/schema';
import { expiredStories } from '../../src/domain/engage';
import { removePosts } from '../../src/domain/posts';
import { apiRequest, db, seedUser } from '../helpers';
import { setupApiWorld, teardownApiWorld, type ApiWorld } from './setup';

let w: ApiWorld;
const stranger = { id: 3003, first_name: 'Чужой' };
beforeEach(async () => {
  w = await setupApiWorld();
  await seedUser('Чужой', { tgId: 3003 });
});
afterEach(teardownApiWorld);

type As = { id: number; first_name: string };
const get = async <T>(path: string, as: As) => { const r = await apiRequest(path, { as }); return { status: r.status, body: await r.json() as T }; };
const send = (method: string, path: string, as: As, body?: unknown) => apiRequest(path, { method, as, body });
const write = async (as: As, body: Record<string, unknown>) => {
  const r = await send('POST', '/api/posts', as, { mediaIds: [], audience: 'groups', ...body });
  return { status: r.status, body: await r.json() as { post: UserPostDto; error?: string } };
};

test('a story lives 24 hours, stays out of the feed, counts views only for the author and then disappears', async () => {
  const story = await write(w.player, { text: 'Разминка перед игрой', story: true });
  expect(story.status).toBe(201);
  const feed = (await get<FeedDto>('/api/feed', w.org)).body;
  expect(feed.userPosts?.map(p => p.id) ?? []).not.toContain(story.body.post.id);

  const seen = (await get<StoriesDto>('/api/stories', w.org)).body;
  expect(seen.authors).toHaveLength(1);
  expect(seen.authors[0]).toMatchObject({ name: 'Игрок', mine: false, seen: false });
  expect(seen.authors[0].stories[0]).toMatchObject({ text: 'Разминка перед игрой', views: null, viewed: false, canDelete: false });
  expect((await get<StoriesDto>('/api/stories', stranger)).body.authors).toEqual([]);

  expect((await send('POST', `/api/stories/${story.body.post.id}/view`, w.org)).status).toBe(200);
  expect((await send('POST', `/api/stories/${story.body.post.id}/view`, w.player)).status).toBe(200);
  expect((await send('POST', `/api/stories/${story.body.post.id}/view`, stranger)).status).toBe(404);
  expect((await get<StoriesDto>('/api/stories', w.org)).body.authors[0]).toMatchObject({ seen: true });
  const own = (await get<StoriesDto>('/api/stories', w.player)).body.authors[0];
  expect(own).toMatchObject({ mine: true });
  expect(own.stories[0]).toMatchObject({ views: 1, canDelete: true });
  const viewers = await get<StoryViewersDto>(`/api/stories/${story.body.post.id}/viewers`, w.player);
  expect(viewers.body.viewers.map(v => v.name)).toEqual(['Орг']);
  expect((await get(`/api/stories/${story.body.post.id}/viewers`, w.org)).status).toBe(404);

  w.clock.now += 25 * 3_600_000;
  expect((await get<StoriesDto>('/api/stories', w.org)).body.authors).toEqual([]);
  const expired = await expiredStories(db(), w.clock.now);
  expect(expired).toEqual([story.body.post.id]);
  await removePosts(db(), expired, w.clock.now);
  expect(await expiredStories(db(), w.clock.now)).toEqual([]);
});

test('a poll hides results until you vote, lets you change or take back the vote, and refuses bad options', async () => {
  expect((await write(w.player, { text: 'Во сколько?', poll: ['19:00'] })).status).toBe(400);
  expect((await write(w.player, { text: '', poll: ['19:00', '20:00'] })).status).toBe(400);
  expect((await write(w.player, { text: 'Во сколько?', poll: ['19:00', '20:00'], story: true })).status).toBe(400);
  const post = (await write(w.player, { text: 'Во сколько?', poll: [' 19:00 ', '20:00', '21:00'] })).body.post;
  expect(post.poll).toMatchObject({ options: [{ text: '19:00' }, { text: '20:00' }, { text: '21:00' }], total: 0, showResults: true });

  const before = (await get<FeedDto>('/api/feed', w.org)).body.userPosts!.find(p => p.id === post.id)!;
  expect(before.poll).toMatchObject({ showResults: false, myVote: null });
  const voted = await send('PUT', `/api/posts/${post.id}/poll`, w.org, { option: 1 });
  expect(await voted.json()).toMatchObject({ myVote: 1, total: 1, showResults: true, options: [{ votes: 0 }, { votes: 1 }, { votes: 0 }] });
  expect(await (await send('PUT', `/api/posts/${post.id}/poll`, w.org, { option: 2 })).json()).toMatchObject({ myVote: 2, total: 1 });
  expect((await send('PUT', `/api/posts/${post.id}/poll`, w.org, { option: 5 })).status).toBe(400);
  expect((await send('PUT', `/api/posts/${post.id}/poll`, stranger, { option: 0 })).status).toBe(404);
  const back = await (await send('PUT', `/api/posts/${post.id}/poll`, w.org, { option: null })).json() as PollDto;
  expect(back).toMatchObject({ myVote: null, total: 0, showResults: false });
});

test('saved posts are private, popular ranks by reactions and comments, and organizers pin one team post', async () => {
  const quiet = (await write(w.player, { text: 'Тихий пост' })).body.post;
  const loud = (await write(w.org, { text: 'Громкий пост' })).body.post;
  await send('PUT', `/api/posts/${loud.id}/reaction`, w.player, { reaction: 'fire' });
  await send('PUT', `/api/posts/${loud.id}/reaction`, w.admin, { reaction: 'fire' });
  const popular = (await get<FeedDto>('/api/feed?tab=popular', w.player)).body.userPosts!;
  expect(popular.map(p => p.id)).toEqual([loud.id, quiet.id]);

  expect((await send('PUT', `/api/posts/${quiet.id}/save`, w.org, { saved: true })).status).toBe(200);
  expect((await send('PUT', `/api/posts/${quiet.id}/save`, stranger, { saved: true })).status).toBe(404);
  expect((await get<{ posts: UserPostDto[] }>('/api/saved', w.org)).body.posts.map(p => [p.id, p.saved])).toEqual([[quiet.id, true]]);
  expect((await get<{ posts: UserPostDto[] }>('/api/saved', w.player)).body.posts).toEqual([]);
  await send('PUT', `/api/posts/${quiet.id}/save`, w.org, { saved: false });
  expect((await get<{ posts: UserPostDto[] }>('/api/saved', w.org)).body.posts).toEqual([]);

  const first = (await write(w.org, { text: 'Правила сбора', communityId: w.communityId })).body.post;
  const second = (await write(w.org, { text: 'Сбор в субботу', communityId: w.communityId })).body.post;
  expect(first.canPin).toBe(true);
  expect((await send('PUT', `/api/posts/${first.id}/pin`, w.player, { pinned: true })).status).toBe(403);
  expect((await send('PUT', `/api/posts/${quiet.id}/pin`, w.org, { pinned: true })).status).toBe(403);
  expect((await send('PUT', `/api/posts/${first.id}/pin`, w.org, { pinned: true })).status).toBe(200);
  let page = (await get<TeamPageDto>(`/api/teams/${w.communityId}`, w.player)).body.userPosts!;
  expect(page.map(p => [p.id, p.pinned])).toEqual([[first.id, true], [second.id, false]]);
  await send('PUT', `/api/posts/${second.id}/pin`, w.org, { pinned: true });
  page = (await get<TeamPageDto>(`/api/teams/${w.communityId}`, w.player)).body.userPosts!;
  expect(page.map(p => [p.id, p.pinned])).toEqual([[second.id, true], [first.id, false]]);
});

test('the player profile shows how many weeks in a row they played', async () => {
  const profile = (await get<PlayerProfileDto>(`/api/players/${w.playerUserId}`, w.org)).body;
  expect(profile.streakWeeks).toBe(0);
});

test('an open story of a stranger reaches followers only, not everybody', async () => {
  expect((await send('PATCH', '/api/me', stranger, { profileVisibility: 'public' })).status).toBe(200);
  expect((await write(stranger, { text: 'Открытая история', story: true, audience: 'public' })).status).toBe(201);
  expect((await get<StoriesDto>('/api/stories', w.player)).body.authors).toEqual([]);
  const strangerUser = (await db().select().from(users).where(eq(users.tgId, stranger.id)))[0];
  expect((await send('PUT', `/api/follows/user/${strangerUser.id}`, w.player)).status).toBeLessThan(300);
  expect((await get<StoriesDto>('/api/stories', w.player)).body.authors.map(a => a.name)).toEqual(['Чужой']);
});
