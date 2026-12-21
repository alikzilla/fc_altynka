import { env } from 'cloudflare:test';
import type { Update, UserFromGetMe } from 'grammy/types';
import { createBot } from '../../src/bot/bot';
import { FakeSync } from '../fakes/fakeSync';
import { db } from '../helpers';

export const botInfo: UserFromGetMe = {
  id: 999, is_bot: true, first_name: 'FC Altynka', username: 'fc_altynka_bot', can_join_groups: true,
  can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false,
  has_main_web_app: false, has_topics_enabled: false, allows_users_to_create_topics: false,
} as UserFromGetMe;

export function makeTestBot(now = () => Date.now()) {
  const sync = new FakeSync();
  const bot = createBot(env, { db: db(), sync, now }, botInfo);
  const calls: { method: string; payload: Record<string, unknown> }[] = [];
  const admins = new Set([1]);
  const rights = { canPin: true, canInvite: false };
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> });
    if (method === 'getChatMember') {
      const p = payload as { user_id: number };
      return { ok: true, result: { status: p.user_id === 999 || admins.has(p.user_id) ? 'administrator' : 'member',
        user: { id: p.user_id, is_bot: p.user_id === 999, first_name: 'Пользователь' }, can_pin_messages: rights.canPin, can_invite_users: rights.canInvite } } as never;
    }
    return { ok: true, result: true } as never;
  });
  const answers = () => calls.filter(c => c.method === 'answerCallbackQuery').map(c => c.payload.text);
  return { bot, sync, calls, answers, admins, rights };
}

let uid = 1;
/** Нажатие кнопки под сообщением бота в группе chatId (по умолчанию — привязанной в seedCommunity). */
export const tap = (fromId: number, data: string, firstName = 'Арман', chatId = -100500): Update => ({
  update_id: uid++,
  callback_query: {
    id: `q${uid}`, from: { id: fromId, is_bot: false, first_name: firstName }, chat_instance: 'ci', data,
    message: { message_id: 1, date: 0, chat: { id: chatId, type: 'supergroup', title: 'Футбол' } } as never,
  },
});

export const migrated = (fromChatId: number, toChatId: number): Update => ({
  update_id: uid++,
  message: { message_id: uid, date: 0, chat: { id: fromChatId, type: 'group', title: 'Футбол' }, migrate_to_chat_id: toChatId } as never,
});

export const groupCommand = (fromId: number, text: string, chatId = -100777): Update => ({
  update_id: uid++,
  message: {
    message_id: uid, date: 0, text,
    chat: { id: chatId, type: 'supergroup', title: 'Футбол' },
    from: { id: fromId, is_bot: false, first_name: 'Кто-то' },
    entities: [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }],
  },
});

export const privateCommand = (fromId: number, text: string): Update => ({
  update_id: uid++,
  message: {
    message_id: uid, date: 0, text,
    chat: { id: fromId, type: 'private', first_name: 'Кто-то' },
    from: { id: fromId, is_bot: false, first_name: 'Кто-то' },
    entities: [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }],
  },
});

export const joinRequest = (fromId: number, chatId = -100500): Update => ({
  update_id: uid++,
  chat_join_request: {
    chat: { id: chatId, type: 'supergroup', title: 'Футбол' }, from: { id: fromId, is_bot: false, first_name: 'Ержан' },
    user_chat_id: fromId, date: 0,
  } as never,
});

export const memberChanged = (userId: number, status: 'member' | 'left', chatId = -100500): Update => ({
  update_id: uid++,
  chat_member: {
    chat: { id: chatId, type: 'supergroup', title: 'Футбол' }, from: { id: 1, is_bot: false, first_name: 'Админ' }, date: 0,
    old_chat_member: { status: status === 'member' ? 'left' : 'member', user: { id: userId, is_bot: false, first_name: 'Ержан' } },
    new_chat_member: { status, user: { id: userId, is_bot: false, first_name: 'Ержан' } },
  } as never,
});
