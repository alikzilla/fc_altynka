import { AWARD_LABEL, CEREMONY_TITLES, plural, pointsWord, type AwardPersonDto, type MatchAwardsDto, type MatchReviewDto, type ReviewPlayerStats } from '@altynka/core';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useParams } from 'wouter';
import { Avatar, Icon } from '../components/Icon';
import { RewindPlayer } from '../components/RewindArt';
import type { RewindPose } from '../components/rewindPoses';
import { REWIND_SHAPES, RewindShapes } from '../components/RewindShapes';
import { ErrorNote } from '../components/ui';
import { useResource } from '../hooks/useResource';
import { haptic, useBackButton } from '../lib/tg';

/** Дольше — это удержание, а не касание: как в итогах года. */
const HOLD_MS = 280;
const NBSP = '\u00a0';
const n = (value: number, one: string, few: string, many: string) => `${value}${NBSP}${plural(value, one, few, many)}`;

type Tone = 'lime' | 'pink' | 'blue' | 'orange' | 'violet' | 'mint' | 'cream' | 'black';
const TONE_BG: Record<Tone, string> = { lime: '#c6f432', pink: '#ff4fa3', blue: '#3d5afe', orange: '#ff7a1a', violet: '#6c2bd9', mint: '#2de2a6', cream: '#fff1d6', black: '#0b0b0f' };
const SHAPE_COLORS: Record<Tone, readonly string[]> = {
  black: ['#ff2d87', '#ff6a3d', '#ffd23f'], mint: ['#3d5afe', '#c6f432', '#fff1d6'], blue: ['#22d3ee', '#c6f432', '#ffd23f'],
  pink: ['#6c2bd9', '#ffd23f', '#ffc2e0'], lime: ['#3d5afe', '#2de2a6', '#ff4fa3'], violet: ['#ff4fa3', '#2de2a6', '#ffc2e0'],
  orange: ['#ffd23f', '#6c2bd9', '#fff1d6'], cream: ['#ff7a1a', '#2de2a6', '#3d5afe'],
};

/** Ступень объявления: категория до касания (`teaser`) и победитель после. У вступления и финала тизера нет. */
export interface ShowStep { key: string; kicker: string; tone: Tone; art: RewindPose | null; teaser?: { title: string; line: string }; body: ReactNode }

type Person = AwardPersonDto;
type Stats = Map<number, ReviewPlayerStats>;

/** «А», «А и Б», «А, Б и В». */
const names = (people: readonly Person[]) => people.length < 2 ? people[0]?.name ?? '' : `${people.slice(0, -1).map(p => p.name).join(', ')} и ${people[people.length - 1].name}`;
/** Титул под именем: один и тот же у одного игрока, чтобы повтор показа не менял слова. */
const titleFor = (award: keyof typeof CEREMONY_TITLES, userId: number) => CEREMONY_TITLES[award][userId % CEREMONY_TITLES[award].length];

/** Цифры за матч по протоколу, только ненулевые голы и пасы, как в ленте; пусто, если игр не записывали. */
function statsLine(s: ReviewPlayerStats | undefined): string {
  if (!s?.games) return '';
  const parts = [...(s.goals ? [n(s.goals, 'гол', 'гола', 'голов')] : []), ...(s.assistsTracked && s.assists ? [n(s.assists, 'пас', 'паса', 'пасов')] : []), `${n(s.wins, 'победа', 'победы', 'побед')} из${NBSP}${s.games}`];
  return parts.join(' · ');
}

function Winners({ people, stats, title, chip, crown = false }: { people: readonly Person[]; stats: Stats; title: string; chip: string; crown?: boolean }) {
  const single = people.length === 1 ? people[0] : null;
  return <>
    <div className={`awards-show-faces${crown ? ' crown' : ''}`}>{people.slice(0, 3).map(p => <Avatar key={p.userId} name={p.name} photoUrl={p.photoUrl} large />)}</div>
    <h2 className="rewind-title rewind-title-big awards-show-name">{crown && <Icon name="crown" />}{names(people)}</h2>
    <p className="rewind-line">{title}</p>
    {single && statsLine(stats.get(single.userId)) && <p className="rewind-line awards-show-stats">{statsLine(stats.get(single.userId))}</p>}
    <p className="rewind-pill">{chip}</p>
  </>;
}

const votes = (count: number) => n(count, 'голос', 'голоса', 'голосов');
const placeName = (place: number) => `${place}-е место`;

