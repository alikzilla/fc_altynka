import { AWARD_LABEL, AWARD_SHORT_LABEL, CEREMONY_TITLES, plural, pointsWord, type AwardKey, type AwardPersonDto, type MatchAwardsDto, type MatchReviewDto, type ReviewPlayerStats } from '@altynka/core';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useParams } from 'wouter';
import { LegendFigure } from '../components/LegendFigure';
import { Avatar, Icon } from '../components/Icon';
import type { LegendPoseKey } from '../components/legendPoses';
import { ErrorNote, Screen } from '../components/ui';
import { useResource } from '../hooks/useResource';
import { haptic } from '../lib/tg';

/** Дольше — это удержание, а не касание: как в итогах года. */
const HOLD_MS = 280;
const NBSP = '\u00a0';
const n = (value: number, one: string, few: string, many: string) => `${value}${NBSP}${plural(value, one, few, many)}`;

/**
 * Ступень объявления: категория до касания (`teaser`) и победитель после. У вступления и финала тизера нет.
 * `award` задаёт цвет награды, как у карточек церемонии в ленте: MVP и тройка — золото, позиции — свои цвета.
 */
export interface ShowStep { key: string; label: string; award: AwardKey | 'intro' | 'finale'; pose: LegendPoseKey; teaser?: { title: string; line: string }; body: ReactNode }

type Person = AwardPersonDto;
type Stats = Map<number, ReviewPlayerStats>;

/** «А», «А и Б», «А, Б и В». */
const names = (people: readonly Person[]) => people.length < 2 ? people[0]?.name ?? '' : `${people.slice(0, -1).map(p => p.name).join(', ')} и ${people[people.length - 1].name}`;
/** Титул под именем: один и тот же у одного игрока, чтобы повтор показа не менял слова. */
const titleFor = (award: AwardKey, userId: number) => CEREMONY_TITLES[award][userId % CEREMONY_TITLES[award].length];

/** Цифры за матч по протоколу, только ненулевые голы и пасы, как в ленте; пусто, если игр не записывали. */
function statsLine(s: ReviewPlayerStats | undefined): string {
  if (!s?.games) return '';
  const parts = [...(s.goals ? [n(s.goals, 'гол', 'гола', 'голов')] : []), ...(s.assistsTracked && s.assists ? [n(s.assists, 'пас', 'паса', 'пасов')] : []), `${n(s.wins, 'победа', 'победы', 'побед')} из${NBSP}${s.games}`];
  return parts.join(' · ');
}

function Winners({ people, stats, title, chip, crown = false }: { people: readonly Person[]; stats: Stats; title: string; chip: string; crown?: boolean }) {
  const single = people.length === 1 ? people[0] : null;
  const line = single ? statsLine(stats.get(single.userId)) : '';
  return <>
    <span className="award-stage-faces">{people.slice(0, 3).map(p => <Avatar key={p.userId} name={p.name} photoUrl={p.photoUrl} large />)}</span>
    <h2 className="award-stage-name">{crown && <Icon name="crown" />}{names(people)}</h2>
    <p className="award-stage-title">{title}</p>
    {line && <p className="award-stage-stats">{line}</p>}
    <span className="award-stage-chip">{chip}</span>
  </>;
}

const votes = (count: number) => n(count, 'голос', 'голоса', 'голосов');
const placeName = (place: number) => `${place}-е место`;

/** Позиции объявляются от вратаря к нападающему, потом тройка MVP с конца, MVP — последним. */
/**
 * У каждой номинации фирменная поза легенды на этой позиции, пиктограммой без лица и имени: вратарь — «скорпион»
 * Игиты, защитник — подкат в духе Мальдини, полузащитник — «дэб» Погба, нападающий — медитация Холанда.
 */
const POSITIONS = [
  { key: 'goalkeeper', pose: 'scorpion', line: 'Кто лучше всех сыграл в воротах?' },
  { key: 'defender', pose: 'slide', line: 'Кто лучше всех сыграл в обороне?' },
  { key: 'midfielder', pose: 'dab', line: 'Кто лучше всех вёл игру в центре?' },
  { key: 'forward', pose: 'zen', line: 'Кто опаснее всех играл в атаке?' },
] as const;
/** Тройка MVP: третье место — руки скрещены, как у Мбаппе, второе — пальцы в небо, как у Месси, MVP — «сиу» Роналду. */
const PLACE_POSE: Record<number, LegendPoseKey> = { 2: 'sky', 3: 'crossed' };

