import { computeBill, matchEndsAt, formatDateRu, formatKzPhone, formatTenge, type BillDto, type BillLineDto, type EventDetailDto, type Extra, type SignupDto } from '@altynka/core';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import { api, ApiError } from '../lib/api';
import { canManageEvent, useMe } from '../state/me';
import { haptic } from '../lib/tg';
import { ConfirmButton, EmptyState, useToast } from '../components/ui';
import { Icon } from '../components/Icon';
import { MatchAction } from '../components/MatchAction';
import { ActionSheet } from '../components/ActionSheet';
import { SheetPlaceholder } from '../components/SheetPlaceholder';
import { ReminderDelivery } from './ReminderDelivery';
import { KaspiPay } from '../components/KaspiPay';
import { PaymentMark, useReturnFromKaspi } from '../components/PaymentMark';
import { useOptimisticLines, type OptimisticMark } from '../lib/optimisticLines';
import { useRevealAfter } from '../hooks/useRevealAfter';

type Props = { ev: EventDetailDto; reload: () => void; actionBlocked?: boolean };

const responsible = (s: SignupDto) => s.userId ?? s.invitedByUserId;
const PHONE_IN_PROFILE = 'Номер получатель меняет в своём профиле';
/** The longer of the two expected number errors sizes the reserved line under the field. */
const NO_KASPI = 'Нужен номер Kaspi получателя';

