import { expireDueInvites } from './domain/invites';
import { cleanupActivity } from './domain/activity';
import { flushCommentNotices } from './domain/comments';
import { confirmStaleResults } from './domain/teamMatches';
import { expiredStories } from './domain/engage';
import { removePosts } from './domain/posts';
import { cleanupOrphanMedia, loadMedia, verifySignature } from './domain/media';
import { webhookCallback } from 'grammy';
import type { UserFromGetMe } from 'grammy/types';
import { Hono } from 'hono';
import { api } from './api/routes';
import { createBot } from './bot/bot';
import { getDb } from './db/client';
import type { Env } from './env';
import { doSyncPort } from './sync/port';
import { recoverPendingGameReviews } from './domain/gameRecovery';
import { refreshCrowns } from './domain/awards';
import { sendAvailabilityReminders } from './domain/availabilityReminder';
import { refreshCommunityTitles } from './domain/members';
import { makeTgClient, TgRateLimited } from './telegram/client';
import { sameSecret } from './auth/secret';
import { checkAlerts, cronIsStale, makeOpsTelegram, markCronRan, recordIncident } from './ops/alerts';

export { EventSync } from './sync/EventSync';

const app = new Hono<{ Bindings: Env }>();

/** One shape for every unexpected failure: a JSON body for the mini app and a structured log line. */
app.onError(async (err, c) => {
  const path = new URL(c.req.url).pathname;
  const message = err instanceof Error ? err.message : String(err);
  console.error(JSON.stringify({ event: 'unhandled_error', method: c.req.method, path, error: message }));
  // Telegram asked to wait while checking membership: tell the client when to retry instead of a bare 500.
  if (err instanceof TgRateLimited) return c.json({ error: 'telegram_busy' }, 503, { 'Retry-After': String(err.retryAfterSec) });
  await recordIncident(getDb(c.env.DB), 'api_error', `${c.req.method} ${path}: ${message}`, Date.now());
  return c.json({ error: 'internal' }, 500);
});

// For an external uptime monitor: 503 when the database is unreachable or the cron stopped running.
app.get('/api/health', async c => {
  try {
    if (await cronIsStale(getDb(c.env.DB), Date.now())) return c.json({ ok: false, error: 'cron_stale' }, 503);
  } catch {
    return c.json({ ok: false, error: 'db_unavailable' }, 503);
  }
  return c.json({ ok: true });
});
app.route('/api', api);

/**
 * Фото постов по подписанной ссылке без initData: так их может показать `<img>`. Подпись живёт час-два, и пока флаг
 * постов выключен, фото нет вовсе.
 */
app.get('/media/:key', async c => {
  const key = c.req.param('key');
  const now = Date.now();
  if (c.env.USER_POSTS_ENABLED !== '1' || !(await verifySignature(c.env, key, c.req.query('e'), c.req.query('s'), now))) return c.text('not found', 404);
  const bytes = await loadMedia(getDb(c.env.DB), key);
  if (!bytes) return c.text('not found', 404);
  return c.body(bytes, 200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600, immutable', 'X-Content-Type-Options': 'nosniff' });
});

let cachedBotInfo: UserFromGetMe | undefined;

app.post('/tg/webhook', async c => {
  if (!(await sameSecret(c.req.header('X-Telegram-Bot-Api-Secret-Token'), c.env.WEBHOOK_SECRET))) return c.text('unauthorized', 401);
  const bot = createBot(c.env, { db: getDb(c.env.DB), sync: doSyncPort(c.env), now: () => Date.now() }, cachedBotInfo);
  if (!cachedBotInfo) {
    await bot.init();
    cachedBotInfo = bot.botInfo;
  }
  return webhookCallback(bot, 'hono', { secretToken: c.env.WEBHOOK_SECRET })(c);
});

export default {
  fetch: app.fetch,
  async scheduled(_controller, env) {
    const db = getDb(env.DB);
    const now = Date.now();
    // Каждая задача отдельно: сбой одной не останавливает остальные и попадает в алерт.
    const task = async (name: string, run: () => Promise<void>) => {
      try { await run(); }
      catch (e) {
        console.error(JSON.stringify({ event: name, error: String(e) }));
        await recordIncident(db, 'cron_failed', `${name}: ${String(e)}`, now);
      }
    };
    await task('game_review_recovery', async () => {
      const result = await recoverPendingGameReviews({ db, now, sync: doSyncPort(env) });
      if (result.failed) {
        console.error(JSON.stringify({ event: 'game_review_recovery', ...result }));
        await recordIncident(db, 'cron_failed', `game_review_recovery: ${result.failed} не восстановлено`, now);
      }
    });
    await task('invite_expiry', async () => { await expireDueInvites({ db, now, sync: doSyncPort(env) }); });
    await task('availability_reminder', async () => { await sendAvailabilityReminders({ db, now, tg: makeTgClient(env), env }); });
    // Корона MVP — флаг в членстве; переходит, когда голосование закрылось по сроку.
    await task('community_titles', async () => { await refreshCommunityTitles(db, makeTgClient(env), now); });
    await task('crown_refresh', () => refreshCrowns(db, now));
    await task('media_cleanup', () => cleanupOrphanMedia(db, now));
    await task('activity_cleanup', () => cleanupActivity(db, now));
    await task('comment_notices', async () => { await flushCommentNotices({ db, now, sync: doSyncPort(env) }, makeTgClient(env), env); });
    await task('story_cleanup', async () => { await removePosts(db, await expiredStories(db, now), now); });
    await task('team_results', async () => { await confirmStaleResults({ db, now, sync: doSyncPort(env) }); });
    await task('cron_heartbeat', () => markCronRan(db, now));
    // Последней: сбои задач выше попадают в эту же сводку.
    try { await checkAlerts({ db, now, tg: makeOpsTelegram(env), chatId: Number(env.ALERT_CHAT_ID) || null }); }
    catch (e) { console.error(JSON.stringify({ event: 'alert_check_failed', error: String(e) })); }
  },
} satisfies ExportedHandler<Env>;
