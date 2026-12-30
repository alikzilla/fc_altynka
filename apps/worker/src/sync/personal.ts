import { and, asc, eq } from 'drizzle-orm';
import { matchStartsAt } from '@altynka/core';
import type { Db } from '../db/client';
import { billLines, bills, memberships, signups, users, type UserRow } from '../db/schema';
import { billDto, getBillByEvent, PAYMENT_AUTO_CONFIRM_MS } from '../domain/bills';
import { communityByChat } from '../domain/members';
import type { Env } from '../env';
import type { EventView, PersonView, Rendered } from '../render/eventMessage';
import { scheduleChange, type OutNotice } from '../render/notices';
import { AVAILABLE_NOTE, matchCard, personalAdded, personalCancelled, personalFinishReminder, personalLateLeave, personalMovement, personalPayment, personalPaymentMarked, personalSchedule, placeIn, signupOpen } from '../render/personal';
import { getEvent } from '../domain/events';
import { availabilityOn } from '../domain/availability';
import { TgForbidden, TgMessageGone, TgRateLimited, TgRejected, type TgClient } from '../telegram/client';
import { loadEventView } from './parts';
import { isMatchGuest } from '../domain/guests';

export const REMINDER_GAP_MS = 24 * 3600_000;
/** Столько получателей объявления обходит один прогон alarm; остальные — в следующем, со своим лимитом подзапросов. */
export const ANNOUNCE_BATCH = 12;
/** Кому писать о записи: сам человек или тот, кто пригласил гостя; без повторов. */
const recipientIds = (people: PersonView[]) => [...new Set(people.map(p => p.tgId ?? p.guestOf?.tgId).filter((id): id is number => typeof id === 'number'))];
interface DeliveryState { messageId: number; fingerprint: string; sentAt: number; }
export interface DeliveryReport { at: number; sent: number; unavailable: number; skipped: number; failed: number; status: 'queued' | 'complete' | 'retrying'; }

/** Per-event recipient state lives alongside the durable alarm queue, never in process memory. */
export class PersonalDelivery {
  error: unknown = null;
  /** Объявление разослано не всем: уведомление нужно вернуть в очередь без ошибки. */
  more = false;
  private report: DeliveryReport = { at: Date.now(), sent: 0, unavailable: 0, skipped: 0, failed: 0, status: 'complete' };
  constructor(private db: Db, private env: Env, private tg: TgClient, private storage: DurableObjectStorage, private chatId: number, private eventId?: number) {}

  /** Automatic deliveries use the same opt-in, membership and error handling, without group fallback. */
  async automatic(tgId: number, key: string, rendered: Rendered): Promise<boolean | null> {
    return this.deliver(tgId, key, rendered, false, true);
  }

  private failure(e: unknown) {
    this.report.failed++;
    this.report.status = 'retrying';
    if (e instanceof TgRateLimited || this.error === null) this.error = e;
  }

  private async user(tgId: number): Promise<UserRow | null> {
    const [u] = await this.db.select().from(users).where(eq(users.tgId, tgId));
    const community = await communityByChat(this.db, this.chatId);
    if (!u?.pmAvailable || !community?.active) return null;
    if (!u.notificationsEnabled) return null;
    const [member] = await this.db.select().from(memberships)
      .where(and(eq(memberships.communityId, community.id), eq(memberships.userId, u.id)));
    if (member && await this.tg.isMember(this.chatId, tgId)) return u;
    // Гость матча не в группе, но о своём матче узнаёт лично, как участник.
    return this.eventId !== undefined && await isMatchGuest(this.db, this.eventId, u.id) ? u : null;
  }

