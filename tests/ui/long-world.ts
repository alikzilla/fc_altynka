import type { Locator, Page } from '@playwright/test';
import { aggregatePlayerStatistics } from '../../packages/core/src/playerStatistics';
import { expect } from './fixtures';

/**
 * Worst case for width: names and titles without a single space, the largest amounts, every kind of task and post.
 * Shared by horizontal-scroll.spec.ts (sideways scrolling at 320px) and mono-themes.spec.ts (contrast in every theme).
 * Synthetic data; nothing reaches the bot or D1.
 */
export const LONG = 'АлександрКонстантинопольский';
export const name = (i: number) => `${LONG}${i}`;
const group = { id: 1, title: 'ФутболПоСубботамВШколеАксайИДрузьяКоманды' };
const other = { id: 2, title: 'ВтораяГруппаСОченьДлиннымНазваниемБезПробелов' };
export const place = 'КрытыйМанежСОченьДлиннымНазваниемПлощадки · УлицаДлиннаяулицаБезПробелов150';
const phone = '+77071234567';
const at = (iso: string) => Date.parse(iso);
const now = at('2026-11-08T10:00:00+05:00');

const signup = (i: number, patch: object = {}) => ({ id: i, seq: i, name: name(i), userId: i, photoUrl: null, guestOfName: null, invitedByUserId: null, level: 5, kaspiPhone: phone, ...patch });
const main = [signup(1), ...Array.from({ length: 8 }, (_, i) => signup(i + 2)), signup(10, { userId: null, guestOfName: name(1), invitedByUserId: 1 })];
const reserve = [signup(11), signup(12, { userId: null, guestOfName: name(2), invitedByUserId: 2 })];
const base = { teamMatchId: 1, community: group, viewerRole: 'admin', date: '2026-11-08', startTime: '21:00', durationHours: 2, place, limit: 10, mainCount: main.length, reserveCount: reserve.length, my: 'main', myReservePosition: null, serverNow: now,
  comment: `Берём${'ОченьДлинныйКомментарийБезПробелов'.repeat(3)}`, main, reserve, teams: null, bill: null };
const teams = { teamCount: 2, teams: [main.slice(0, 5).map(s => s.id), main.slice(5).map(s => s.id)], publishedAt: now, stale: false, colors: ['red', 'blue'], colorsRevision: 0 };
const lines = main.filter(s => s.userId !== null).map((s, i) => ({ id: 100 + i, userId: s.userId, name: s.name, units: i === 1 ? 2 : 1, amount: i === 1 ? 1_999_998 : 999_999, paidAmount: i === 2 ? 999_999 : i === 3 ? 500_000 : null, state: i === 2 ? 'paid' : i === 3 ? 'underpaid' : 'unpaid', due: i === 2 ? 0 : i === 3 ? 499_999 : 999_999 }));
const bill = { id: 7, receiver: { userId: 1, name: name(1), kaspiPhone: phone }, fieldAmount: 9_999_999, extras: [{ label: 'ВодаИМанишкиИЕщёЧтоТоОченьДлинное', amount: 9_999_999 }], total: 19_999_998, share: 999_999, status: 'open', participantSignupIds: main.map(s => s.id), lines };
const events: Record<number, object> = {
  1: { ...base, id: 1, status: 'collecting', startTime: null, durationHours: null },
  2: { ...base, id: 2, status: 'scheduled', teams },
  3: { ...base, id: 3, status: 'billing', teams, bill },
  4: { ...base, id: 4, status: 'closed', teams, bill: { ...bill, status: 'closed', lines: lines.map(l => ({ ...l, paidAmount: l.amount, state: 'paid', due: 0 })) },
    review: { state: 'open', canFinish: false, completedAt: now, closesAt: now + 72 * 3600000, gameScore: null } },
};
const summary = (id: number) => { const { main: _m, reserve: _r, teams: _t, bill: _b, comment: _c, ...rest } = events[id] as Record<string, unknown>; return rest; };
const statistics = { ...aggregatePlayerStatistics([]), meetings: 999, games: 9999, goals: 999, assists: 999, wins: 999, draws: 99, losses: 99, winPercentage: 100, bestGoalsInMeeting: 99, hatTricks: 99 };
const player = (i: number) => ({ userId: i, displayName: name(i), photoUrl: null, playingPosition: 'midfielder', dominantFoot: 'right', rating: { value: 9.9, initial: 5, selfAssessment: null, matchesCount: 99 }, injured: i === 3 });
const profile = (i: number) => ({ ...player(i), telegramUsername: `user${'_long'.repeat(8)}`, role: 'organizer', statistics, gameHistory: [], pinnedAchievement: 'scorer',
  history: [3, 4].map(id => ({ eventId: id, date: '2026-11-01', place, score: 9.9, community: group, protocolVersion: 1 })) });
