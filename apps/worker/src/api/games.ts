import type { GameLiveDto } from '@altynka/core';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { requireRole, type AppEnv } from '../auth/middleware';
import { getGameProtocol, startGameSession, type GameCommandResult } from '../domain/gameStart';
import { body, idParam } from './validate';
import { setGameTimer } from '../domain/gameTimer';
import { setGameLive } from '../domain/gameLive';
import { recordGameResult, editGameResult, undoLastGame, finishGameSession } from '../domain/games';

export const gamesApi = new Hono<AppEnv>();
const metaFields = { requestId: z.string().trim().min(1).max(100), expectedRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) };
export const gameMetaBody = z.object(metaFields).strict();
const safeInteger = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const resultBody = gameMetaBody.extend({
  score: z.tuple([safeInteger, safeInteger]),
  scorers: z.array(z.object({ signupId: safeInteger.positive(), goals: safeInteger.positive() }).strict()).max(100),
  assists: z.array(z.object({ scorerSignupId: safeInteger.positive(), assistSignupId: safeInteger.positive(), goals: safeInteger.positive() }).strict()).max(100).optional(),
  firstRestTeamIndex: z.number().int().min(0).max(2).optional(),
}).strict();

export function gameReply(c: Context<AppEnv>, result: GameCommandResult) {
  if (result.kind === 'ok') return c.json({ protocol: result.protocol, appliedRevision: result.appliedRevision });
  return c.json({ error: result.kind, ...(result.reason ? { reason: result.reason } : {}) }, result.kind === 'invalid' ? 400 : result.kind === 'not_found' ? 404 : 409);
}

gamesApi.get('/events/:id/games', async c => {
  const id = idParam(c.req.param('id'));
  const deps = c.get('deps');
  const protocol = id === null ? null : await getGameProtocol(deps, id, c.get('role') !== 'player');
  return protocol ? c.json<GameLiveDto>({ protocol, serverNow: deps.now }) : c.json({ error: 'not_found' }, 404);
});
gamesApi.post('/events/:id/games/start', requireRole('organizer'), body(gameMetaBody), async c => {
  const id = idParam(c.req.param('id'));
  return gameReply(c, id === null ? { kind: 'not_found' } : await startGameSession(c.get('deps'), id, c.get('user').id, c.req.valid('json')));
});
gamesApi.post('/events/:id/games/results', requireRole('organizer'), body(resultBody), async c => {
  const id = idParam(c.req.param('id'));
  return gameReply(c, id === null ? { kind: 'not_found' } : await recordGameResult(c.get('deps'), id, c.get('user').id, c.req.valid('json'), c.req.valid('json')));
});
gamesApi.patch('/events/:id/games/results/:gameId', requireRole('organizer'), body(resultBody), async c => {
  const id = idParam(c.req.param('id'));
  return gameReply(c, id === null ? { kind: 'not_found' } : await editGameResult(c.get('deps'), id, c.req.param('gameId'), c.get('user').id, c.req.valid('json'), c.req.valid('json')));
});
gamesApi.post('/events/:id/games/undo', requireRole('organizer'), body(gameMetaBody), async c => {
  const id = idParam(c.req.param('id'));
  return gameReply(c, id === null ? { kind: 'not_found' } : await undoLastGame(c.get('deps'), id, c.get('user').id, c.req.valid('json')));
});
gamesApi.post('/events/:id/games/finish', requireRole('organizer'), body(gameMetaBody.extend({ participantSignupIds: z.array(safeInteger.positive()).max(100) }).strict()), async c => {
  const id = idParam(c.req.param('id'));
  const input = c.req.valid('json');
  return gameReply(c, id === null ? { kind: 'not_found' } : await finishGameSession(c.get('deps'), id, c.get('user').id, input, input.participantSignupIds));
});

const timerFields = { gameSequence: safeInteger.positive(), updatedAt: safeInteger };
const timerBody = z.union([
  z.object({
    ...timerFields, durationSec: safeInteger, startedAt: safeInteger,
    pausedAt: safeInteger.nullable(), pausedMs: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  }).strict(),
  z.object({ ...timerFields, reset: z.literal(true) }).strict(),
]);
gamesApi.put('/events/:id/games/timer', requireRole('organizer'), body(timerBody), async c => {
  const id = idParam(c.req.param('id'));
  const result = id === null ? { kind: 'not_found' as const } : await setGameTimer(c.get('deps'), id, c.req.valid('json'));
  if (result.kind === 'ok') return c.json({ timer: result.timer });
  return c.json({ error: result.kind }, result.kind === 'invalid' ? 400 : result.kind === 'not_found' ? 404 : 409);
});

const goalRun = z.object({ signupId: safeInteger.positive().nullable(), assist: safeInteger.positive().nullable().optional(), goals: safeInteger.positive() }).strict();
const liveBody = z.object({ gameSequence: safeInteger.positive(), updatedAt: safeInteger, runs: z.tuple([z.array(goalRun).max(100), z.array(goalRun).max(100)]) }).strict();
gamesApi.put('/events/:id/games/live', requireRole('organizer'), body(liveBody), async c => {
  const id = idParam(c.req.param('id'));
  const result = id === null ? { kind: 'not_found' as const } : await setGameLive(c.get('deps'), id, c.req.valid('json'));
  if (result.kind === 'ok') return c.json({ live: result.live });
  return c.json({ error: result.kind }, result.kind === 'invalid' ? 400 : result.kind === 'not_found' ? 404 : 409);
});