/** Позиции объявляются от вратаря к нападающему, потом тройка MVP с конца, MVP — последним. */
const POSITIONS = [
  { key: 'goalkeeper', tone: 'mint', art: 'dive', line: 'Кто лучше всех сыграл в воротах?' },
  { key: 'defender', tone: 'blue', art: 'duel', line: 'Кто лучше всех сыграл в обороне?' },
  { key: 'midfielder', tone: 'pink', art: 'dribble', line: 'Кто лучше всех вёл игру в центре?' },
  { key: 'forward', tone: 'orange', art: 'strike', line: 'Кто опаснее всех играл в атаке?' },
] as const;

/**
 * Ступени объявления лучших матча: вратарь, защитник, полузащитник, нападающий, третий и второй в тройке MVP, MVP.
 * Неприсуждённые награды пропускаются; игроки, разделившие место, объявляются вместе.
 */
export function awardsShowSteps(awards: MatchAwardsDto, participants: MatchReviewDto['participants'], date: string | null): ShowStep[] {
  const stats: Stats = new Map(participants.flatMap(p => p.stats ? [[p.userId, p.stats] as const] : []));
  const steps: ShowStep[] = [{ key: 'intro', kicker: 'Награды матча', tone: 'black', art: 'leap', body: <>
    <h2 className="rewind-title rewind-title-big">Лучшие игроки матча</h2>
    {date && <p className="rewind-pill">{date}</p>}
    <p className="rewind-line">Объявляем по порядку: от вратаря до MVP. Касание открывает имя, следующее касание ведёт дальше.</p>
  </> }];
  for (const pos of POSITIONS) {
    const award = awards[pos.key];
    if (!award?.winners.length) continue;
    steps.push({ key: pos.key, kicker: AWARD_LABEL[pos.key], tone: pos.tone, art: pos.art,
      teaser: { title: AWARD_LABEL[pos.key], line: pos.line },
      body: <Winners people={award.winners} stats={stats} title={award.winners.length > 1 ? `Делят награду: ${AWARD_LABEL[pos.key].toLocaleLowerCase('ru')}` : titleFor(pos.key, award.winners[0].userId)} chip={votes(award.votes)} /> });
  }
  const mvp = awards.mvp;
  if (mvp?.winners.length) {
    const places = [...new Set((mvp.contenders ?? []).map(c => c.place))].sort((a, b) => b - a);
    for (const place of places) {
      const people = mvp.contenders!.filter(c => c.place === place);
      steps.push({ key: `place-${place}`, kicker: `Тройка MVP · ${placeName(place)}`, tone: place === 2 ? 'lime' : 'violet', art: 'medal',
        teaser: { title: placeName(place), line: place === 2 ? 'Совсем рядом с MVP. Второе место в голосовании.' : 'Открываем тройку лучших игроков матча.' },
        body: <Winners people={people} stats={stats} title={`${placeName(place)} в голосовании за MVP`} chip={pointsWord(people[0].points)} /> });
    }
    steps.push({ key: 'mvp', kicker: 'MVP матча', tone: 'cream', art: 'trophy',
      teaser: { title: 'MVP матча', line: 'Главный игрок вечера по голосам партнёров.' },
      body: <Winners people={mvp.winners} stats={stats} crown chip={`${mvp.points !== undefined ? `${pointsWord(mvp.points)} · ` : ''}${votes(mvp.votes)}`}
        title={mvp.winners.length > 1 ? 'MVP на двоих: голоса разделились поровну' : titleFor('mvp', mvp.winners[0].userId)} /> });
  }
  const rows = [
    ...POSITIONS.flatMap(pos => awards[pos.key]?.winners.length ? [{ label: AWARD_LABEL[pos.key], people: awards[pos.key]!.winners }] : []),
    ...(mvp?.winners.length ? [{ label: 'MVP матча', people: mvp.winners }] : []),
  ].reverse();
  steps.push({ key: 'finale', kicker: 'Итог', tone: 'black', art: null, body: <>
    <h2 className="rewind-title">Лучшие матча</h2>
    <ol className="rewind-people">{rows.map(row => <li key={row.label}>
      <Avatar name={row.people[0].name} photoUrl={row.people[0].photoUrl} />
      <span className="rewind-person"><small>{row.label}</small><b>{names(row.people)}</b></span>
    </li>)}</ol>
    <p className="rewind-line">Поздравляем! Все оценки и награды — на экране итогов опроса.</p>
  </> });
  return steps;
}

const matchDate = (at: number | null) => at === null ? null : new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Asia/Almaty' }).format(at);

