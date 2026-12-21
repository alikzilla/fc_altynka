import { formatDateRu, type InvitePreviewDto } from '@altynka/core';
import { useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { GROUP_COLORS } from '../components/GroupTag';
import { Icon } from '../components/Icon';
import { Screen, useToast } from '../components/ui';
import { useResource } from '../hooks/useResource';
import { api, ApiError } from '../lib/api';
import { requestWriteAccess } from '../lib/tg';
import { useMe } from '../state/me';
import { minutesLeft } from './InviteFriend';

/** Экран ссылки-приглашения `startapp=i<token>`: матч, напоминания и «Иду». */
export function InviteAccept({ token }: { token: string }) {
  const me = useMe();
  const toast = useToast();
  const [, navigate] = useLocation();
  const { data, error, reload } = useResource<InvitePreviewDto>(`/api/invites/${token}`, { alwaysRefresh: true });
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);

  async function claim() {
    if (locked.current || !data) return;
    locked.current = true; setBusy(true);
    try {
      // Напоминания придут, только если бот может писать: спрашиваем Telegram до записи.
      if (notify && !me.notifications?.available) await requestWriteAccess();
      const r = await api.send<{ eventId: number }>('POST', `/api/invites/${token}/claim`, { notify });
      navigate(`/event/${r.eventId}`, { replace: true });
    } catch (err) {
      const code = err instanceof ApiError ? err.code : '';
      if (code === 'already_signed_up') { toast('Ты уже записан'); navigate(`/event/${data.eventId}`, { replace: true }); }
      else if (code === 'own_invite') toast('Это твоё приглашение. Отправь его другу.');
      else if (code === 'invite_expired' || code === 'invite_used' || code === 'not_found') reload();
      else toast('Не получилось записаться. Попробуй ещё раз.', { tone: 'error' });
    } finally { locked.current = false; setBusy(false); }
  }

  if (error && error.status === 404) return <Screen title="Приглашение"><section className="card invite-note"><h2>Приглашение уже принято</h2><p className="muted">Ссылку уже открыл кто-то другой или она неверная. Попроси друга позвать тебя ещё раз.</p></section></Screen>;
  if (!data) return <Screen title="Приглашение"><p className="muted" aria-busy="true">Загружаем…</p></Screen>;
  if (data.state === 'expired') return <Screen title="Приглашение" subtitle={data.communityTitle}><section className="card invite-note"><h2>Приглашение истекло</h2><p className="muted">Место держали 10 минут. Попроси друга позвать тебя ещё раз.</p></section></Screen>;
  return <Screen title="Приглашение" subtitle={`${data.inviterName} зовёт тебя на матч`} className="invite-screen">
    <section className="card material-plum event-summary" aria-label="Матч">
      <div className="match-summary-top"><span className="group-tag"><i aria-hidden="true" style={{ background: GROUP_COLORS[data.communityId % GROUP_COLORS.length] }} /><span>{data.communityTitle}</span></span><p className={`match-detail-time ${!data.startTime ? 'unknown' : ''}`}>{data.startTime ?? 'Время уточняется'}</p></div>
      <p className="match-detail-place"><Icon name="pin" /><span>{[data.place, formatDateRu(data.date)].filter(Boolean).join(' · ')}</span></p>
      <div className="match-personal"><span className="match-personal-status"><Icon name="clock" />Место держим ещё {minutesLeft(data.expiresAt)} мин</span></div>
    </section>
    <div className="card material-graphite system-settings-list">
      <label className="system-switch-row">
        <span className="system-switch-copy"><b>Напоминания о матче</b><small id="invite-notify-description">Бот напишет перед игрой</small></span>
        <input className="system-switch-input" type="checkbox" role="switch" aria-label="Напоминания о матче" aria-describedby="invite-notify-description" checked={notify} disabled={busy} onChange={e => setNotify(e.target.checked)} />
        <span className="system-switch-control" aria-hidden="true" />
      </label>
    </div>
    <p className="muted">Долю за поле платишь сам, счёт придёт после матча.</p>
    <button type="button" className="btn primary wide invite-go" disabled={busy} onClick={() => void claim()}>{busy ? 'Записываем…' : 'Иду'}</button>
  </Screen>;
}
