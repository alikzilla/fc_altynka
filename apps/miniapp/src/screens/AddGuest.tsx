import { useId, useRef, useState } from 'react';
import { MAX_GUESTS_PER_PLAYER, plural } from '@altynka/core';
import { api, ApiError } from '../lib/api';
import { ActionSheet } from '../components/ActionSheet';
import { useToast } from '../components/ui';

/** «Гостя по имени»: для того, кто не может открыть ссылку в Telegram. Место сразу его, долю платит записавший. */
export function AddGuestSheet({ eventId, onClose, onAdded }: { eventId: number; onClose: () => void; onAdded: () => void }) {
  const toast = useToast();
  const formId = useId();
  const locked = useRef(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const guest = name.trim();
    if (locked.current || !guest) return;
    locked.current = true; setBusy(true);
    try {
      const r = await api.send<{ kind: 'main' | 'reserve'; position: number }>('POST', `/api/events/${eventId}/guests`, { name: guest });
      toast(r.kind === 'main' ? `Гость в основе, №${r.position}` : `Мест нет, гость в резерве №${r.position}`);
      onAdded();
      locked.current = false; setBusy(false);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'guest_exists') toast(`${guest} уже в списке`);
      else if (err instanceof ApiError && err.code === 'guest_limit') toast(`Можно позвать не больше ${MAX_GUESTS_PER_PLAYER} ${plural(MAX_GUESTS_PER_PLAYER, 'гостя', 'гостей', 'гостей')} на матч`, { tone: 'error' });
      else toast(err instanceof ApiError && err.status === 409 ? 'Запись уже закрыта' : 'Не получилось записать гостя. Попробуй ещё раз.', { tone: 'error' });
      locked.current = false; setBusy(false);
    }
  }
  return <ActionSheet title="Записать гостя" onClose={onClose} busy={busy} footer={<button type="submit" form={formId} className="btn primary wide" disabled={busy || !name.trim()}>{busy ? 'Записываем…' : 'Записать'}</button>}>
    <form id={formId} className="form" onSubmit={submit}>
      <label>
        Имя гостя
        <input required maxLength={24} enterKeyHint="done" autoComplete="off" value={name} onChange={e => setName(e.target.value)} disabled={busy} />
      </label>
      <p className="muted">Для того, кто не может открыть ссылку в Telegram. Гость встанет в очередь как все, его долю в счёте повесим на тебя.</p>
    </form>
  </ActionSheet>;
}