/**
 * Ступени объявления лучших матча: вратарь, защитник, полузащитник, нападающий, третий и второй в тройке MVP, MVP.
 * Неприсуждённые награды пропускаются; игроки, разделившие место, объявляются вместе.
 */
export function awardsShowSteps(awards: MatchAwardsDto, participants: MatchReviewDto['participants'], date: string | null): ShowStep[] {
  const stats: Stats = new Map(participants.flatMap(p => p.stats ? [[p.userId, p.stats] as const] : []));
  const steps: ShowStep[] = [{ key: 'intro', label: 'Церемония', award: 'intro', pose: 'trophy', body: <>
    <LegendFigure pose="trophy" className="award-stage-figure" />
    <h2 className="award-stage-name">Лучшие игроки матча</h2>
    {date && <p className="award-stage-title">{date}</p>}
    <p className="award-stage-text">Объявляем по порядку: от вратаря до MVP. Касание открывает имя, следующее касание ведёт дальше.</p>
  </> }];
  for (const pos of POSITIONS) {
    const award = awards[pos.key];
    if (!award?.winners.length) continue;
    steps.push({ key: pos.key, label: AWARD_SHORT_LABEL[pos.key], award: pos.key, pose: pos.pose,
      teaser: { title: AWARD_LABEL[pos.key], line: pos.line },
      body: <Winners people={award.winners} stats={stats} title={award.winners.length > 1 ? `${AWARD_LABEL[pos.key]} · награда на ${award.winners.length === 2 ? 'двоих' : 'троих'}` : titleFor(pos.key, award.winners[0].userId)} chip={votes(award.votes)} /> });
  }
  const mvp = awards.mvp;
  if (mvp?.winners.length) {
    const places = [...new Set((mvp.contenders ?? []).map(c => c.place))].sort((a, b) => b - a);
    for (const place of places) {
      const people = mvp.contenders!.filter(c => c.place === place);
      steps.push({ key: `place-${place}`, label: `Тройка MVP · ${placeName(place)}`, award: 'mvp', pose: PLACE_POSE[place] ?? 'crossed',
        teaser: { title: placeName(place), line: place === 2 ? 'Совсем рядом с MVP. Второе место в голосовании.' : 'Открываем тройку лучших игроков матча.' },
        body: <Winners people={people} stats={stats} title={`${placeName(place)} в голосовании за MVP`} chip={pointsWord(people[0].points)} /> });
    }
    steps.push({ key: 'mvp', label: 'MVP матча', award: 'mvp', pose: 'siu',
      teaser: { title: 'MVP матча', line: 'Главный игрок вечера по голосам партнёров.' },
      body: <Winners people={mvp.winners} stats={stats} crown chip={`${mvp.points !== undefined ? `${pointsWord(mvp.points)} · ` : ''}${votes(mvp.votes)}`}
        title={mvp.winners.length > 1 ? 'MVP на двоих: голоса разделились поровну' : titleFor('mvp', mvp.winners[0].userId)} /> });
  }
  const rows = [
    ...(mvp?.winners.length ? [{ key: 'mvp' as AwardKey, label: 'MVP матча', people: mvp.winners }] : []),
    ...[...POSITIONS].reverse().flatMap(pos => awards[pos.key]?.winners.length ? [{ key: pos.key as AwardKey, label: AWARD_LABEL[pos.key], people: awards[pos.key]!.winners }] : []),
  ];
  steps.push({ key: 'finale', label: 'Итог', award: 'finale', pose: 'trophy', body: <>
    <h2 className="award-stage-name">Лучшие матча</h2>
    <ul className="award-stage-list">{rows.map(row => <li key={row.key} data-award={row.key}>
      <Avatar name={row.people[0].name} photoUrl={row.people[0].photoUrl} />
      <span><small>{row.label}</small><b>{names(row.people)}</b></span>
    </li>)}</ul>
  </> });
  return steps;
}

const matchDate = (at: number | null) => at === null ? null : new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Asia/Almaty' }).format(at);

