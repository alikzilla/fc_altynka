import { plural, type RewindReleaseDto } from '@altynka/core';
import { useState } from 'react';
import { Link } from 'wouter';
import { useResource } from '../hooks/useResource';
import { api } from '../lib/api';
import { startRewindMusic } from '../lib/rewindMusic';
import { haptic } from '../lib/tg';
import { useMe, useUpdateMe } from '../state/me';
import { ActionSheet } from './ActionSheet';
import { Icon } from './Icon';
import { RewindPlayer } from './RewindArt';
import { ConfirmButton, useToast } from './ui';

/**
 * Вход в итоги года: на главной и в профиле с 1 декабря до конца января. Сервер присылает `me.rewind`, только когда
 * итоги видны: после публикации — всем, до неё — владельцу приложения. Кнопка публикации не здесь, а в отдельном
 * пункте настройки профиля (`RewindPublishSheet`), чтобы её нельзя было нажать случайно.
 */
export function RewindBanner({ from, className = '' }: { from?: 'profile'; className?: string }) {
  const rewind = useMe().rewind;
  if (!rewind) return null;
  const { year } = rewind;
  return <Link className={`card rewind-banner ${className}`} href={`/rewind/${year}${from ? `?from=${from}` : ''}`}
    onClick={() => startRewindMusic('open')}>
    <BannerFan />
    <span className="rewind-banner-copy">
      <span className="rewind-banner-kicker">Итоги года</span>
      <b>Твой {year} в&nbsp;футболе</b>
      <small>Голы, партнёры, награды</small>
      <span className="rewind-banner-cta">Смотреть<Icon name="arrow" /></span>
    </span>
    <RewindPlayer pose="bicycle" colors={BANNER_COLORS} className="rewind-banner-player" />
  </Link>;
}

const BANNER_COLORS = ['#ff2d87', '#ff6a3d', '#ffd23f'] as const;

/** Веер из повторов одной полосы в углу, как фигуры в самих итогах. */
function BannerFan() {
  const stops = ['#3d5afe', '#22d3ee', '#c6f432'];
  return <svg className="rewind-banner-fan" viewBox="0 0 200 200" aria-hidden="true" focusable="false">
    {Array.from({ length: 9 }, (_, i) => <rect key={i} x={-20} y={170} width={210 - i * 14} height={22} rx={11}
      fill={stops[Math.min(2, Math.floor(i / 3))]} opacity={1 - i * .06} transform={`rotate(${-i * 10} 0 200)`} />)}
  </svg>;
}

/** «Опубликовать рекап»: второе нажатие подтверждает, на кнопке — сколько игроков получат сообщение бота. */
export function RewindPublishSheet({ year, onClose }: { year: number; onClose: () => void }) {
  const { data } = useResource<RewindReleaseDto>(`/api/rewind/${year}/release`);
  const updateMe = useUpdateMe();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const people = data ? `${data.recipients} ${plural(data.recipients, 'игроку', 'игрокам', 'игрокам')}` : '';
  const groups = data ? `${data.groups} ${plural(data.groups, 'группу', 'группы', 'групп')}` : '';
  async function publish() {
    setBusy(true);
    try {
      const release = await api.send<RewindReleaseDto>('POST', `/api/rewind/${year}/release`, { confirm: 'publish' });
      haptic('success');
      updateMe(me => ({ ...me, rewind: { year, published: true, canPublish: false } }));
      toast(`Рекап опубликован. Бот пишет ${release.recipients} ${plural(release.recipients, 'игроку', 'игрокам', 'игрокам')}`);
      onClose();
    } catch {
      toast('Не получилось опубликовать рекап', { tone: 'error' });
    } finally { setBusy(false); }
  }
  return <ActionSheet title={`Рекап ${year}`} onClose={onClose} busy={busy}
    footer={<ConfirmButton className="btn primary wide" label="Опубликовать рекап" confirmLabel={people ? `Отправить ${people} и в ${groups}?` : 'Опубликовать для всех?'} disabled={busy || !data} onConfirm={publish} />}>
    <div className="rewind-publish">
      <p><b>Итоги {year} пока видишь только ты.</b></p>
      <p>После публикации они появятся у всех игроков на главной и в профиле{people ? `, а бот напишет «Вышел рекап ${year} года» в личку ${people} и пост в ${groups}` : ''}.</p>
      <p>Публикация одна и не отменяется. Кнопка срабатывает со второго нажатия.</p>
    </div>
  </ActionSheet>;
}
