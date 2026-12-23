import type { EventsListDto } from '@altynka/core';
import { useRef, useState } from 'react';
import { Link } from 'wouter';
import { Icon } from '../components/Icon';
import { MatchCard, MatchRow } from '../components/MatchCard';
import { creatableCommunities, showGroups, useMe } from '../state/me';
import { useNotifications } from '../state/notifications';
import { ConnectGroupButton, CONNECT_BOT_TEXT } from '../components/ConnectGroup';
import { TaskCard } from '../components/TaskCard';
import { ResultCard } from '../components/ResultCard';
import { NewsFeed } from '../components/NewsFeed';
import { formatDateRu, todayAlmaty } from '@altynka/core';
import { GroupTag } from '../components/GroupTag';
import { Screen, EmptyState, ErrorNote, useReveal } from '../components/ui';
import { HomeMatchSkeleton, HomeTasksSkeleton } from '../components/skeletons';
import { useResource } from '../hooks/useResource';

export function Home() {
  const me = useMe();
  const { data, error, loading, reload } = useResource<EventsListDto>('/api/events');
  const notifications = useNotifications();
  const reveal = useReveal(loading && !data);
  const revealTasks = useReveal(notifications.loading && !notifications.data);
  const canCreate = creatableCommunities(me).length > 0;
  const carousel = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const upcoming = data?.active.filter(e => e.status === 'collecting' || e.status === 'scheduled' || e.status === 'playing').sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id) ?? [];
  const tasks = notifications.data?.tasks ?? [];
  // Пришёл по приглашению и в группах не состоит: вместо «подключи бота» — его матчи.
  const guestMatches = me.guestMatches ?? [];
  const guestOnly = me.communities.length === 0 && guestMatches.length > 0;
  const latest = data ? [...data.active.filter(e => e.status === 'billing'), ...data.past].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).slice(0, 1) : [];
  // A match played in the last two days leads the screen with its result until the night is wrapped up.
  const recent = latest[0]?.myResult && latest[0].date >= daysAgo(2) ? latest[0] : null;
  // The result card already offers its own payment and survey; the list keeps the rest.
  const otherTasks = recent ? tasks.filter(t => !('eventId' in t) || t.eventId !== recent.id || t.kind === 'schedule') : tasks;
  // The result of the last match rides in the same carousel, after the upcoming matches.
  const slides = upcoming.length + (recent ? 1 : 0);
  function go(direction: number) {
    const next = Math.max(0, Math.min(slides - 1, index + direction));
    const node = carousel.current?.children[next] as HTMLElement | undefined;
    if (node) carousel.current?.scrollTo({ left: node.offsetLeft, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }
  // Соцсеть: поиск людей и команд — в шапке главной, как в привычных соцсетях.
  const search = me.social ? <Link href="/discover" className="sheet-close screen-search" aria-label="Поиск игроков и команд"><Icon name="search" /></Link> : undefined;
  return <Screen title={recent && !upcoming.length ? 'Последний матч' : 'Ближайший матч'} action={search}>
    {recent && !upcoming.length && <ResultCard event={recent} result={recent.myResult!} tasks={tasks} />}
    {loading && !data && <HomeMatchSkeleton />}
    {error && <ErrorNote text="Не получилось загрузить сборы" retry={reload} />}
    {data && (upcoming.length ? <>
      <div className={`match-carousel ${slides === 1 ? 'single' : ''} ${reveal}`} role="region" aria-label="Ближайшие матчи" ref={carousel} onScroll={e => {
        const el = e.currentTarget;
        const first = el.children[0] as HTMLElement;
        if (first) setIndex(Math.min(slides - 1, Math.round(el.scrollLeft / (first.offsetWidth + 12))));
      }}>{upcoming.map((event, i) => <MatchCard key={event.id} event={event} index={i} />)}{recent && <ResultCard event={recent} result={recent.myResult!} tasks={tasks} />}</div>
      {slides > 1 && <div className={`carousel-controls ${reveal}`}><button className="carousel-arrow" onClick={() => go(-1)} disabled={index === 0} aria-label="Предыдущий матч"><Icon name="back" /></button><span aria-live="polite">{index + 1} из {slides}</span><button className="carousel-arrow" onClick={() => go(1)} disabled={index === slides - 1} aria-label="Следующий матч"><Icon name="back" className="chevron-right" /></button></div>}
    </> : guestOnly ? null : <EmptyState className={reveal} title="Нет ближайших матчей" text={me.communities.length === 0 ? CONNECT_BOT_TEXT : canCreate ? 'Открой запись на следующий матч.' : 'Организатор ещё не открыл сбор.'} action={me.communities.length === 0 ? <ConnectGroupButton /> : canCreate && <Link className="btn primary" href="/new">Создать матч</Link>} />)}
    {guestMatches.length > 0 && <section className={`home-section ${reveal}`} aria-labelledby="home-guest"><div className="section-heading"><h2 id="home-guest">Ты гость</h2></div>
      <div className="card list material-graphite guest-matches">{guestMatches.map(g => <Link key={g.eventId} className="guest-match-row" href={`/event/${g.eventId}`}>
        <span className="guest-match-copy"><GroupTag community={g.community} always /><span>{formatDateRu(g.date)}{g.startTime ? `, ${g.startTime}` : ''}</span></span><Icon name="back" className="chevron-right" />
      </Link>)}</div></section>}
    {/* Соцсеть: матч со свободными местами или команда в своём городе — короткий вход в «Найти игру». */}
    {me.social && data && <Link className={`card material-graphite task-preview discover-entry find-entry ${reveal}`} href="/find">
      <span className="task-icon"><Icon name="ball" /></span>
      <span className="task-copy"><b>Найти игру</b><small>{me.find?.city ? `Матчи со свободными местами и объявления, ${me.find.city}` : 'Матчи со свободными местами и объявления в твоём городе'}</small></span>
      <Icon name="back" className="chevron-right" />
    </Link>}
    {(notifications.loading && !notifications.data || notifications.error || otherTasks.length > 0) && <section className="home-section" aria-labelledby="home-tasks"><div className="section-heading"><h2 id="home-tasks">Нужно сделать</h2><Link href="/notifications">Все задачи<Icon name="arrow" /></Link></div>
      {notifications.loading && !notifications.data && <HomeTasksSkeleton groups={showGroups(me)} />}
      {notifications.error && <ErrorNote text="Не получилось обновить задачи" retry={notifications.reload} />}
      {otherTasks.length > 0 && <div className={`task-list compact-tasks ${revealTasks}`}>{otherTasks.slice(0, 2).map(task => <TaskCard key={task.id} task={task} compact />)}</div>}
    </section>}
    {data && (upcoming.length > 1 || latest.length > 0 && !recent) && <section className={`home-section ${reveal}`} aria-labelledby="home-next"><div className="section-heading"><h2 id="home-next">{upcoming.length > 1 ? 'Дальше играем' : 'Последний матч'}</h2><Link href="/matches">Все матчи<Icon name="arrow" /></Link></div>{(upcoming.length > 1 ? upcoming.slice(1, 4) : latest).map(event => <MatchRow key={event.id} event={event} />)}</section>}
    <NewsFeed />
  </Screen>;
}

function daysAgo(days: number): string {
  return todayAlmaty(new Date(Date.now() - days * 86_400_000));
}
