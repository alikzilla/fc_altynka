import { computeBill, lineStatus, normalizeKzPhone, matchEndsAt, matchPhase, type BillDto, type Extra, type Role } from '@altynka/core';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { billLines, bills, events, memberships, signups, users, type BillLineRow, type BillRow, type UserRow } from '../db/schema';
import { usersById } from '../sync/parts';
import { canManage, getEvent, type Deps } from './events';

export type UpsertBillResult =
  | { kind: 'ok'; billId: number }
  | { kind: 'no_kaspi' }
  | { kind: 'bad_phone' }
  | { kind: 'receiver_phone_locked' }
  | { kind: 'receiver_no_phone' }
  | { kind: 'invalid' }
  | { kind: 'not_found' }
  | { kind: 'not_scheduled' }
  | { kind: 'not_started' }
  | { kind: 'closed' };

export async function getBill(db: Db, billId: number): Promise<BillRow | null> {
  return (await db.select().from(bills).where(eq(bills.id, billId)))[0] ?? null;
}

export async function getBillByEvent(db: Db, eventId: number): Promise<BillRow | null> {
  return (await db.select().from(bills).where(eq(bills.eventId, eventId)))[0] ?? null;
}

/** Open bills where this person receives the money, in every group. */
export function openBillsReceivedBy(db: Db, userId: number) {
  return db.select({ eventId: bills.eventId }).from(bills)
    .where(and(eq(bills.receiverUserId, userId), eq(bills.status, 'open')));
}

/** The receiver's phone changed: every open bill they receive, in every group, shows the new number. */
export async function resyncReceiverBills(d: Deps, userId: number, exceptEventId?: number): Promise<void> {
  for (const bill of await openBillsReceivedBy(d.db, userId)) {
    if (bill.eventId !== exceptEventId) await d.sync.request(bill.eventId, { parts: ['bill'] });
  }
}

/**
 * `actorUserId` — who saves the bill. The phone is shared by all groups, so the form may set it
 * only when the receiver has none yet or the receiver saves the bill themselves.
 */
