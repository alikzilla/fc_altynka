import { useId, useRef, useState } from 'react';
import { MAX_GUESTS_PER_PLAYER, plural, type InviteCreatedDto, type InviteMessageDto } from '@altynka/core';
import { ActionSheet } from '../components/ActionSheet';
import { Icon } from '../components/Icon';
import { useToast } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { shareLink, shareMessage } from '../lib/tg';

/** Сколько минут ещё держится место: не меньше одной, пока приглашение не сняли. */
export const minutesLeft = (expiresAt: number, now = Date.now()) => Math.max(1, Math.ceil((expiresAt - now) / 60_000));

/** Выбор чата Telegram с готовым «Пошли играть»; без него — обычное «Поделиться» со ссылкой. */
export async function shareInvite(m: InviteMessageDto): Promise<void> {
  if (m.preparedMessageId && (await shareMessage(m.preparedMessageId)) !== null) return;
  shareLink(m.link, m.text);
}

export async function resendInvite(signupId: number): Promise<void> {
  await shareInvite(await api.send<InviteMessageDto>('POST', `/api/signups/${signupId}/invite-message`));
}

/** «Привести друга»: место держится 10 минут, друг принимает ссылку своим профилем и платит сам. */
export function InviteSheet({ eventId, onClose, onInvited }: { eventId: number; onClose: () => void; onInvited: () => void }) {
  const toast = useToast();
  const formId = useId();
  const locked = useRef(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const friend = name.trim();
    if (locked.current || !friend) return;
    locked.current = true; setBusy(true);
    try {
      const r = await api.send<InviteCreatedDto>('POST', `/api/events/${eventId}/invites`, { name: friend });
      onInvited();
      await shareInvite(r);
      locked.current = false; setBusy(false);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'guest_limit') toast(`Можно позвать не больше ${MAX_GUESTS_PER_PLAYER} ${plural(MAX_GUESTS_PER_PLAYER, 'друга', 'друзей', 'друзей')} на матч`, { tone: 'error' });
      else toast(err instanceof ApiError && err.status === 409 ? 'Запись уже закрыта' : 'Не получилось пригласить. Попробуй ещё раз.', { tone: 'error' });
      locked.current = false; setBusy(false);
    }
  }
  return <ActionSheet title="Привести друга" onClose={onClose} busy={busy} footer={<button type="submit" form={formId} className="btn primary wide" disabled={busy || !name.trim()}><Icon name="share" />{busy ? 'Готовим ссылку…' : 'Пригласить'}</button>}>
    <form id={formId} className="form" onSubmit={submit}>
      <label>
        Имя друга
        <input required maxLength={24} enterKeyHint="send" autoComplete="off" value={name} onChange={e => setName(e.target.value)} disabled={busy} />
      </label>
      <p className="muted">Держим место 10 минут. Друг откроет ссылку в Telegram, запишется сам и заплатит свою долю.</p>
    </form>
  </ActionSheet>;
}
