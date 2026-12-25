import { Link } from 'wouter';
import { Icon } from './Icon';

/**
 * Вход в объявление лучших на экране итогов опроса: после матча действующий MVP открывает его и объявляет награды
 * по порядку, от вратаря до нового MVP. Итоги уже видны всем участникам, поэтому карточка тоже видна всем.
 */
export function AwardsShowBanner({ eventId }: { eventId: number }) {
  return <section className="card awards-show-banner" aria-labelledby="awards-show-banner-title">
    <h2 id="awards-show-banner-title"><Icon name="crown" />Объявить лучших матча</h2>
    <p>По одной награде: от вратаря до MVP. Имя открывается по касанию.</p>
    <Link className="btn primary wide" href={`/event/${eventId}/awards`}>Начать объявление</Link>
  </section>;
}