export async function upsertBill(
  d: Deps,
  eventId: number,
  v: { receiverUserId: number; receiverKaspiPhone?: string; fieldAmount: number; extras: Extra[]; participantSignupIds: number[] },
  actorUserId?: number,
): Promise<UpsertBillResult> {
  const ev = await getEvent(d.db, eventId);
  if (!ev) return { kind: 'not_found' };
  if (ev.status === 'cancelled' || ev.protocolVersion !== 1 && ev.status === 'closed') return { kind: 'closed' };
  const existing = await getBillByEvent(d.db, eventId);
  if (existing?.status === 'closed') return { kind: 'closed' };
  if (ev.protocolVersion === 1) {
    if (ev.status === 'collecting' || !ev.startTime || !ev.durationHours) return { kind: 'not_scheduled' };
    // Встречу могли не начать в приложении: после конца слота взнос всё равно можно выставить.
    const endsAt = matchEndsAt(ev);
    if (ev.startedAt === null && (endsAt === null || d.now < endsAt)) return { kind: 'not_started' };
  } else {
    if (ev.status === 'collecting' || (!existing && (ev.status !== 'scheduled' || !ev.startTime || !ev.durationHours))) return { kind: 'not_scheduled' };
    if (!existing && matchPhase(ev, d.now) !== 'playing') return { kind: 'not_started' };
  }
  const [receiver] = await d.db.select().from(users).where(eq(users.id, v.receiverUserId));
  const [receiverMembership] = await d.db.select().from(memberships).where(and(eq(memberships.communityId, ev.communityId), eq(memberships.userId, v.receiverUserId), eq(memberships.active, true)));
  if (!receiver || !receiverMembership || !v.participantSignupIds.length) return { kind: 'invalid' };
  // Someone else can be the receiver only with a number they saved themselves: otherwise the bill would show their
  // name while the payment buttons lead to whatever number the organizer typed in.
  if (receiver.id !== actorUserId && !receiver.kaspiPhone) return { kind: 'receiver_no_phone' };
  // Filtered here, not with IN (...): up to 100 ids plus the event id would exceed D1's 100 bound parameters.
  const wanted = new Set(v.participantSignupIds);
  const parts = (await d.db.select().from(signups).where(and(eq(signups.eventId, eventId), isNull(signups.leftAt))))
    .filter(s => wanted.has(s.id));
  if (parts.length !== new Set(v.participantSignupIds).size) return { kind: 'invalid' };
  let phone = receiver.kaspiPhone;
  let phoneChanged = false;
  if (v.receiverKaspiPhone !== undefined && v.receiverKaspiPhone.trim() !== '') {
    const submitted = normalizeKzPhone(v.receiverKaspiPhone);
    if (!submitted) return { kind: 'bad_phone' };
    if (submitted !== receiver.kaspiPhone) {
      // Only the receiver sets or changes their number (in their profile or in their own bill).
      if (receiver.id !== actorUserId) return { kind: 'receiver_phone_locked' };
      await d.db.update(users).set({ kaspiPhone: submitted, profileCompletedAt: receiver.profileCompletedAt ?? d.now })
        .where(eq(users.id, receiver.id));
      phone = submitted;
      phoneChanged = true;
    } else if (receiver.profileCompletedAt === null) {
      await d.db.update(users).set({ profileCompletedAt: d.now }).where(eq(users.id, receiver.id));
    }
  }
  if (!phone) return { kind: 'no_kaspi' };

  // Доля гостя висит на пригласившем.
  const units = new Map<number, number>();
  for (const s of parts) {
    const who = s.userId ?? s.invitedBy;
    if (who !== null) units.set(who, (units.get(who) ?? 0) + 1);
  }
  const calc = computeBill(v.fieldAmount, v.extras, [...units].map(([userId, u]) => ({ userId, units: u })));

  let billId: number;
  const fields = {
    receiverUserId: receiver.id,
    fieldAmount: v.fieldAmount,
    extrasJson: JSON.stringify(v.extras),
    participantsJson: JSON.stringify([...new Set(v.participantSignupIds)].sort((a, b) => a - b)),
    share: calc.share,
    status: 'open' as const,
  };
  if (existing) {
    await d.db.update(bills).set(fields).where(eq(bills.id, existing.id));
    billId = existing.id;
  } else {
    const [row] = await d.db.insert(bills).values({ ...fields, eventId, createdAt: d.now }).returning({ id: bills.id });
    billId = row.id;
  }
  const old = new Map((await d.db.select().from(billLines).where(eq(billLines.billId, billId))).map(l => [l.userId, l]));
  const keep = new Set(calc.lines.map(l => l.userId));
  const stmts = [
    ...[...old.values()].filter(l => !keep.has(l.userId)).map(l => d.db.delete(billLines).where(eq(billLines.id, l.id))),
    ...calc.lines.map(l => {
      const prev = old.get(l.userId);
      const isReceiver = l.userId === receiver.id;
      const wasAutoPaid = prev && existing && prev.userId === existing.receiverUserId && !isReceiver;
      const paid = isReceiver
        ? { paidAmount: l.amount, markedBy: receiver.id, paidAt: d.now }
        : wasAutoPaid
          ? { paidAmount: null, markedBy: null, paidAt: null }
          : { paidAmount: prev?.paidAmount ?? null, markedBy: prev?.markedBy ?? null, paidAt: prev?.paidAt ?? null };
      return prev
        ? d.db.update(billLines).set({ units: l.units, amount: l.amount, ...paid }).where(eq(billLines.id, prev.id))
        : d.db.insert(billLines).values({ billId, userId: l.userId, units: l.units, amount: l.amount, ...paid });
    }),
    d.db.update(events).set({ status: 'billing' }).where(eq(events.id, eventId)),
  ];
  await d.db.batch(stmts as [ (typeof stmts)[number], ...(typeof stmts)[number][] ]);
  await closeIfAllPaid(d, billId);
  await d.sync.request(eventId, { parts: ['bill', 'event'] });
  if (phoneChanged) await resyncReceiverBills(d, receiver.id, eventId);
  return { kind: 'ok', billId };
}

/** Сколько отметка «я перевёл» ждёт проверки получателя; потом считается подтверждённой. */
export const PAYMENT_AUTO_CONFIRM_MS = 48 * 3600_000;

/**
 * Перевод отметил сам плательщик, и получатель его ещё не проверил. Отметку получателя или организатора и
 * отметку старше 48 часов проверять не нужно.
 */
export function awaitingConfirmation(line: Pick<BillLineRow, 'userId' | 'paidAmount' | 'markedBy' | 'paidAt'>, receiverUserId: number, now: number): boolean {
  return line.paidAmount !== null && line.markedBy === line.userId && line.userId !== receiverUserId
    && line.paidAt !== null && now - line.paidAt < PAYMENT_AUTO_CONFIRM_MS;
}