function BillForm({ ev, reload, initial, onDone }: Props & { initial?: BillDto; onDone: () => void }) {
  const me = useMe();
  const toast = useToast();
  const formId = useId();
  const locked = useRef(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  // Someone else receives the money only to a number they saved themselves (the server enforces the same rule).
  const people = useMemo(() => {
    const m = new Map<number, string>([[me.userId, me.displayName]]);
    ev.main.forEach(s => s.userId !== null && (s.userId === me.userId || s.kaspiPhone) && m.set(s.userId, s.name));
    if (initial && !m.has(initial.receiver.userId)) m.set(initial.receiver.userId, initial.receiver.name);
    return [...m];
  }, [ev.main, me, initial]);
  const withoutPhone = ev.main.some(s => s.userId !== null && s.userId !== me.userId && !s.kaspiPhone);
  const [receiver, setReceiver] = useState(initial?.receiver.userId ?? me.userId);
  // The phone is one per person in every group: someone else's saved number is changed only in their profile.
  const savedPhone = receiver === me.userId ? null
    : ev.main.find(s => s.userId === receiver)?.kaspiPhone || (initial?.receiver.userId === receiver ? initial.receiver.kaspiPhone : null) || null;
  const [phone, setPhone] = useState(receiver === me.userId ? (me.kaspiPhone ?? '') : '');
  const [field, setField] = useState(initial ? String(initial.fieldAmount) : '');
  const [extras, setExtras] = useState<{ label: string; amount: string }[]>(
    initial?.extras.map(x => ({ label: x.label, amount: String(x.amount) })) ?? [],
  );
  const [picked, setPicked] = useState<Set<number>>(() => new Set(initial ? initial.participantSignupIds : ev.main.map(s => s.id)));
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const extrasClean: Extra[] = extras.filter(x => x.label.trim() && Number(x.amount) > 0).map(x => ({ label: x.label.trim(), amount: Math.round(Number(x.amount)) }));
  const fieldAmount = Math.round(Number(field) || 0);
  const extrasValid = extras.every(x => x.label.trim() && Number.isInteger(Number(x.amount)) && Number(x.amount) > 0 && Number(x.amount) <= 10_000_000);
  const amountsValid = field !== '' && Number.isInteger(Number(field)) && Number(field) >= 0 && Number(field) <= 10_000_000 && extrasValid && fieldAmount + extrasClean.reduce((sum, x) => sum + x.amount, 0) > 0;
  const all = [...ev.main, ...ev.reserve];
  const selectedIds = all.filter(s => picked.has(s.id)).map(s => s.id);
  const units = new Map<number, number>();
  all.filter(s => picked.has(s.id)).forEach(s => {
    const who = responsible(s);
    if (who !== null) units.set(who, (units.get(who) ?? 0) + 1);
  });
  const preview = units.size && amountsValid ? computeBill(fieldAmount, extrasClean, [...units].map(([userId, u]) => ({ userId, units: u }))) : null;

  const previewFade = useRevealAfter(!!preview);
  const extraFade = useRevealAfter(extras.length > 0);
  const phoneId = `${formId}-phone`;
  const phoneErrorId = `${formId}-phone-error`;
  // The receiver's own number speaks for itself (PHONE_IN_PROFILE under the field); any other error is announced.
  const phoneAlert = phoneError && phoneError !== (savedPhone && PHONE_IN_PROFILE) ? phoneError : null;

  const toggle = (id: number) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (locked.current || !amountsValid || !selectedIds.length) return;
    locked.current = true;
    setPhoneError(null);
    setFormError(null);
    setBusy(true);
    try {
      await api.send('PUT', `/api/events/${ev.id}/bill`, {
        receiverUserId: receiver,
        receiverKaspiPhone: savedPhone ? undefined : phone.trim() || undefined,
        fieldAmount,
        extras: extrasClean,
        participantSignupIds: selectedIds,
      });
      if (!live.current) return;
      haptic('success');
      toast('Счёт отправлен в группу');
      onDone();
      reload();
    } catch (err) {
      if (!live.current) return;
      haptic('error');
      if (err instanceof ApiError && err.code === 'bad_phone') setPhoneError('Проверь номер');
      else if (err instanceof ApiError && err.code === 'receiver_phone_locked') setPhoneError(PHONE_IN_PROFILE);
      else if (err instanceof ApiError && err.code === 'no_kaspi') setPhoneError(NO_KASPI);
      else if (err instanceof ApiError && err.code === 'receiver_no_phone') setPhoneError('У получателя нет номера Kaspi в профиле. Выбери другого или себя.');
      else setFormError(err instanceof ApiError && err.code === 'not_scheduled' ? 'Сначала назначь время и длительность матча' : err instanceof ApiError && err.code === 'not_started' ? 'Счёт можно выставить после начала встречи или после конца матча' : err instanceof ApiError && err.status === 409 ? 'Состояние матча изменилось. Обнови страницу матча перед выставлением счёта.' : 'Не получилось выставить счёт. Проверь соединение и попробуй ещё раз.');
    }
    locked.current = false;
    if (live.current) setBusy(false);
  }

  const checkbox = (s: SignupDto) => (
    <li key={s.id}>
      <label className="check">
        <input type="checkbox" aria-label={s.name} checked={picked.has(s.id)} onChange={() => toggle(s.id)} />
        <span>
          {s.name}
          {s.guestOfName && <span className="muted"> (друг: {s.guestOfName})</span>}
        </span>
      </label>
    </li>
  );

  return (
    <ActionSheet title={initial ? 'Изменить счёт' : 'Выставить счёт'} onClose={onDone} busy={busy} footer={<button type="submit" form={formId} className="btn primary wide" disabled={busy || !selectedIds.length || !amountsValid}>{busy ? 'Отправляем счёт…' : initial ? 'Сохранить счёт' : 'Выставить счёт'}</button>}>
    <form id={formId} className="form bill-form" onSubmit={submit}>
      <p className="muted">Проверь, кто играл и кто оплатил аренду. После отправки запись на матч закроется, а участники получат свои суммы.</p>
      <fieldset className="form-fields" disabled={busy}>
      <label>
        Кто заплатил за поле
        <select
          value={receiver}
          onChange={e => {
            const id = Number(e.target.value);
            setReceiver(id);
            setPhone(id === me.userId ? (me.kaspiPhone ?? '') : '');
          }}
        >
          {people.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {withoutPhone && <p className="muted">Другого получателя можно выбрать, если он сохранил номер Kaspi в своём профиле</p>}
      <div className="bill-phone-field">
        <label htmlFor={phoneId}>Номер Kaspi получателя</label>
        {/* Both variants of the field share one cell: picking another receiver does not change the height. */}
        <span className="sheet-stack">
          <span className={`bill-phone-variant${savedPhone ? '' : ' sheet-stack-hidden'}`} inert={!savedPhone} aria-hidden={!savedPhone || undefined}>
            <input id={savedPhone ? phoneId : undefined} aria-describedby={savedPhone && phoneAlert ? phoneErrorId : undefined} inputMode="tel" readOnly value={savedPhone ? formatKzPhone(savedPhone) : ''} /><span className="muted">{PHONE_IN_PROFILE}</span>
          </span>
          <span className={`bill-phone-variant${savedPhone ? ' sheet-stack-hidden' : ''}`} inert={!!savedPhone} aria-hidden={!!savedPhone || undefined}>
            <input id={savedPhone ? undefined : phoneId} aria-describedby={!savedPhone && phoneAlert ? phoneErrorId : undefined} inputMode="tel" placeholder="Пусто — если номер уже сохранён" value={phone} onChange={e => setPhone(e.target.value)} />
          </span>
        </span>
        <span className="field-error-slot" data-sizer={NO_KASPI}>{phoneAlert && <span className="field-error" id={phoneErrorId} role="alert">{phoneAlert}</span>}</span>
      </div>
      <label>
        Аренда поля, ₸
        <input inputMode="numeric" type="number" min={0} max={10_000_000} step={1} required value={field} onChange={e => setField(e.target.value)} />
      </label>
      {extras.length === 0 && <SheetPlaceholder className="extra-placeholder" hint="Добавь расход — появится строка">
        <div className="extra"><input placeholder="Вода" /><input inputMode="numeric" type="number" /><button type="button" className="btn-text danger-text"><Icon name="close" /></button></div>
      </SheetPlaceholder>}
      {extras.map((x, i) => (
        <div key={i} className={i === 0 && extraFade ? `extra ${extraFade}` : 'extra'}>
          <input aria-label={`Расход ${i + 1}`} placeholder="Вода" maxLength={40} value={x.label} onChange={e => setExtras(extras.map((y, j) => (j === i ? { ...y, label: e.target.value } : y)))} />
          <input aria-label={`Сумма расхода ${i + 1}`} inputMode="numeric" type="number" min={0} value={x.amount} onChange={e => setExtras(extras.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)))} />
          <button type="button" className="btn-text danger-text" aria-label={`Убрать расход ${i + 1}`} onClick={() => setExtras(extras.filter((_, j) => j !== i))}>
            <Icon name="close" />
          </button>
        </div>
      ))}
      {extras.length < 10 && (
        <button type="button" className="btn-text" onClick={() => setExtras([...extras, { label: '', amount: '' }])}>
          + Расход
        </button>
      )}
      {!extrasValid && <p className="muted">Для каждого расхода укажи название и сумму больше нуля или убери его.</p>}
      <h2 className="section">Кто платит</h2>
      <ul className="list bare">{ev.main.map(checkbox)}</ul>
      {ev.reserve.length > 0 && (
        <details>
          <summary className="muted">Ещё из резерва</summary>
          <ul className="list bare">{ev.reserve.map(checkbox)}</ul>
        </details>
      )}
      {preview
        ? <div className={previewFade ? `preview ${previewFade}` : 'preview'}>
            <b>По {formatTenge(preview.share)} с человека</b>
            <span className="muted">Итого {formatTenge(preview.total)}</span>
          </div>
        : <SheetPlaceholder className="preview-placeholder" hint={field === '' ? 'Укажи аренду — здесь появится сумма с человека' : undefined}>
            <div className="preview"><b>По {formatTenge(2000)} с человека</b><span className="muted">Итого {formatTenge(20000)}</span></div>
          </SheetPlaceholder>}
      {!selectedIds.length && <p className="muted">Выбери хотя бы одного участника</p>}
      </fieldset>
      {formError && <p className="field-error" role="alert">{formError}</p>}
    </form>
    </ActionSheet>
  );
}