/** Экран объявления лучших: сторис на весь экран, которые ведёт тот, кто объявляет. Автолистания нет. */
export function AwardsShow({ eventId: givenId }: { eventId?: number }) {
  const params = useParams<{ id: string }>();
  const eventId = givenId ?? Number(params.id);
  const [, navigate] = useLocation();
  const close = useCallback(() => navigate(`/event/${eventId}/review`), [eventId, navigate]);
  useBackButton(close);
  const { data, error, reload } = useResource<MatchReviewDto>(`/api/events/${eventId}/review`);
  return <main className="rewind awards-show" aria-label="Объявление лучших игроков матча">
    {error ? <div className="rewind-state"><ErrorNote text="Не получилось загрузить награды" retry={reload} /><button type="button" className="btn wide" onClick={close}>Закрыть</button></div>
      : !data ? <div className="rewind-state rewind-loading" role="status"><p className="rewind-line">Готовим награды…</p></div>
      : data.state !== 'closed' || !data.awards ? <div className="rewind-state"><h2 className="rewind-title">Награды ещё не готовы</h2><p className="rewind-line">Объявить лучших можно, когда опрос закроется и наберутся голоса.</p><button type="button" className="btn wide" onClick={close}>К опросу</button></div>
      : <AwardsStories steps={awardsShowSteps(data.awards, data.participants, matchDate(data.completedAt))} onClose={close} />}
  </main>;
}

export function AwardsStories({ steps, onClose }: { steps: ShowStep[]; onClose: () => void }) {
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
      if (e.key === 'ArrowRight' || (e.key === ' ' && !(e.target instanceof HTMLButtonElement))) { e.preventDefault(); forward(); }
      else if (e.key === 'ArrowLeft') back();
      else if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [back, forward, onClose]);
  const tone: Tone = hidden ? 'black' : step.tone;
  const colors = SHAPE_COLORS[tone];
  return <div className={`rewind-stage rewind-${tone}`}>
    <RewindShapes key={`shapes-${index}-${hidden}`} kind={REWIND_SHAPES[index % REWIND_SHAPES.length]} edge={TONE_BG[tone]} colors={colors} />
    <div className="rewind-top">
      <ol className="rewind-progress" aria-hidden="true">{steps.map((s, i) => <li key={s.key} className={i < index || (i === index && !hidden) ? 'done' : ''} />)}</ol>
      <div className="rewind-controls">
        <span className="rewind-kicker">{step.kicker}</span>
        <button type="button" className="rewind-icon" aria-label="Закрыть объявление" onClick={onClose}><Icon name="close" /></button>
      </div>
    </div>
    <section key={`${step.key}-${hidden}`} className={`rewind-slide${hidden ? ' awards-show-teaser' : ' awards-show-reveal'}`} aria-roledescription="карточка" aria-label={`${index + 1} из ${steps.length}`} aria-live="polite" tabIndex={0}
      onPointerDown={e => { press.current = { at: e.timeStamp, x: e.clientX }; }}
      onPointerCancel={() => { press.current = null; }}
      onPointerUp={e => {
        const start = press.current;
        press.current = null;
        if (!start || e.timeStamp - start.at > HOLD_MS) return;
        const box = e.currentTarget.getBoundingClientRect();
        if (start.x - box.left < box.width / 3) back(); else forward();
      }}>
      <div className={`rewind-body from-${index % 2 ? 'right' : 'left'}`}>
        {hidden ? <>
          {step.art && <RewindPlayer pose={step.art} colors={colors} className="rewind-art" />}
          <p className="rewind-big awards-show-mark" aria-hidden="true">?</p>
          <h2 className="rewind-title rewind-title-big">{step.teaser!.title}</h2>
          <p className="rewind-line">{step.teaser!.line}</p>
        </> : <>
          {step.art && !step.teaser && <RewindPlayer pose={step.art} colors={colors} className="rewind-art" />}
          {step.body}
        </>}
      </div>
    </section>
    <div className="rewind-nav">
      {index === last
        ? <div className="rewind-actions">
            <button type="button" className="btn primary" onClick={onClose}>Готово</button>
            <button type="button" className="btn" onClick={() => { setIndex(0); setOpened(0); }}>Объявить заново</button>
          </div>
        : <>
            <button type="button" className="rewind-icon" aria-label="Назад" disabled={index === 0} onClick={back}><Icon name="back" /></button>
            {hidden
              ? <button type="button" className="btn primary awards-show-open" onClick={forward}>Открыть</button>
              : <span className="rewind-count">{index + 1} из {steps.length}</span>}
            <button type="button" className="rewind-icon" aria-label={hidden ? 'Открыть' : 'Дальше'} onClick={forward}><Icon name="back" className="chevron-right" /></button>
          </>}
    </div>
  </div>;
}