/** Счёт закрывается, когда оплачены все доли и ни одна отметка не ждёт проверки получателя. */
async function closeIfAllPaid(d: Deps, billId: number): Promise<boolean> {
  const lines = await d.db.select().from(billLines).where(eq(billLines.billId, billId));
  if (!lines.length || lines.some(l => lineStatus(l.amount, l.paidAmount).state !== 'paid')) return false;
  const bill = await getBill(d.db, billId);
  if (!bill || bill.status !== 'open') return false;
  if (lines.some(l => awaitingConfirmation(l, bill.receiverUserId, d.now))) return false;
  await d.db.batch([
    d.db.update(bills).set({ status: 'closed' }).where(eq(bills.id, billId)),
    d.db.update(events).set({ status: 'closed' }).where(eq(events.id, bill.eventId)),
  ]);
  return true;
}

export async function markPaid(
  d: Deps,
  billId: number,
  userId: number,
  by: number,
  expected?: { due: number; receiverUserId: number; receiverPhone: string },
): Promise<'ok' | 'already' | 'not_in_bill' | 'closed' | 'stale'> {
  const bill = await getBill(d.db, billId);
  if (!bill) return 'not_in_bill';
  if (bill.status === 'closed') return 'closed';
  const [line] = await d.db
    .select()
    .from(billLines)
    .where(and(eq(billLines.billId, billId), eq(billLines.userId, userId)));
  if (!line) return 'not_in_bill';
  if (lineStatus(line.amount, line.paidAmount).state === 'paid') return 'already';
  const changed = await d.db.update(billLines).set({ paidAmount: line.amount, markedBy: by, paidAt: d.now })
    .where(and(eq(billLines.id, line.id), expected ? and(
      eq(billLines.amount, line.amount),
      sql`${billLines.amount} - coalesce(${billLines.paidAmount}, 0) = ${expected.due}`,
      sql`exists (select 1 from bills join events on events.id = bills.event_id join users on users.id = bills.receiver_user_id where bills.id = ${billId} and bills.status = 'open' and bills.receiver_user_id = ${expected.receiverUserId} and users.kaspi_phone = ${expected.receiverPhone})`,
    ) : undefined)).returning({ id: billLines.id });
  if (!changed.length) return 'stale';
  const closed = await closeIfAllPaid(d, billId);
  // Сам отметил перевод — получатель узнаёт об этом лично и сверяет с Kaspi.
  const selfMarked = by === userId && userId !== bill.receiverUserId;
  await d.sync.request(bill.eventId, { parts: closed ? ['bill', 'event'] : ['bill'], ...(selfMarked ? { notices: [{ kind: 'payment_marked', billId, userId }] } : {}) });
  return 'ok';
}

/** How long the payer can take back their own payment mark; it covers a mistaken tap, not a dispute. */
export const OWN_PAYMENT_UNDO_MS = 60_000;

export async function unmarkOwnPaid(d: Deps, billId: number, userId: number): Promise<'ok' | 'not_in_bill' | 'not_marked' | 'expired'> {
  const bill = await getBill(d.db, billId);
  if (!bill) return 'not_in_bill';
  const [line] = await d.db.select().from(billLines).where(and(eq(billLines.billId, billId), eq(billLines.userId, userId)));
  if (!line) return 'not_in_bill';
  if (line.markedBy !== userId || line.paidAt === null) return 'not_marked';
  if (d.now - line.paidAt > OWN_PAYMENT_UNDO_MS) return 'expired';
  await d.db.update(billLines).set({ paidAmount: null, markedBy: null, paidAt: null }).where(eq(billLines.id, line.id));
  let parts: ('bill' | 'event')[] = ['bill'];
  if (bill.status === 'closed') {
    // The mark being undone closed the bill a moment ago; reopen it so the debt is visible again.
    await d.db.batch([
      d.db.update(bills).set({ status: 'open' }).where(eq(bills.id, bill.id)),
      d.db.update(events).set({ status: 'billing' }).where(eq(events.id, bill.eventId)),
    ]);
    parts = ['bill', 'event'];
  }
  await d.sync.request(bill.eventId, { parts });
  return 'ok';
}