type Mark = (lineId: number, paid: boolean) => OptimisticMark;

function MyPayment({ bill, reload, mark }: { bill: BillDto; reload: () => void; mark: Mark }) {
  const me = useMe();
  const kaspi = useReturnFromKaspi();
  const line = bill.lines.find(l => l.userId === me.userId);
  if (!line || bill.receiver.userId === me.userId) return null;
  const closed = bill.status === 'closed';
  const amount = line.state === 'underpaid' ? line.due : line.amount;
  // A closed bill asks nothing more: the card turns graphite and says plainly whether this person's payment was marked.
  return <section className={`card pay ${closed ? 'material-graphite pay-closed' : 'material-coral'}`} aria-label="Твоя оплата">
    <p className="payment-label">{closed ? (line.state === 'paid' ? '✓ Ты оплатил' : 'Оплата не отмечена') : line.state === 'paid' ? line.awaitingConfirmation ? 'Ты отметил оплату · получатель проверит перевод' : 'Ты отметил оплату' : line.state === 'underpaid' ? 'Доплатить' : 'К оплате'}</p>
    <KaspiPay amount={amount} receiverName={bill.receiver.name} kaspiPhone={bill.receiver.kaspiPhone} payable={!closed && line.state !== 'paid'} onTransfer={kaspi.onTransfer} />
    {!closed && <PaymentMark billId={bill.id} returnedFromKaspi={kaspi.returned} canUndo onChanged={reload} optimistic={paid => mark(line.id, paid)} marked={line.state === 'paid'} />}
  </section>;
}