const post = (id: number, kind: string, text: string, patch: object = {}) => ({ id, kind, text, highlights: [LONG], createdAt: now - 3600000, eventId: 4, eventDate: '2026-11-08', community: group, userId: null, teamColor: null, player: null, reactions: { fire: 999, good: 999, bad: 999 }, myReaction: 'fire', ...patch });
const day = (offset: number) => new Date(now + offset * 86_400_000).toISOString().slice(0, 10);
const review = { state: 'open', canFinish: false, canClose: true, completedAt: now, closesAt: now + 72 * 3600000, serverNow: now, gameScore: null, ownSubmission: null, awards: null,
  participants: main.filter(s => s.userId !== null).map(s => ({ userId: s.userId, name: s.name, photoUrl: null, score: null, voted: s.id % 2 === 0, stats: { games: 99, goals: 99, assists: 99, wins: 99, draws: 9, losses: 9, assistsTracked: true } })) };

/** Closed vote: a shared MVP would leave one runner-up, so here one MVP and two runners-up with the longest names. */
const person = (i: number) => ({ userId: i, name: name(i), photoUrl: null });
const closedReview = { ...review, state: 'closed', closesAt: now - 3600000, canClose: false, gameScore: 9.9,
  participants: review.participants.map(p => ({ ...p, score: 9.9 })),
  awards: { mvp: { winners: [person(2)], votes: 999, points: 9999, contenders: [{ ...person(3), points: 9990, place: 2 }, { ...person(4), points: 9980, place: 3 }] },
    forward: { winners: [person(2), person(3)], votes: 999 }, midfielder: null, defender: { winners: [person(4)], votes: 999 }, goalkeeper: null } };

function me(role: 'admin' | 'player', theme: string, social: boolean) {
  return { ...(social ? { posts: { unreadActivity: 99 }, find: { city: 'Усть-Каменогорск', teams: role === 'admin' ? [{ ...group, city: 'Усть-Каменогорск' }, { id: 99, title: `${LONG}Команда`, city: null }] : [] } } : {}), ...(social ? { social: { profileVisibility: 'public', moderationHidden: false, teams: role === 'admin' ? [{ ...group, public: true, moderationHidden: false }, { id: 99, title: `${LONG}Команда`, public: false, moderationHidden: false }] : [] } } : {}), userId: 1, displayName: name(1), kaspiPhone: phone, profileCompleted: true, playingPosition: 'midfielder', dominantFoot: 'right', pinnedAchievement: 'scorer', theme,
    notifications: { enabled: true, available: false }, rating: { value: 9.9, initial: 5, matchesCount: 99, selfAssessment: { teamwork: 7, dribbling: 6, technique: 7, shooting: 5, stamina: 7, physical: 6, passing: 8, defending: 6 } },
    communities: [{ ...group, role }, { ...other, role: 'player' }], telegram: { firstName: LONG, lastName: LONG, username: `user${'_long'.repeat(8)}`, photoUrl: null } };
}

const stranger = { id: 50, title: `${LONG}Открытая` };
const socialProfile = { followers: 99_999, following: false, canFollow: true, stranger: true, openTeams: [stranger] };
const teamPage = { community: stranger, member: false, matches: 9999, followers: 99_999, following: false, hiddenPlayers: 999,
  players: [6, 7, 8].map(i => ({ userId: i, name: name(i), photoUrl: null, playingPosition: 'goalkeeper', dominantFoot: 'left', rating: { value: 9.9, initial: 5, selfAssessment: null, matchesCount: 99 } })),
  results: [{ eventId: 70, date: '2026-11-01', teamCount: 3, games: 99 }, { eventId: 71, date: '2026-10-25', teamCount: 2, games: 9 }],
  posts: [post(70, 'winner', `${LONG} забрали вечер.`, { community: stranger, eventId: 70 })] };

/** Свои посты: длинные имена, длинные слова без пробелов, четыре фото, комментарии. */
const userPost = (id: number, patch: object = {}) => ({ id, author: person(2), team: null, audience: 'public', text: `${LONG} ${LONG}\n${LONG}`.repeat(3),
  media: [1, 2, 3, 4].map(m => ({ id: m, url: `/media/k${m}?e=1&s=x`, width: 1600, height: 900 })), createdAt: now - 3600000, editedAt: now, comments: 999,
  canEdit: true, canDelete: true, hidden: false, reactions: { fire: 999, good: 999, bad: 999 }, myReaction: 'fire', ...patch });