  private async deliver(tgId: number, key: string, rendered: Rendered, editOnly = false, force = false): Promise<boolean | null> {
    // null means retry, false means private delivery is unavailable (eligible for group fallback).
    if (this.error instanceof TgRateLimited) return null;
    try {
      const u = await this.user(tgId);
      if (!u) { this.report.unavailable++; return false; }
      const previous = await this.storage.get<DeliveryState>(key);
      const fingerprint = JSON.stringify(rendered);
      if (!force && previous?.fingerprint === fingerprint) { this.report.skipped++; return true; }
      if (editOnly) {
        if (!previous) return true;
        try { await this.tg.editMessage(tgId, previous.messageId, rendered.html, rendered.keyboard); }
        catch (e) { if (!(e instanceof TgMessageGone)) throw e; return true; }
        await this.storage.put(key, { ...previous, fingerprint });
      } else {
        if (previous) {
          // Retire old transfer controls before replacing the only durable message pointer.
          const old = JSON.parse(previous.fingerprint) as Rendered;
          try { await this.tg.editMessage(tgId, previous.messageId, old.html, { inline_keyboard: [] }); }
          catch (e) { if (!(e instanceof TgMessageGone)) throw e; }
        }
        const message = await this.tg.sendMessage(tgId, rendered.html, { keyboard: rendered.keyboard });
        await this.storage.put(key, { messageId: message.messageId, fingerprint, sentAt: Date.now() } satisfies DeliveryState);
        this.report.sent++;
      }
      return true;
    } catch (e) {
      if (e instanceof TgForbidden) {
        await this.db.update(users).set({ pmAvailable: false }).where(eq(users.tgId, tgId));
        this.report.unavailable++; return false;
      }
      if (e instanceof TgRejected) { console.error('personal message rejected', e.message); this.report.unavailable++; return false; }
      this.failure(e); return null;
    }
  }

  async payments(eventId: number): Promise<void> {
    const view = await loadEventView(this.db, eventId);
    const raw = await getBillByEvent(this.db, eventId);
    if (!view || !raw) return;
    const bill = await billDto(this.db, raw.id);
    const [receiver] = await this.db.select().from(users).where(eq(users.id, raw.receiverUserId));
    for (const line of bill.lines) {
      const [u] = await this.db.select().from(users).where(eq(users.id, line.userId));
      if (!u) continue;
      const key = `pm:payment:${u.tgId}`;
      // Paid/closed state edits an existing message and never sends a fresh payment demand.
      const rendered = personalPayment(this.env, view, bill, line, receiver.tgId);
      await this.deliver(u.tgId, key, rendered, bill.status === 'closed' || line.due === 0);
      await this.deliver(u.tgId, `pm:reminder:${u.tgId}`, rendered, true);
    }
    if (this.error !== null) throw this.error;
  }