function Lines({ bill, editable, reload, mark }: { bill: BillDto; editable: boolean; reload: () => void; mark: Mark }) {
  const toast = useToast();
  // Marks on one line reach the server in the order they were tapped, even when the network is slow.
  const queue = useRef(new Map<number, Promise<unknown>>());
  const toggle = (line: BillLineDto, paid: boolean) => {
    const shown = mark(line.id, paid);
    haptic('success');
    const send = async () => {
      try {
        await api.send('POST', `/api/bill-lines/${line.id}`, { paid });
        shown.settle();
      } catch {
        shown.rollback();
        haptic('error');
        toast(paid ? `Не получилось отметить оплату: ${line.name}. Попробуй ещё раз.` : `Не получилось снять отметку: ${line.name}. Попробуй ещё раз.`, { tone: 'error' });
      }
      reload();
    };
    const next = (queue.current.get(line.id) ?? Promise.resolve()).then(send);
    queue.current.set(line.id, next);
  };
  // Перевод, который плательщик отметил сам, получатель подтверждает после сверки с Kaspi; снятая галочка — «не пришло».
  const confirm = async (line: BillLineDto) => {
    haptic('success');
    try { await api.send('POST', `/api/bill-lines/${line.id}`, { paid: true }); }
    catch { haptic('error'); toast(`Не получилось подтвердить перевод: ${line.name}. Попробуй ещё раз.`, { tone: 'error' }); }
    reload();
  };
  return (
    <ul className="card list">
      {bill.lines.map(l => (
        <li key={l.id} className="person">
          <span className="name">
            <span className={`payment-state ${l.state}`}><Icon name={l.state === 'paid' ? 'check' : l.state === 'underpaid' ? 'alert' : 'clock'} /><span>{l.name}<span className="sr-only"> — {l.state === 'paid' ? 'оплачено' : l.state === 'underpaid' ? 'нужна доплата' : 'не оплачено'}</span></span></span>
            {l.units > 1 && <span className="muted"> ×{l.units}</span>}
          </span>
          <span className="muted">{l.state === 'underpaid' ? `доплатить ${formatTenge(l.due)}` : formatTenge(l.amount)}{l.awaitingConfirmation && ' · отметил сам'}</span>
          {editable && l.awaitingConfirmation && (
            <button type="button" className="btn bill-confirm" onClick={() => confirm(l)}>Пришло</button>
          )}
          {editable && l.userId !== bill.receiver.userId && (
            <input type="checkbox" aria-label={`${l.name} перевёл`} checked={l.state === 'paid'} onChange={e => toggle(l, e.target.checked)} />
          )}
        </li>
      ))}
    </ul>
  );
}

/** Встречу могли не начать в приложении: после конца слота взнос всё равно выставляется. */
const slotEnded = (ev: EventDetailDto) => { const end = matchEndsAt(ev); return end !== null && Date.now() >= end; };

