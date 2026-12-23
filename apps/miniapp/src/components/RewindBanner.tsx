import { rewindYearAt } from '@altynka/core';
import { Link } from 'wouter';
import { Icon } from './Icon';

/** Вход в итоги года: на главной и в профиле с 1 декабря до конца января. */
export function RewindBanner({ from, className = '' }: { from?: 'profile'; className?: string }) {
  const year = rewindYearAt(Date.now());
  if (year === null) return null;
  return <Link className={`card rewind-banner ${className}`} href={`/rewind/${year}${from ? `?from=${from}` : ''}`}>
    <span className="rewind-banner-year" aria-hidden="true">{year}</span>
    <span className="rewind-banner-copy"><b>Твой {year} в футболе</b><small>Итоги года: голы, партнёры, награды</small></span>
    <Icon name="arrow" />
  </Link>;
}
