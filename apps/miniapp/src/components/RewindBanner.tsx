import { plural, type RewindReleaseDto } from '@altynka/core';
import { useState } from 'react';
import { Link } from 'wouter';
import { useResource } from '../hooks/useResource';
import { api } from '../lib/api';
import { haptic } from '../lib/tg';
import { useMe, useUpdateMe } from '../state/me';
import { ActionSheet } from './ActionSheet';
import { Icon } from './Icon';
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
  return <Link className={`card rewind-banner ${className}`} href={`/rewind/${year}${from ? `?from=${from}` : ''}`}>
    <span className="rewind-banner-year" aria-hidden="true">{year}</span>
    <span className="rewind-banner-copy"><b>Твой {year} в футболе</b><small>Итоги года: голы, партнёры, награды</small></span>
    <Icon name="arrow" />
  </Link>;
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