  /**
   * Открыта запись: всем подписанным участникам группы, кроме создателя матча; порциями.
   * Кто отметил в календаре «не могу» на этот день, сообщения не получает; пустой календарь ничего не меняет.
   */
  private async announce(view: EventView): Promise<void> {
    if (!signupOpen(view)) return;
    const community = await communityByChat(this.db, this.chatId);
    const event = await getEvent(this.db, view.id);
    if (!community || !event) return;
    const rows = await this.db.select({ tgId: users.tgId, userId: users.id }).from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.communityId, community.id), eq(memberships.active, true), eq(users.notificationsEnabled, true), eq(users.pmAvailable, true)))
      .orderBy(asc(users.id));
    const { away, free } = await availabilityOn(this.db, community.id, view.date);
    const done = new Set((await this.storage.get<number[]>('announce:done')) ?? []);
    let budget = ANNOUNCE_BATCH;
    for (const row of rows) {
      if (row.userId === event.createdBy || done.has(row.tgId) || away.has(row.userId)) continue;
      if (budget-- === 0) { this.more = true; break; }
      const result = await this.deliver(row.tgId, `pm:announce:${row.tgId}`, matchCard(this.env, view, placeIn(view, row.tgId), 'Открыта запись', free.has(row.userId) ? AVAILABLE_NOTE : undefined));
      if (this.error instanceof TgRateLimited) break;
      if (result === null) continue;
      done.add(row.tgId);
      await this.storage.put('announce:done', [...done]);
    }
  }

  async notice(n: OutNotice, view: EventView): Promise<OutNotice> {
    if (n.kind === 'cancelled') {
      if (view.status === 'cancelled') for (const tgId of recipientIds([...view.main, ...view.reserve])) {
        await this.deliver(tgId, `pm:cancelled:${tgId}`, personalCancelled(this.env, view));
      }
      return n;
    }
    if (n.kind === 'announced') { await this.announce(view); return n; }
    if (n.kind === 'finish_reminder') {
      const event = await getEvent(this.db, view.id);
      // Пока уведомление ждало отправки, матч могли завершить, отменить или выставить по нему взнос.
      if (!event || event.completedAt !== null || event.status !== 'scheduled' && event.status !== 'collecting') return n;
      const [creator] = await this.db.select({ tgId: users.tgId }).from(users).where(eq(users.id, event.createdBy));
      if (creator) await this.deliver(creator.tgId, `pm:finish:${view.id}`, personalFinishReminder(this.env, view, event.startedAt !== null));
      return n;
    }
    if (n.kind === 'late_leave') {
      const event = await getEvent(this.db, view.id);
      const startsAt = event ? matchStartsAt(event) : null;
      if (!event || startsAt === null || event.status !== 'scheduled' || event.createdBy === n.userId) return n;
      // Вернулся в основу, пока уведомление ждало отправки: писать не о чем.
      const [back] = await this.db.select({ id: signups.id }).from(signups).where(and(eq(signups.eventId, view.id), eq(signups.userId, n.userId)));
      if (back && view.main.some(p => p.signupId === back.id)) return n;
      const [creator] = await this.db.select({ tgId: users.tgId }).from(users).where(eq(users.id, event.createdBy));
      const [leaver] = await this.db.select({ name: users.displayName }).from(users).where(eq(users.id, n.userId));
      if (creator && leaver) await this.deliver(creator.tgId, `pm:late:${view.id}:${n.userId}`, personalLateLeave(this.env, view, leaver.name, startsAt, Date.now(), n.teamsPublished), false, true);
      return n;
    }
    if (n.kind === 'payment_marked') {
      const [row] = await this.db.select({ line: billLines, bill: bills }).from(billLines).innerJoin(bills, eq(bills.id, billLines.billId))
        .where(and(eq(billLines.billId, n.billId), eq(billLines.userId, n.userId)));
      // Отметку могли снять за минуту отмены или её уже проверил получатель.
      if (!row || row.bill.status !== 'open' || row.line.markedBy !== n.userId || row.line.paidAmount === null || row.bill.receiverUserId === n.userId) return n;
      const [receiver] = await this.db.select({ tgId: users.tgId }).from(users).where(eq(users.id, row.bill.receiverUserId));
      const [payer] = await this.db.select({ name: users.displayName }).from(users).where(eq(users.id, n.userId));
      if (receiver && payer) await this.deliver(receiver.tgId, `pm:marked:${row.line.id}`,
        personalPaymentMarked(this.env, view, payer.name, row.line.amount, PAYMENT_AUTO_CONFIRM_MS / 3600_000), false, true);
      return n;
    }
    if (n.kind === 'added') {
      if (view.status !== 'collecting' && view.status !== 'scheduled') return n;
      for (const p of n.people) if (p.tgId !== null) await this.deliver(p.tgId, `pm:added:${p.signupId}`, personalAdded(this.env, view, p, n.byName));
      return n;
    }
    if (n.kind === 'moves') {
      if (view.status !== 'collecting' && view.status !== 'scheduled') return { ...n, promoted: [], demoted: [] };
      const route = async (people: PersonView[], promoted: boolean) => {
        const fallback: PersonView[] = [];
        for (const p of people) {
          const id = p.tgId ?? p.guestOf?.tgId;
          if (id === undefined || id === null) { fallback.push(p); continue; }
          const done = await this.deliver(id, `pm:move:${p.signupId}`, personalMovement(this.env, view, p, promoted));
          if (done === false) {
            try { if (await this.tg.isMember(this.chatId, id)) fallback.push(p); }
            catch (e) { this.failure(e); }
          }
        }
        return fallback;
      };
      const out = { ...n, promoted: await route(n.promoted, true), demoted: await route(n.demoted, false) };
      const change = n.scheduled ? scheduleChange(view, n.previous) : null;
      if (change) {
        // Переход между основой и резервом уже рассказал о времени и поле.
        const moved = new Set(recipientIds([...n.promoted, ...n.demoted]));
        for (const tgId of recipientIds([...view.main, ...view.reserve])) {
          if (!moved.has(tgId)) await this.deliver(tgId, `pm:schedule:${tgId}`, personalSchedule(this.env, view, change, placeIn(view, tgId)));
        }
      }
      return out;
    }
    const progress = (await this.storage.get<Record<string, 'sent' | 'unavailable' | 'skipped' | 'failed'>>('reminderProgress')) ?? {};
    const oldReport = await this.storage.get<DeliveryReport>('deliveryReport');
    const saveReport = async () => {
      const values = Object.values(progress);
      const report: DeliveryReport = {
        at: oldReport?.at ?? Date.now(), sent: values.filter(v => v === 'sent').length,
        unavailable: values.filter(v => v === 'unavailable').length,
        skipped: values.filter(v => v === 'skipped').length,
        failed: values.filter(v => v === 'failed').length,
        status: this.error !== null ? 'retrying' : 'queued',
      };
      await this.storage.put({ deliveryReport: report, reminderProgress: progress });
    };
    const raw = await getBillByEvent(this.db, view.id);
    if (!raw || raw.status === 'closed') { await saveReport(); return { ...n, debtors: [] }; }
    const bill = await billDto(this.db, raw.id);
    const [receiver] = await this.db.select().from(users).where(eq(users.id, raw.receiverUserId));
    const fallback: PersonView[] = [];
    for (const p of n.debtors) {
      if (p.tgId === null) continue;
      const key = `reminder:${p.tgId}`;
      const lastAt = await this.storage.get<number>(key);
      if (lastAt !== undefined && Date.now() - lastAt < REMINDER_GAP_MS) {
        if (!progress[p.tgId] || progress[p.tgId] === 'failed') progress[p.tgId] = 'skipped';
        continue;
      }
      const [u] = await this.db.select().from(users).where(eq(users.tgId, p.tgId));
      const line = bill.lines.find(l => l.userId === u?.id);
      if (!line?.due) { delete progress[p.tgId]; continue; }
      const done = await this.deliver(p.tgId, `pm:reminder:${p.tgId}`, personalPayment(this.env, view, bill, line, receiver.tgId, true), false, true);
      progress[p.tgId] = done === true ? 'sent' : done === false ? 'unavailable' : 'failed';
      if (done === true) await this.storage.put(key, Date.now());
      else if (done === false) {
        // Only actual current group members are mentioned in a fallback reminder.
        try { if (await this.tg.isMember(this.chatId, p.tgId)) fallback.push(p); }
        catch (e) { this.failure(e); }
      }
      await this.storage.put('reminderProgress', progress);
    }
    await saveReport();
    return { ...n, debtors: fallback };
  }

  async groupNoticeSent(n: OutNotice): Promise<void> {
    if (n.kind === 'reminder') {
      for (const p of n.debtors) if (p.tgId !== null) await this.storage.put(`reminder:${p.tgId}`, Date.now());
    }
  }

  async completeNotice(n: OutNotice): Promise<void> {
    if (n.kind !== 'reminder') return;
    const report = await this.storage.get<DeliveryReport>('deliveryReport');
    if (report) await this.storage.put('deliveryReport', { ...report, status: 'complete' });
  }
}