const poll = { options: [1, 2, 3, 4, 5, 6].map(i => ({ text: `${LONG}${i}`.slice(0, 60), votes: 99_999 })), total: 599_994, myVote: 1, showResults: true };
const userPosts = [userPost(77, { saved: true, poll }), userPost(78, { team: { id: group.id, title: group.title }, author: person(3), media: [], hidden: true, pinned: true, canPin: true, saved: false })];
/** Истории: длинные имена и текст без пробелов. */
const storyItem = (id: number, patch: object = {}) => ({ id, text: `${LONG}${LONG}`, media: null, createdAt: now - 3600000, expiresAt: now + 3600000, viewed: false, views: null, canDelete: false, myReaction: null, ...patch });
const stories = { authors: [
  { key: 'u1', name: name(1), photoUrl: null, team: null, userId: 1, mine: true, seen: true, stories: [storyItem(1, { viewed: true, views: 99_999, canDelete: true })] },
  ...[2, 3, 4, 5, 6, 7].map(i => ({ key: `u${i}`, name: name(i), photoUrl: null, team: null, userId: i, mine: false, seen: i > 4, stories: [storyItem(i), storyItem(i + 10)] })),
] };
const comments = { more: true, comments: [2, 3, 4].map(i => ({ id: i, author: person(i), text: `${name(i === 2 ? 3 : 2)}, ${LONG}${LONG}`, createdAt: now - i * 60000, deleted: false, canDelete: true }))
  .concat([{ id: 9, author: null as never, text: '', createdAt: now, deleted: true, canDelete: false }]) };
const activity = { unread: 99, items: (['comment', 'reply', 'reaction', 'follow'] as const).map((kind, i) => ({ id: i + 1, kind, actor: person(i + 2), others: kind === 'reaction' ? 999 : 0,
  target: kind === 'follow' ? { kind: 'user', id: i + 2 } : { kind: 'user_post', id: 77 }, preview: kind === 'follow' ? '' : `${LONG}${LONG}`, createdAt: now - i * 3600000, unread: i < 2 })) };

/** «Найти игру»: длинные названия, места и тексты без пробелов. */
const openGames = { city: 'Усть-Каменогорск', games: [null, 'pending', 'approved'].map((myRequest, i) => ({ eventId: 80 + i, community: { ...stranger, city: 'Усть-Каменогорск' },
  date: day(i + 1), startTime: '20:00', durationHours: 2, place: `${place}${LONG}`, signedUp: 99, limit: 99, spots: 10, myRequest, member: false })) };
const wanted = { city: 'Усть-Каменогорск', ads: [true, false].map((mine, i) => ({ id: 90 + i, kind: i ? 'player' : 'team', author: person(i + 2), team: i ? null : stranger,
  city: 'Усть-Каменогорск', position: 'goalkeeper', text: `${LONG}${LONG} ${LONG}`, createdAt: now - 3600000, expiresAt: now + 86400000, responses: 999, mine, responded: false })) };
const requests = { openSpots: 10, taken: 1, requests: [6, 7].map((i, k) => ({ id: i, status: k ? 'approved' : 'pending', createdAt: now,
  user: { userId: i, name: name(i), photoUrl: null, playingPosition: 'goalkeeper', rating: { value: 9.9, matchesCount: 99 }, username: null } })) };

/** Матчи команд: самые длинные названия и счета. */
const teamRef = (id: number, title: string) => ({ id, title, city: 'Усть-Каменогорск' });
const teamMatch = (id: number, status: string, patch: object = {}) => ({ id, home: teamRef(group.id, group.title), away: teamRef(50, stranger.title), status, date: day(id), startTime: '20:00',
  place: `${place}${LONG}`, message: `${LONG}${LONG}`, homeReport: null, awayReport: null, score: null, side: 'home', myEventId: 1, canReport: false, createdAt: now, ...patch });
const teamMatchList = { incoming: [teamMatch(1, 'pending', { side: 'away' })], outgoing: [teamMatch(2, 'pending')], upcoming: [teamMatch(3, 'accepted')],
  played: [teamMatch(4, 'disputed', { homeReport: [99, 98], awayReport: [98, 99], canReport: true }), teamMatch(5, 'confirmed', { homeReport: [99, 99], score: [99, 99] })] };
