import { Link } from 'wouter';
import { Icon } from './Icon';
import { RewindPlayer } from './RewindArt';

const COLORS = ['#ffd23f', '#ff6a3d', '#ff2d87'] as const;

/**
 * Вход в объявление лучших на экране итогов опроса: после матча действующий MVP открывает его и объявляет награды
 * по порядку, от вратаря до нового MVP. Итоги уже видны всем участникам, поэтому кнопка тоже видна всем.
 */
export function AwardsShowBanner({ eventId }: { eventId: number }) {
  return <Link className="card rewind-banner awards-show-banner" href={`/event/${eventId}/awards`}>
    <span className="rewind-banner-copy">
      <span className="rewind-banner-kicker">Церемония</span>
      <b>Объявить лучших матча</b>
      <small>От вратаря до MVP, по одному касанию</small>
      <span className="rewind-banner-cta">Начать<Icon name="arrow" /></span>
    </span>
    <RewindPlayer pose="trophy" colors={COLORS} className="rewind-banner-player" />
  </Link>;
}
