import { formatDateRu, formatDayMonthRu, type EventDetailDto } from '@altynka/core';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { ActionSheet } from './ActionSheet';
import { MatchDatePicker } from './MatchDatePicker';
import { useToast } from './ui';

/** Перенос матча на другой день: меняется только дата, запись, время и поле остаются. */
export function MoveDateSheet({ ev, onClose, onMoved }: { ev: EventDetailDto; onClose: () => void; onMoved: () => void }) {
  const toast = useToast();
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locked = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function submit() {
    if (!date || locked.current) return;
    locked.current = true; setError(null); setBusy(true);
    try {
      await api.send('POST', `/api/events/${ev.id}/date`, { date });
      if (!mounted.current) return;
      toast('Матч перенесён, группа получила уведомление');
      onMoved();
      onClose();
    } catch (err) {
      if (!mounted.current) return;
      const code = err instanceof ApiError ? err.code : null;
      setError(code === 'past_date' ? 'Выбери сегодняшний или будущий день'
        : code === 'past_start' ? 'В этот день время начала уже прошло. Выбери другой день или сначала измени время.'
        : err instanceof ApiError && err.status === 409 ? 'Матч уже нельзя перенести. Вернись к матчу, чтобы увидеть его состояние.'
        : 'Не получилось перенести матч. Попробуй ещё раз.');
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return <ActionSheet title="Перенести матч" description={`Сейчас: ${formatDateRu(ev.date)}`} onClose={onClose} busy={busy}
    footer={<button type="button" className="btn primary wide" disabled={busy || !date} onClick={submit}>{busy ? 'Переносим…' : date ? `Перенести на ${formatDayMonthRu(date)}` : 'Выбери день'}</button>}>
    <div className="form">
      <MatchDatePicker communityId={ev.community.id} date={date} current={ev.date} onPick={d => { setDate(d); setError(null); }} />
      <p className="muted">Запись, время и поле останутся. Участники получат уведомление о переносе.</p>
      {error && <p className="field-error" role="alert">{error}</p>}
    </div>
  </ActionSheet>;
}