export async function setLinePaid(
  d: Deps,
  lineId: number,
  paid: boolean,
  actor: { userId: number; role: Role },
): Promise<'ok' | 'forbidden' | 'not_found'> {
  const [line] = await d.db.select().from(billLines).where(eq(billLines.id, lineId));
  const bill = line ? await getBill(d.db, line.billId) : null;
  if (!line || !bill) return 'not_found';
  if (!canManage(actor.role) && bill.receiverUserId !== actor.userId) return 'forbidden';
  await d.db
    .update(billLines)
    .set(paid ? { paidAmount: line.amount, markedBy: actor.userId, paidAt: d.now } : { paidAmount: null, markedBy: null, paidAt: null })
    .where(eq(billLines.id, lineId));
  let parts: ('bill' | 'event')[] = ['bill'];
  if (paid) {
    if (await closeIfAllPaid(d, bill.id)) parts = ['bill', 'event'];
  } else if (bill.status === 'closed') {
    await d.db.batch([
      d.db.update(bills).set({ status: 'open' }).where(eq(bills.id, bill.id)),
      d.db.update(events).set({ status: 'billing' }).where(eq(events.id, bill.eventId)),
    ]);
    parts = ['bill', 'event'];
  }
  await d.sync.request(bill.eventId, { parts });
  return 'ok';
}

export async function remindDebtors(d: Deps, billId: number): Promise<'ok' | 'nobody' | 'not_found'> {
  const bill = await getBill(d.db, billId);
  if (!bill) return 'not_found';
  const lines = await d.db.select().from(billLines).where(eq(billLines.billId, billId));
  if (lines.every(l => lineStatus(l.amount, l.paidAmount).state === 'paid')) return 'nobody';
  await d.sync.request(bill.eventId, { parts: [], notices: [{ kind: 'reminder', billId }] });
  return 'ok';
}

export async function closeBill(d: Deps, billId: number): Promise<'ok' | 'not_found'> {
  const bill = await getBill(d.db, billId);
  if (!bill) return 'not_found';
  await d.db.batch([
    d.db.update(bills).set({ status: 'closed' }).where(eq(bills.id, billId)),
    d.db.update(events).set({ status: 'closed' }).where(eq(events.id, bill.eventId)),
  ]);
  await d.sync.request(bill.eventId, { parts: ['bill', 'event'] });
  return 'ok';
}

export async function billDto(db: Db, billId: number, now = Date.now()): Promise<BillDto> {
  const bill = (await getBill(db, billId))!;
  return billDtoFromRow(db, bill, undefined, now);
}

/**
 * Открытые счета, где всё оплачено и последние отметки «я перевёл» отлежали 48 часов без возражений получателя:
 * закрываются по сроку. Порция на прогон крона.
 */
export async function closeConfirmedBills(d: Deps): Promise<number> {
  const rows = await d.db.all<{ id: number; eventId: number }>(sql`
    SELECT b.id AS id, b.event_id AS eventId FROM bills b
    WHERE b.status = 'open' AND EXISTS (SELECT 1 FROM bill_lines l WHERE l.bill_id = b.id)
      AND NOT EXISTS (SELECT 1 FROM bill_lines l WHERE l.bill_id = b.id AND (l.paid_amount IS NULL OR l.paid_amount < l.amount))
    ORDER BY b.id LIMIT 50`);
  let closed = 0;
  for (const row of rows) {
    if (!await closeIfAllPaid(d, row.id)) continue;
    closed++;
    await d.sync.request(row.eventId, { parts: ['bill', 'event'] });
  }
  return closed;
}

export async function billDtoFromRow(db: Db, bill: BillRow, knownUsers?: ReadonlyMap<number, UserRow>, now = Date.now()): Promise<BillDto> {
  const lines = await db.select().from(billLines).where(eq(billLines.billId, bill.id));
  const byId = await usersById(db, [bill.receiverUserId, ...lines.map(l => l.userId)], knownUsers);
  const receiver = byId.get(bill.receiverUserId)!;
  const extras = JSON.parse(bill.extrasJson) as Extra[];
  return {
    id: bill.id,
    receiver: { userId: receiver.id, name: receiver.displayName, kaspiPhone: receiver.kaspiPhone ?? '' },
    fieldAmount: bill.fieldAmount,
    extras,
    total: bill.fieldAmount + extras.reduce((s, x) => s + x.amount, 0),
    share: bill.share,
    status: bill.status,
    lines: lines
      .map(l => ({
        id: l.id,
        userId: l.userId,
        name: byId.get(l.userId)?.displayName ?? '?',
        units: l.units,
        amount: l.amount,
        paidAmount: l.paidAmount,
        awaitingConfirmation: awaitingConfirmation(l, bill.receiverUserId, now),
        ...lineStatus(l.amount, l.paidAmount),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ru')),
    participantSignupIds: JSON.parse(bill.participantsJson) as number[],
  };
}
