import { escapeHtml, formatDateRu, plural } from '@altynka/core';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Bot } from 'grammy';
import type { InlineKeyboardMarkup } from 'grammy/types';
import { events, memberships, users } from '../db/schema';
import { activeEventFilter } from '../domain/eventPhase';
import { loadQueue } from '../domain/events';
import { communityByChat, confirmedMembership, upsertTgUser } from '../domain/members';
import type { Env } from '../env';
import { timeRange } from '../render/eventMessage';
import { signupOpen } from '../render/personal';
import { loadEventView } from '../sync/parts';
import { classifyTgError, makeTgClient, TgRateLimited } from '../telegram/client';
import type { BotDeps } from './bot';

export interface Mentioned { tgId: number; username: string | null; displayName: string }

/** `@username`, если он есть; иначе ссылка на профиль по имени — Telegram уведомит и так. */
export const mention = (p: Mentioned): string => p.username
  ? `@${escapeHtml(p.username)}`
  : `<a href="tg://user?id=${p.tgId}">${escapeHtml(p.displayName)}</a>`;

/**
 * Упоминаний в одном сообщении. Telegram уведомляет и ставит «@» в списке чатов только первым пяти
 * упомянутым, остальные видят тег без уведомления, поэтому длинный список уходит несколькими сообщениями.
 */
export const MENTIONS_PER_MESSAGE = 5;
const NOTE_LIMIT = 300;

/** Заголовок идёт в первое сообщение, упоминания делятся на части по MENTIONS_PER_MESSAGE. */
export function mentionMessages(header: string, people: Mentioned[], per = MENTIONS_PER_MESSAGE): string[] {
  const out: string[] = [];
  for (let i = 0; i < people.length; i += per) {
    const chunk = people.slice(i, i + per).map(mention).join(' ');
    out.push(i === 0 ? `${header}\n\n${chunk}` : chunk);
  }
  return out;
}

type Kind = 'all' | 'signed' | 'unsigned';

export function registerMentionCommands(bot: Bot, env: Env, deps: BotDeps): void {
  const group = bot.chatType(['group', 'supergroup']);

  const members = (communityId: number) => deps.db
    .select({ userId: users.id, tgId: users.tgId, username: users.username, displayName: users.displayName, injured: memberships.injured })
    .from(memberships).innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.communityId, communityId), eq(memberships.active, true), isNull(users.deletedAt)))
    .orderBy(asc(users.displayName));

  const nextEvent = async (communityId: number) => (await deps.db.select({ id: events.id }).from(events)
    .where(and(eq(events.communityId, communityId), activeEventFilter(false)))
    .orderBy(asc(events.date), asc(events.id)).limit(1))[0];

  for (const kind of ['all', 'signed', 'unsigned'] as const satisfies readonly Kind[]) {
    group.command(kind, async ctx => {
      const community = await communityByChat(deps.db, ctx.chat.id);
      if (!community?.active) return;
      if (!ctx.from || ctx.from.is_bot || ctx.message.sender_chat) return void await ctx.reply('Отправь команду от своего личного аккаунта.');
      const caller = await upsertTgUser(deps.db, ctx.from, deps.now());
      const membership = await confirmedMembership(deps.db, makeTgClient(env), community, caller, deps.now(), env.ADMIN_TG_ID);
      if (!membership) return void await ctx.reply('Звать игроков могут участники группы.');
      const note = ctx.match.trim().slice(0, NOTE_LIMIT);
      const everyone = (await members(community.id)).filter(p => p.userId !== caller.id);

      let title: string;
      let people: Mentioned[];
      let keyboard: InlineKeyboardMarkup | undefined;
      if (kind === 'all') {
        title = '📣 <b>Общий сбор</b>';
        people = everyone;
        if (!people.length) return void await ctx.reply('Пока некого звать: бот знает только тех, кто открывал приложение или нажимал его кнопки.');
      } else {
        const next = await nextEvent(community.id);
        const view = next ? await loadEventView(deps.db, next.id) : null;
        if (!view) return void await ctx.reply('Активных матчей нет.');
        const when = `${formatDateRu(view.date)}${view.startTime ? `, ${view.durationHours ? timeRange(view.startTime, view.durationHours) : view.startTime}` : ''}`;
        const queue = await loadQueue(deps.db, view.id);
        const signed = new Set([...queue.main, ...queue.reserve].map(s => s.userId).filter((id): id is number => id !== null));
        if (kind === 'signed') {
          const byId = new Map(everyone.map(p => [p.userId, p]));
          // Queue order: main first, then the reserve, as on the match message.
          people = [...queue.main, ...queue.reserve].flatMap(s => s.userId !== null && byId.has(s.userId) ? [byId.get(s.userId)!] : []);
          const counts = `основа ${queue.main.length}${queue.reserve.length ? `, резерв ${queue.reserve.length}` : ''}`;
          title = `📣 <b>Записавшимся на матч · ${when}</b>\n${counts}`;
          if (!people.length) return void await ctx.reply('На ближайший матч ещё никто не записался.');
        } else {
          // Injured players are not asked to sign up.
          people = everyone.filter(p => !signed.has(p.userId) && !p.injured);
          const free = view.limit - queue.main.length;
          title = `📣 <b>Ещё не записались на матч · ${when}</b>\n${free > 0 ? `Свободно ${free} ${plural(free, 'место', 'места', 'мест')}` : 'Основа заполнена, можно встать в резерв'}`;
          if (!people.length) return void await ctx.reply('Все, кого знает бот, уже записались.');
          if (signupOpen(view)) keyboard = { inline_keyboard: [[{ text: 'Иду', callback_data: `j:${view.id}` }]] };
        }
      }

      const header = note ? `${title}\n${escapeHtml(note)}` : title;
      const messages = mentionMessages(header, people);
      for (const [i, text] of messages.entries()) {
        try {
          await ctx.reply(text, {
            parse_mode: 'HTML',
            link_preview_options: { is_disabled: true },
            ...(keyboard && i === messages.length - 1 ? { reply_markup: keyboard } : {}),
          });
        } catch (e) {
          // A bot may send ~20 messages a minute to one group; waiting out the limit would outlast the webhook.
          if (classifyTgError(e) instanceof TgRateLimited) {
            console.warn(`mentions: flood limit in chat ${ctx.chat.id}, sent ${i} of ${messages.length}`);
            return;
          }
          throw e;
        }
      }
    });
  }
}
