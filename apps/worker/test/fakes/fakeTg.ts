import type { InlineKeyboardMarkup } from 'grammy/types';
import type { TgClient } from '../../src/telegram/client';

export class FakeTg implements TgClient {
  sent: { chatId: number; html: string; replyTo?: number; keyboard?: InlineKeyboardMarkup; messageId: number }[] = [];
  edited: { chatId: number; messageId: number; html: string; keyboard?: InlineKeyboardMarkup }[] = [];
  pinned: { chatId: number; messageId: number }[] = [];
  members = new Set<number>();
  titles = new Map<number, string>();
  admins = new Set<number>();
  chatMembers = new Map<number, Set<number>>();
  chatAdmins = new Map<number, Set<number>>();
  failNextWith?: Error;
  private nextId = 500;

  private maybeFail() {
    const e = this.failNextWith;
    if (e) {
      this.failNextWith = undefined;
      throw e;
    }
  }
  async sendMessage(chatId: number, html: string, o: { replyTo?: number; keyboard?: InlineKeyboardMarkup } = {}) {
    this.maybeFail();
    const messageId = this.nextId++;
    this.sent.push({ chatId, html, replyTo: o.replyTo, keyboard: o.keyboard, messageId });
    return { messageId };
  }
  async editMessage(chatId: number, messageId: number, html: string, keyboard?: InlineKeyboardMarkup) {
    this.maybeFail();
    this.edited.push({ chatId, messageId, html, keyboard });
  }
  async pinMessage(chatId: number, messageId: number) {
    this.pinned.push({ chatId, messageId });
  }
  async isMember(chatId: number, tgUserId: number) {
    return await this.memberStatus(chatId, tgUserId) !== 'left';
  }
  async memberStatus(chatId: number, tgUserId: number): Promise<'admin' | 'member' | 'left'> {
    if ((this.chatAdmins.get(chatId) ?? this.admins).has(tgUserId)) return 'admin';
    return (this.chatMembers.get(chatId) ?? this.members).has(tgUserId) ? 'member' : 'left';
  }
  prepared: { userId: number; id: string; title: string; html: string; button: { text: string; url: string } }[] = [];
  async prepareShare(userId: number, o: { id: string; title: string; html: string; button: { text: string; url: string } }) {
    this.maybeFail();
    this.prepared.push({ userId, ...o });
    return `prepared-${this.prepared.length}`;
  }
  joinLinks: { chatId: number; name: string }[] = [];
  approved: { chatId: number; tgUserId: number }[] = [];
  declined: { chatId: number; tgUserId: number }[] = [];
  async createJoinLink(chatId: number, name: string) {
    this.maybeFail();
    this.joinLinks.push({ chatId, name });
    return `https://t.me/+join-${this.joinLinks.length}`;
  }
  async approveJoinRequest(chatId: number, tgUserId: number) {
    this.maybeFail();
    this.approved.push({ chatId, tgUserId });
  }
  async declineJoinRequest(chatId: number, tgUserId: number) {
    this.maybeFail();
    this.declined.push({ chatId, tgUserId });
  }
  async chatTitle(chatId: number) {
    this.maybeFail();
    return this.titles.get(chatId) ?? null;
  }
}
