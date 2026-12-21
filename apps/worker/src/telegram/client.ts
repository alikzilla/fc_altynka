import { Api, GrammyError } from 'grammy';
import type { InlineKeyboardMarkup } from 'grammy/types';
import type { Env } from '../env';

export interface TgClient {
  sendMessage(chatId: number, html: string, o?: { replyTo?: number; keyboard?: InlineKeyboardMarkup }): Promise<{ messageId: number }>;
  editMessage(chatId: number, messageId: number, html: string, keyboard?: InlineKeyboardMarkup): Promise<void>;
  pinMessage(chatId: number, messageId: number): Promise<void>;
  isMember(chatId: number, tgUserId: number): Promise<boolean>;
  memberStatus(chatId: number, tgUserId: number): Promise<'admin' | 'member' | 'left'>;
  /** Текущее название группы; null — бот её больше не видит. */
  chatTitle(chatId: number): Promise<string | null>;
  /** Готовит сообщение с кнопкой, которое человек отправит из мини-аппа (`shareMessage`); отдаёт его id. */
  prepareShare(userId: number, o: { id: string; title: string; html: string; button: { text: string; url: string } }): Promise<string>;
  /** Ссылка группы, по которой Telegram отправляет заявку на вступление. */
  createJoinLink(chatId: number, name: string): Promise<string>;
  approveJoinRequest(chatId: number, tgUserId: number): Promise<void>;
  declineJoinRequest(chatId: number, tgUserId: number): Promise<void>;
}

export class TgRateLimited extends Error {
  constructor(public retryAfterSec: number) {
    super(`telegram rate limit, retry after ${retryAfterSec}s`);
  }
}

/** Сообщение, которое пытались отредактировать, удалено из чата. */
export class TgMessageGone extends Error {}

/** Telegram отклонил запрос (400/403): повтор не поможет. */
export class TgRejected extends Error {}

/** The user blocked the bot or Telegram forbids this private destination. */
export class TgForbidden extends TgRejected {}

/** Ошибка Telegram → что с ней делать: подождать, отправить заново, бросить или повторить позже. */
export function classifyTgError(e: unknown): unknown {
  if (!(e instanceof GrammyError)) return e;
  if (e.error_code === 429) return new TgRateLimited(e.parameters.retry_after ?? 5);
  if (/message to edit not found|MESSAGE_ID_INVALID|message can't be edited/i.test(e.description)) return new TgMessageGone(e.description);
  if (e.error_code === 403) return new TgForbidden(e.description);
  if (e.error_code === 400) return new TgRejected(e.description);
  return e;
}

function translate(e: unknown): never {
  throw classifyTgError(e);
}

const isNotModified = (e: unknown) => e instanceof GrammyError && /message is not modified/i.test(e.description);

class GrammyTgClient implements TgClient {
  private api: Api;
  constructor(token: string) {
    this.api = new Api(token);
  }
  async sendMessage(chatId: number, html: string, o: { replyTo?: number; keyboard?: InlineKeyboardMarkup } = {}) {
    try {
      const m = await this.api.sendMessage(chatId, html, {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        reply_markup: o.keyboard,
        reply_parameters: o.replyTo ? { message_id: o.replyTo, allow_sending_without_reply: true } : undefined,
      });
      return { messageId: m.message_id };
    } catch (e) {
      translate(e);
    }
  }
  async editMessage(chatId: number, messageId: number, html: string, keyboard?: InlineKeyboardMarkup) {
    try {
      await this.api.editMessageText(chatId, messageId, html, {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        reply_markup: keyboard,
      });
    } catch (e) {
      if (isNotModified(e)) return;
      translate(e);
    }
  }
  async pinMessage(chatId: number, messageId: number) {
    try {
      await this.api.pinChatMessage(chatId, messageId, { disable_notification: true });
    } catch {
      // нет прав на закрепление — просто не закрепляем
    }
  }
  async isMember(chatId: number, tgUserId: number) {
    return await this.memberStatus(chatId, tgUserId) !== 'left';
  }
  async memberStatus(chatId: number, tgUserId: number): Promise<'admin' | 'member' | 'left'> {
    try {
      const m = await this.api.getChatMember(chatId, tgUserId);
      if (m.status === 'creator' || m.status === 'administrator') return 'admin';
      return m.status === 'member' || (m.status === 'restricted' && m.is_member) ? 'member' : 'left';
    } catch (e) {
      if (e instanceof GrammyError && (e.error_code === 400 || e.error_code === 403)) return 'left';
      translate(e);
    }
  }
  async prepareShare(userId: number, o: { id: string; title: string; html: string; button: { text: string; url: string } }): Promise<string> {
    try {
      const prepared = await this.api.savePreparedInlineMessage(userId, {
        type: 'article',
        id: o.id,
        title: o.title,
        input_message_content: { message_text: o.html, parse_mode: 'HTML', link_preview_options: { is_disabled: true } },
        reply_markup: { inline_keyboard: [[{ text: o.button.text, url: o.button.url }]] },
      }, { allow_user_chats: true, allow_group_chats: true });
      return prepared.id;
    } catch (e) {
      translate(e);
    }
  }
  async createJoinLink(chatId: number, name: string): Promise<string> {
    try {
      return (await this.api.createChatInviteLink(chatId, { name, creates_join_request: true })).invite_link;
    } catch (e) {
      translate(e);
    }
  }
  async approveJoinRequest(chatId: number, tgUserId: number): Promise<void> {
    try { await this.api.approveChatJoinRequest(chatId, tgUserId); } catch (e) { translate(e); }
  }
  async declineJoinRequest(chatId: number, tgUserId: number): Promise<void> {
    try { await this.api.declineChatJoinRequest(chatId, tgUserId); } catch (e) { translate(e); }
  }
  async chatTitle(chatId: number): Promise<string | null> {
    try {
      const chat = await this.api.getChat(chatId);
      return 'title' in chat && chat.title ? chat.title : null;
    } catch (e) {
      if (e instanceof GrammyError && (e.error_code === 400 || e.error_code === 403)) return null;
      translate(e);
    }
  }
}

let override: TgClient | null = null;

export function __setTgClientForTests(c: TgClient | null): void {
  override = c;
}

export function makeTgClient(env: Pick<Env, 'BOT_TOKEN'>): TgClient {
  return override ?? new GrammyTgClient(env.BOT_TOKEN);
}
