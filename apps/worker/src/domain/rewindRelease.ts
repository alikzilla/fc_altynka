import { rewindYearAt } from '@altynka/core';
import { and, asc, count, eq, exists, gt, isNull, like, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { communities, memberships, opsState, users, type UserRow } from '../db/schema';
import type { Env } from '../env';
import { rewindReleased, rewindReleasedInGroup } from '../render/personal';
import { TgForbidden, TgRejected, type TgClient } from '../telegram/client';
import type { LinkEnv } from '../telegram/links';

/**
 * Выпуск «Итогов года». До публикации итоги видит только владелец приложения (`ADMIN_TG_ID`): он проверяет их
 * на живых данных и сам нажимает «Опубликовать рекап». Публикация одна на год и не отменяется; после неё бот
 * пишет всем игрокам порциями — первую сразу, остальные крон. Состояние — отметки в `ops_state`, без миграции.
 */
export const REWIND_RELEASE_BATCH = 10;

const key = (year: number, part: 'published' | 'cursor' | 'sent' | 'done' | 'groups') => `rewind:${year}:${part}`;

export const isAppOwner = (env: Pick<Env, 'ADMIN_TG_ID'>, user: Pick<UserRow, 'tgId'>) =>
  !!env.ADMIN_TG_ID && String(user.tgId) === String(env.ADMIN_TG_ID);

async function read(db: Db, year: number) {
  const rows = await db.select().from(opsState).where(like(opsState.key, `rewind:${year}:%`));
  const value = (part: Parameters<typeof key>[1]) => rows.find(r => r.key === key(year, part))?.value;
  return {
    publishedAt: value('published') ? Number(value('published')) : null,
    cursor: Number(value('cursor') ?? 0),
    sent: Number(value('sent') ?? 0),
    done: value('done') !== undefined,
    /** Группы, в чат которых пост о выходе итогов уже ушёл. */
    groups: new Set((value('groups') ?? '').split(',').filter(Boolean).map(Number)),
  };
}

const put = (db: Db, entries: Record<string, string>) => db.insert(opsState)
  .values(Object.entries(entries).map(([k, value]) => ({ key: k, value })))
  .onConflictDoUpdate({ target: opsState.key, set: { value: sql`excluded.value` } });

/**
 * Кому бот пишет о выходе итогов: все игроки активных групп, которым бот может написать (открывали с ним чат).
 * Переключатель уведомлений здесь не учитывается: это одно сообщение в год, решение Алихана. Остальные узнают
 * из поста в чате группы.
 */
const recipientsWhere = (db: Db) => and(
  eq(users.pmAvailable, true), isNull(users.deletedAt),
  exists(db.select({ id: memberships.userId }).from(memberships)
    .innerJoin(communities, and(eq(communities.id, memberships.communityId), eq(communities.active, true)))
    .where(and(eq(memberships.userId, users.id), eq(memberships.active, true)))),
);

export interface RewindRelease { year: number; publishedAt: number | null; recipients: number; groups: number; sent: number; done: boolean }

export async function rewindRelease(db: Db, year: number): Promise<RewindRelease> {
  const state = await read(db, year);
  const [{ total }] = await db.select({ total: count() }).from(users).where(recipientsWhere(db));
  const [{ chats }] = await db.select({ chats: count() }).from(communities).where(eq(communities.active, true));
  return { year, publishedAt: state.publishedAt, recipients: total, groups: chats, sent: state.sent, done: state.done };
}

/** Итоги видны: после публикации — всем, до неё — только владельцу приложения. */
export async function rewindVisible(db: Db, env: Pick<Env, 'ADMIN_TG_ID'>, user: Pick<UserRow, 'tgId'>, year: number): Promise<boolean> {
  if (isAppOwner(env, user)) return true;
  return (await read(db, year)).publishedAt !== null;
}

/** Публикует итоги года; `false` — уже опубликованы (повторное нажатие ничего не рассылает). */
export async function publishRewind(db: Db, year: number, now: number): Promise<boolean> {
  const inserted = await db.insert(opsState).values({ key: key(year, 'published'), value: String(now) })
    .onConflictDoNothing().returning({ key: opsState.key });
  return inserted.length > 0;
}

/**
 * Следующая порция сообщений о выходе итогов. Получатели идут по возрастанию id, курсор сохраняется после каждого
 * сообщения: сбой или лимит Telegram не приводят к повтору, остальное дошлёт следующий прогон крона.
 */
export async function deliverRewindRelease(d: { db: Db; tg: TgClient; env: LinkEnv }, year: number): Promise<{ sent: number; failed: number }> {
  const result = { sent: 0, failed: 0 };
  const state = await read(d.db, year);
  if (state.publishedAt === null || state.done) return result;
  // Сначала по посту в чат каждой группы: так узнают и те, кому бот в личку написать не может.
  for (const group of await d.db.select({ id: communities.id, chatId: communities.tgChatId }).from(communities).where(eq(communities.active, true)).orderBy(asc(communities.id))) {
    if (state.groups.has(group.id)) continue;
    try {
      const post = rewindReleasedInGroup(d.env, year);
      await d.tg.sendMessage(group.chatId, post.html, { keyboard: post.keyboard });
    } catch (e) {
      if (!(e instanceof TgForbidden) && !(e instanceof TgRejected)) { result.failed++; return result; }
    }
    state.groups.add(group.id);
    await put(d.db, { [key(year, 'groups')]: [...state.groups].join(',') });
  }
  const people = await d.db.select({ id: users.id, tgId: users.tgId }).from(users)
    .where(and(gt(users.id, state.cursor), recipientsWhere(d.db)))
    .orderBy(asc(users.id)).limit(REWIND_RELEASE_BATCH);
  let sent = state.sent;
  for (const person of people) {
    try {
      const message = rewindReleased(d.env, year);
      await d.tg.sendMessage(person.tgId, message.html, { keyboard: message.keyboard });
      sent++;
      result.sent++;
    } catch (e) {
      if (e instanceof TgForbidden) await d.db.update(users).set({ pmAvailable: false }).where(eq(users.id, person.id));
      else if (!(e instanceof TgRejected)) { result.failed++; break; }
    }
    await put(d.db, { [key(year, 'cursor')]: String(person.id), [key(year, 'sent')]: String(sent) });
  }
  if (!result.failed && people.length < REWIND_RELEASE_BATCH) await put(d.db, { [key(year, 'done')]: '1' });
  return result;
}

/** Крон: дослать все начатые рассылки итогов. */
export async function continueRewindReleases(d: { db: Db; tg: TgClient; env: LinkEnv }): Promise<void> {
  const rows = await d.db.select({ key: opsState.key }).from(opsState).where(like(opsState.key, 'rewind:%:published'));
  for (const row of rows) {
    const year = Number(row.key.split(':')[1]);
    if (Number.isInteger(year)) await deliverRewindRelease(d, year);
  }
}

/** Для `/me`: баннер итогов показывается только тем, кому они видны. */
export async function meRewind(db: Db, env: Pick<Env, 'ADMIN_TG_ID'>, user: Pick<UserRow, 'tgId'>, now: number) {
  const year = rewindYearAt(now);
  if (year === null) return null;
  const published = (await read(db, year)).publishedAt !== null;
  const owner = isAppOwner(env, user);
  return published || owner ? { year, published, canPublish: owner && !published } : null;
}