/** Экран объявления лучших: истории в стиле приложения, которые ведёт тот, кто объявляет. Автолистания нет. */
export function AwardsShow({ eventId: givenId }: { eventId?: number }) {
  const params = useParams<{ id: string }>();
  const eventId = givenId ?? Number(params.id);
  const back = `/event/${eventId}/review`;
  const { data, error, reload } = useResource<MatchReviewDto>(`/api/events/${eventId}/review`);
  return <Screen title="Награды матча" back={back} className="awards-show">
    {error ? <ErrorNote text="Не получилось загрузить награды" retry={reload} />
      : !data ? <div className="award-show"><div className="award-stage" data-award="intro" role="status"><p className="award-stage-text">Готовим награды…</p></div></div>
      : data.state !== 'closed' || !data.awards ? <section className="card"><h2>Награды ещё не готовы</h2><p className="muted">Объявить лучших можно, когда опрос закроется и наберутся голоса.</p></section>
      : <AwardsStories steps={awardsShowSteps(data.awards, data.participants, matchDate(data.completedAt))} back={back} />}
  </Screen>;
}

export function AwardsStories({ steps, back: exit }: { steps: ShowStep[]; back: string }) {
  const [index, setIndex] = useState(0);
  // Сколько ступеней уже открыто: вернувшись назад, имя не прячется снова.
  const [opened, setOpened] = useState(0);
  const press = useRef<{ at: number; x: number } | null>(null);
  const last = steps.length - 1;
  const step = steps[index];
  const hidden = !!step.teaser && index >= opened;
  const forward = useCallback(() => {
    if (steps[index].teaser && index >= opened) {
      setOpened(index + 1);
      haptic(steps[index].key === 'mvp' ? 'success' : 'heavy');
    } else setIndex(i => Math.min(last, i + 1));
  }, [index, last, opened, steps]);
  const back = useCallback(() => setIndex(i => Math.max(0, i - 1)), []);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'ArrowRight' || (e.key === ' ' && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLAnchorElement))) { e.preventDefault(); forward(); }
      else if (e.key === 'ArrowLeft') back();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [back, forward]);
  return <div className="award-show">
    <ol className="award-show-progress" aria-hidden="true">{steps.map((s, i) => <li key={s.key} className={i < index || (i === index && !hidden) ? 'done' : ''} />)}</ol>
    <section key={`${step.key}-${hidden}`} className={`award-stage${hidden ? ' teaser' : ' revealed'}`} data-award={step.award}
      aria-roledescription="карточка" aria-label={`${index + 1} из ${steps.length}`} aria-live="polite" tabIndex={0}
      onPointerDown={e => { press.current = { at: e.timeStamp, x: e.clientX }; }}
      onPointerCancel={() => { press.current = null; }}
      onPointerUp={e => {
        const start = press.current;
        press.current = null;
        if (!start || e.timeStamp - start.at > HOLD_MS) return;
        const box = e.currentTarget.getBoundingClientRect();
        if (start.x - box.left < box.width / 3) back(); else forward();
      }}>
      {!hidden && step.teaser && <LegendFigure pose={step.pose} className="award-stage-ghost" />}
      <span className="award-stage-label">{step.award === 'mvp' && <Icon name="crown" />}{step.label}</span>
      <div className="award-stage-body">
        {hidden ? <>
          <LegendFigure pose={step.pose} className="award-stage-figure" />
          <h2 className="award-stage-name">{step.teaser!.title}</h2>
          <p className="award-stage-text">{step.teaser!.line}</p>
        </> : step.body}
      </div>
    </section>
    <div className="award-show-nav">
      {index === last
        ? <>
            <button type="button" className="btn" onClick={() => { setIndex(0); setOpened(0); }}>Заново</button>
            <Link className="btn primary" href={exit}>Готово</Link>
          </>
        : <>
            <button type="button" className="award-show-arrow" aria-label="Назад" disabled={index === 0} onClick={back}><Icon name="back" /></button>
            {hidden
              ? <button type="button" className="btn primary" onClick={forward}>Открыть</button>
              : <span className="award-show-count">{index + 1} из {steps.length}</span>}
            <button type="button" className="award-show-arrow" aria-label={hidden ? 'Открыть' : 'Дальше'} onClick={forward}><Icon name="back" className="chevron-right" /></button>
          </>}
    </div>
  </div>;
}
