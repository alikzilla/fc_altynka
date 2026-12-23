import { plural, type RewindReleaseDto } from '@altynka/core';
import { useState } from 'react';
import { Link } from 'wouter';
import { useResource } from '../hooks/useResource';
import { api } from '../lib/api';
import { haptic } from '../lib/tg';
import { useMe, useUpdateMe } from '../state/me';
import { Icon } from './Icon';
import { ConfirmButton, useToast } from './ui';

/**
 * Вход в итоги года: на главной и в профиле с 1 декабря до конца января. Сервер присылает `me.rewind`, только когда
 * итоги видны: после публикации — всем, до неё — владельцу приложения, у которого под баннером кнопка публикации.
 */
export function RewindBanner({ from, className = '' }: { from?: 'profile'; className?: string }) {
  const rewind = useMe().rewind;
  if (!rewind) return null;
  const { year } = rewind;
  return <>
    <Link className={`card rewind-banner ${className}`} href={`/rewind/${year}${from ? `?from=${from}` : ''}`}>
      <span className="rewind-banner-year" aria-hidden="true">{year}</span>
      <span className="rewind-banner-copy"><b>Твой {year} в футболе</b><small>Итоги года: голы, партнёры, награды</small></span>
      <Icon name="arrow" />
    </Link>
    {rewind.canPublish && <RewindPublish year={year} />}
  </>;
}

/** «Опубликовать рекап»: второе нажатие подтверждает, на кнопке — сколько игроков получат сообщение бота. */
function RewindPublish({ year }: { year: number }) {
  const { data } = useResource<RewindReleaseDto>(`/api/rewind/${year}/release`);
  const updateMe = useUpdateMe();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const people = data ? `${data.recipients} ${plural(data.recipients, 'игроку', 'игрокам', 'игрокам')}` : '';
  async function publish() {
    setBusy(true);
    try {
      const release = await api.send<RewindReleaseDto>('POST', `/api/rewind/${year}/release`, { confirm: 'publish' });
      haptic('success');
      updateMe(me => ({ ...me, rewind: { year, published: true, canPublish: false } }));
      toast(`Рекап опубликован. Бот пишет ${release.recipients} ${plural(release.recipients, 'игроку', 'игрокам', 'игрокам')}`);
    } catch {
      toast('Не получилось опубликовать рекап', { tone: 'error' });
    } finally { setBusy(false); }
  }
  return <section className="card rewind-publish" aria-label="Публикация итогов года">
    <p><b>Итоги {year} пока видишь только ты.</b> После публикации они появятся у всех игроков{people ? `, и бот напишет ${people}` : ''}. Отменить нельзя.</p>
    <ConfirmButton className="btn primary wide" label="Опубликовать рекап" confirmLabel={people ? `Отправить ${people}?` : 'Опубликовать для всех?'} disabled={busy || !data} onConfirm={publish} />
  </section>;
}