const league = { city: 'Усть-Каменогорск', rows: [1, 2, 3].map(place => ({ team: { ...teamRef(49 + place, `${stranger.title}${place}`), players: 999 }, place, rating: 1999 - place, played: 999, won: 333, drawn: 333, lost: 333, goalsFor: 9999, goalsAgainst: 9999, points: 1332 })) };

export async function longWorld(page: Page, role: 'admin' | 'player', { theme = 'dark', social = false }: { theme?: 'dark' | 'light' | 'black' | 'white'; social?: boolean } = {}) {
  await page.clock.setFixedTime(new Date(now));
  await page.route('https://telegram.org/**', r => r.fulfill({ body: '' }));
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url()), path = url.pathname, method = route.request().method();
    const json = (body: unknown) => route.fulfill({ json: body });
    if (method !== 'GET') return json({ kind: 'ok' });
    if (path === '/api/me') return json(me(role, theme, social));
    if (social && path === '/api/feed' && url.searchParams.get('tab') === 'following') return json({ posts: teamPage.posts });
    if (social && path === '/api/discover/suggestions') return json({ teams: [{ ...stranger, id: 51, players: 999, following: false }], players: teamPage.players.slice(1).map(p => ({ ...p, following: false })) });
    if (social && path === '/api/follows') return json({ teams: [{ ...stranger, players: 999, following: true }], players: teamPage.players.slice(0, 1).map(p => ({ ...p, following: true })) });
    if (social && path === '/api/discover') return json({ teams: [{ ...stranger, players: 999, following: false }], players: teamPage.players.map(p => ({ ...p, following: false })) });
    if (social && path === '/api/teams/50') return json(teamPage);
    if (social && path === '/api/posts/77') return json({ post: { source: 'user', item: userPosts[0] }, comments, canComment: true });
    if (social && path === '/api/activity') return json(activity);
    if (social && path === '/api/find/games') return json(openGames);
    if (social && path === '/api/find/ads') return json(wanted);
    if (social && path === '/api/league') return json(league);
    if (social && path === '/api/team-matches') return json(teamMatchList);
    if (social && /^\/api\/teams\/\d+\/league$/.test(path)) return json({ rating: 1016, place: 1, city: 'Усть-Каменогорск', played: 99, won: 99, drawn: 99, lost: 99, recent: teamMatchList.played });
    if (social && /^\/api\/events\/\d+\/rival$/.test(path)) return json({ rival: { teamMatchId: 1, rival: { id: 50, title: stranger.title }, score: [99, 99], side: 'home' } });
    if (social && /^\/api\/events\/\d+\/requests$/.test(path)) return json(requests);
    if (social && /^\/api\/users\/\d+\/posts$/.test(path)) return json({ posts: userPosts });
    if (social && path === '/api/stories') return json(stories);
    if (social && /^\/api\/stories\/\d+\/viewers$/.test(path)) return json({ viewers: [2, 3, 4].map(i => ({ userId: i, name: name(i), photoUrl: null, viewedAt: now - i * 60000 })) });
    if (social && path === '/api/saved') return json({ posts: userPosts.slice(0, 1) });
    if (social && path === '/api/feed' && url.searchParams.get('tab') === 'popular') return json({ posts: [], userPosts });
    if (social && path === '/api/blocks') return json({ blocked: [6, 7].map(i => ({ userId: i, name: name(i), photoUrl: null })) });
    if (path === '/api/events') return json({ active: [summary(1), summary(2), summary(3)], past: [summary(4)] });
    if (path === '/api/matches') return json({ events: [summary(4), { ...summary(4), id: 5, community: other }], nextCursor: null });
    if (path === '/api/notifications') return json({ tasks: [
      { kind: 'payment', id: 'payment:3', community: group, eventId: 3, billId: 7, date: '2026-11-08', place, due: 9_999_999, receiverName: name(1), receiverKaspiPhone: phone },
      { kind: 'payment', id: 'payment:9', community: { id: 9, title: 'ПокинутаяГруппаСДлиннымНазванием' }, eventId: 9, billId: 9, date: '2026-11-01', place, due: 9_999_999, receiverName: name(2), receiverKaspiPhone: phone },
      { kind: 'review', id: 'review:4', community: group, eventId: 4, date: '2026-11-08', place, closesAt: now + 72 * 3600000 },
      { kind: 'schedule', id: 'schedule:1', community: group, eventId: 1, date: '2026-11-08', place },
      { kind: 'skills', id: 'skills' },
    ] });
    if (path === '/api/feed') return json({ ...(social ? { userPosts } : {}), posts: [
      post(1, 'winner', `${LONG} не оставили шансов: 99 побед из 99.`, { teamColor: 'red' }),
      post(2, 'hero', `${LONG} — герой матча: 99 голов и 99 передач.`, { userId: 2, player: { userId: 2, name: name(2), photoUrl: null } }),
      post(3, 'summary', `Матч в цифрах: 999 игр, 9999 голов, ${LONG}.`),
      post(5, 'ceremony', `Награды матча вручены. MVP — ${name(2)}.`, { userId: 2, player: { userId: 2, name: name(2), photoUrl: null }, ceremony: [
        { award: 'mvp', userId: 2, name: name(2), photoUrl: null, title: 'Главный герой вечера', text: `${name(2)} забирает главный приз вечера. 999 голосов, и все заслуженные.`, votes: 999, stats: { goals: 999, assists: 999, games: 999, wins: 999 }, sharedWith: [3] },
        { award: 'mvp', userId: 3, name: name(3), photoUrl: null, title: 'Человек матча', text: `Лучший игрок вечера: ${name(3)}.`, votes: 999, stats: null, sharedWith: [2] },
      ] }),
    ] });
    if (path === '/api/players') return json({ groups: [{ community: group, role, players: [1, 2, 3, 4].map(player) }, { community: other, role: 'player', players: [1, 5].map(player) }] });
    if (/^\/api\/players\/\d+$/.test(path)) return json({ ...profile(Number(path.split('/').at(-1))), ...(social ? { social: socialProfile, streakWeeks: 999 } : {}) });
    if (/^\/api\/events\/\d+\/members$/.test(path)) return json([1, 2, 3, 4].map(i => ({ userId: i + 10, displayName: name(i), photoUrl: null })));
    if (path === '/api/members') return json([1, 2, 3, 4].map(i => ({ userId: i, displayName: name(i), role: i === 1 ? 'admin' : 'player', level: 5, injured: i === 3 })));
    if (path === '/api/venues') return json({ venues: [{ id: 1, name: place, address: 'УлицаДлиннаяулицаБезПробелов150КорпусДлинный', mapUrl: 'https://go.2gis.com/abc', hourlyRate: 10_000_000 }, { id: 2, name: `${LONG}Арена`, address: null, mapUrl: null, hourlyRate: null }] });
    if (path === '/api/availability') return json({ markedThisWeek: true, days: Array.from({ length: 7 }, (_, i) => ({ date: day(i), past: false, mark: i === 1 ? { status: 'yes', parts: ['morning', 'noon', 'afternoon', 'evening', 'night'] } : null })) });
    if (path === '/api/statistics') return json({ groups: [group, other].map(community => ({ community, players: [1, 2, 3, 4, 5].map(i => ({ userId: i, displayName: name(i), photoUrl: null, rating: 9.9, meetings: 999, games: 9999, goals: 999 - i, assists: 999 - i, assistsTracked: true, wins: 999 })) })) });
    if (path === '/api/statistics/chemistry') {
      const record = { meetings: 999, games: 9999, wins: 9999, draws: 0 };
      const boards = { links: [{ players: [1, 2], passes: [999, 999], together: record }], trios: [{ players: [1, 2, 3], record, winPercentage: 100 }],
        duels: [{ players: [4, 5], wins: [9999, 9999], draws: 999, meetings: 999, games: 9999 }] };
      return json({ people: [1, 2, 3, 4, 5].map(i => ({ userId: i, displayName: name(i), photoUrl: null })), all: boards, groups: [group, other].map(community => ({ community, boards })) });
    }
    if (path === '/api/events/5/review') return json(closedReview);
    if (/^\/api\/events\/\d+\/review$/.test(path)) return json(review);
    if (/^\/api\/bills\/\d+\/reminder-status$/.test(path)) return json({ report: null });
    const id = Number(path.split('/')[3]);
    if (/^\/api\/events\/\d+$/.test(path) && events[id]) return json({ ...events[id], viewerRole: role });
    return route.fulfill({ status: 404, json: { error: 'not_found' } });
  });
}

/** Opens a screen and waits until it has content, not a skeleton. */
export async function visit(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator('main')).toBeVisible();
  await expect(page.locator('.skeleton-layout')).toHaveCount(0);
}
export async function sheet(page: Page, open: Locator, name: string | RegExp) {
  await open.click();
  const dialog = page.getByRole('dialog', { name }).last();
  await expect(dialog).toBeVisible();
  return dialog;
}
/** Closes the top sheet; a screen that is itself a sheet (schedule) stays open under it. */
export async function close(page: Page) {
  const open = await page.locator('dialog[open]').count();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(open - 1);
}