export function Bill({ ev, reload, actionBlocked }: Props) {
  const me = useMe();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const manage = canManageEvent(ev);
  const { bill, mark } = useOptimisticLines(ev.bill);
  const canBill = manage && (ev.protocolVersion === 1 ? (ev.startedAt != null || slotEnded(ev)) && ev.status !== 'cancelled' && bill?.status !== 'closed' : ev.status === 'playing' && !!ev.startTime && !!ev.durationHours || !!bill && (ev.status === 'billing' || ev.status === 'scheduled'));
  if (!bill && ev.status === 'collecting') return <EmptyState icon="receipt" title={manage ? 'Сначала назначь матч' : 'Матч ещё не назначен'} text="Счёт станет доступен после назначения времени и длительности матча." action={manage && !actionBlocked && <MatchAction><Link className="btn primary wide" href={`/event/${ev.id}/schedule`}>Назначить матч</Link></MatchAction>} />;
  if (!bill) {
    if (ev.status === 'scheduled' && !canBill) return <EmptyState icon="receipt" title="Счёт будет доступен после начала матча" text={ev.protocolVersion === 1 ? 'Организатор подтвердит составы и начнёт матч. До этого идёт набор игроков.' : `Начало — ${formatDateRu(ev.date)}${ev.startTime ? `, ${ev.startTime}` : ''}. До этого идёт набор игроков.`} />;
    if (!canBill) return <EmptyState icon="receipt" title="Счёт ещё не выставлен" text="Организатор выставит его после игры." />;
    if (!bill && !ev.main.length && !ev.reserve.length) return <EmptyState icon="receipt" title="Некому выставить счёт" text="Сначала добавь участников на матч." action={<Link href={`/event/${ev.id}`} className="btn">Перейти к участникам</Link>} />;
    return <><EmptyState icon="receipt" title="Счёт пока не выставлен" text="Укажи расходы и получателя. После отправки счёта запись закроется." action={actionBlocked ? <button className="btn" onClick={() => setEditing(true)}>Выставить счёт</button> : <MatchAction><button className="btn primary wide" onClick={() => setEditing(true)}>Выставить счёт</button></MatchAction>} />{editing && <BillForm key="bill-editor" ev={ev} reload={reload} onDone={() => setEditing(false)} />}</>;
  }
  const isReceiver = bill.receiver.userId === me.userId;
  // И на закрытом счёте: снятая галочка открывает его снова, так исправляют ошибочную последнюю отметку.
  const canMark = manage || isReceiver;
  const allPaid = bill.lines.length > 0 && bill.lines.every(line => line.state === 'paid');
  const post = async (path: string, ok: string) => {
    try {
      await api.send('POST', path);
      toast(ok);
    } catch {
      toast('Не получилось. Проверь интернет и попробуй ещё раз.', { tone: 'error' });
    }
    reload();
  };
  return (
    <>
      <MyPayment bill={bill} reload={reload} mark={mark} />
      <section className="card material-graphite bill-summary">
        {/* The bill's own state is said once, here, for everyone; the payer's card speaks only about the payer. */}
        <div className="bill-heading"><h2>Общие расходы</h2>{bill.status === 'closed' && <span className="bill-state">Счёт закрыт</span>}</div>
        <dl><div><dt>Аренда поля</dt><dd>{formatTenge(bill.fieldAmount)}</dd></div>{bill.extras.map((extra, i) => <div key={i}><dt>{extra.label}</dt><dd>{formatTenge(extra.amount)}</dd></div>)}<div className="bill-total"><dt>Итого</dt><dd>{formatTenge(bill.total)}</dd></div></dl>
        <p className="muted">По {formatTenge(bill.share)} за игрока</p>
        <p className="muted">Оплату отметили {bill.lines.filter(line => line.state === 'paid').length} из {bill.lines.length}</p>
        {isReceiver && <p className="muted">Получатель — ты · Kaspi {formatKzPhone(bill.receiver.kaspiPhone)}</p>}
      </section>
      <section><div className="section-heading"><h2>Участники расчёта</h2></div>
        {canMark && <p className="muted bill-mark-hint">{bill.status === 'closed' ? 'Отметил по ошибке? Сними галочку — счёт откроется снова.' : 'Кто-то перевёл, но не отметил? Поставь галочку сам.'}</p>}
        {canMark && bill.status === 'open' && bill.lines.some(l => l.awaitingConfirmation) && <p className="muted bill-mark-hint">«Отметил сам» — сверь с Kaspi. Пришло — нажми «Пришло», нет — сними галочку. Без проверки отметка подтвердится сама через 48 часов.</p>}
        <Lines bill={bill} editable={canMark} reload={reload} mark={mark} /></section>
      {manage && bill.status === 'open' && (
        <>
          {/* Nobody to remind once everyone has marked payment: then closing the bill is the next step and leads. */}
          {!allPaid && <>
            <ConfirmButton className="btn wide" label="Напомнить должникам" confirmLabel="Отправить личные напоминания?" onConfirm={() => post(`/api/bills/${bill.id}/remind`, 'Напоминания поставлены в очередь')} />
            <ReminderDelivery key={bill.id} billId={bill.id} />
          </>}
          <div className="actions">
            <button className="btn wide" onClick={() => setEditing(true)}>
              Изменить
            </button>
            <ConfirmButton className={`btn wide${allPaid ? ' primary' : ''}`} label="Закрыть счёт" confirmLabel="Точно закрыть?" onConfirm={() => post(`/api/bills/${bill.id}/close`, 'Счёт закрыт')} />
          </div>
        </>
      )}
      {editing && canBill && <BillForm key="bill-editor" ev={ev} reload={reload} initial={bill} onDone={() => setEditing(false)} />}
    </>
  );
}
