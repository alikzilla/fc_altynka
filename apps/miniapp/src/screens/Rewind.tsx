import { ACHIEVEMENT_TIER_LABEL, AWARD_SHORT_LABEL, formatDateRu, plural, REWIND_ARCHETYPE, REWIND_MONTHS, REWIND_WEEKDAYS_ON, type AwardKey, type RewindDto } from '@altynka/core';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useLocation, useSearch } from 'wouter';
import { Avatar, Icon } from '../components/Icon';
import { MonthWheel, NumberStripes, RewindPlayer } from '../components/RewindArt';
import type { RewindPose } from '../components/rewindPoses';
import { REWIND_SOUNDTRACK, songEmbedUrl, songThumbUrl, type RewindSong } from '../components/rewindSoundtrack';
import { REWIND_SHAPES, RewindShapes } from '../components/RewindShapes';
import { ErrorNote } from '../components/ui';
import { useResource } from '../hooks/useResource';
import { appLink } from '../lib/bot';
import { duckRewindMusic, pauseRewindMusicWhileHidden, rewindMusicPlaying, rewindMusicScene, rewindSoundOff, setRewindScene, setRewindSoundOff, startRewindMusic, stopRewindMusic, subscribeRewindMusic, type RewindScene } from '../lib/rewindMusic';
import { haptic, shareLink, useBackButton } from '../lib/tg';
import { useMe } from '../state/me';

/** Сколько длится карточка без касаний, как у сторис. */
export const REWIND_SLIDE_MS = 6500;
/** Дольше — это удержание (пауза), а не касание. */
const HOLD_MS = 280;

type Tone = 'lime' | 'pink' | 'blue' | 'orange' | 'violet' | 'mint' | 'cream' | 'black';
/** Переливы форм фона: по очереди от карточки к карточке. */
const SHAPE_COLORS: readonly (readonly string[])[] = [
  ['#ff2d87', '#ff6a3d', '#ffd23f'], ['#3d5afe', '#22d3ee', '#c6f432'], ['#6c2bd9', '#ff4fa3', '#ffc2e0'],
  ['#c6f432', '#2de2a6', '#3d5afe'], ['#ff3b30', '#ff7a1a', '#ffd23f'],
];
const TONE_BG: Record<Tone, string> = { lime: '#c6f432', pink: '#ff4fa3', blue: '#3d5afe', orange: '#ff7a1a', violet: '#6c2bd9', mint: '#2de2a6', cream: '#fff1d6', black: '#0b0b0f' };
/** Картинка карточки: силуэт футболиста или значок в той же графике; null — графика внутри самой карточки. */
type Visual = RewindPose | null;
/** stripes — вместо форм фона число полосами во весь экран, текст карточки внизу. */
interface Slide { key: string; tone: Tone; kicker: string; art: Visual; colors: readonly string[]; scene?: 'stripes'; body: ReactNode }
type SlideInput = Omit<Slide, 'colors'>;

const NBSP = '\u00a0';
const n = (value: number, one: string, few: string, many: string) => `${value}${NBSP}${plural(value, one, few, many)}`;
const score = (value: number) => value.toFixed(1).replace('.', ',');
/** Длина числа в плитке: по ней CSS уменьшает шрифт, чтобы число влезло целиком. */
const fit = (value: string | number) => ({ ['--len' as string]: String(value).length });
const dayMonth = (date: string) => formatDateRu(date).split(', ')[1] ?? date;

/** Карточки года: пустые пропускаются, поэтому у новичка история короче, но не пустая. */
export function rewindSlides(r: RewindDto, name: string): Slide[] {
  const slides: Slide[] = [];
  // Перелив карточки зависит от её места в истории: соседние карточки всегда разного цвета.
  const paint = (tone: Tone) => {
    const stops = SHAPE_COLORS[(slides.length + (tone === 'black' ? 0 : 2)) % SHAPE_COLORS.length];
    return tone === 'black' ? stops : stops.filter(c => c !== TONE_BG[tone]);
  };
  const add = (s: SlideInput | ((colors: readonly string[]) => SlideInput), tone?: Tone) => {
    const colors = paint(typeof s === 'function' ? tone ?? 'black' : s.tone);
    slides.push({ ...(typeof s === 'function' ? s(colors) : s), colors });
  };
  add({ key: 'intro', tone: 'black', kicker: 'ФК Алтынка', art: 'bicycle', body: <>
    <p className="rewind-year">{r.year}</p>
    <h2 className="rewind-title">{name}, это твой футбольный год</h2>
    <p className="rewind-line">Матчи, голы, партнёры и награды. Касайся экрана, чтобы листать.</p>
  </> });
  if (!r.meetings) {
    add({ key: 'empty', tone: 'black', kicker: 'Пока пусто', art: 'boot', body: <>
      <h2 className="rewind-title">В {r.year} году нет ни одной встречи с записанными играми</h2>
      <p className="rewind-line">Итоги собираются из протоколов: когда организатор начинает встречу в мини-аппе и записывает игры.</p>
    </> });
  } else {
    add({ key: 'meetings', tone: 'black', kicker: 'На поле', art: 'run', body: <>
      <p className="rewind-big"><CountUp value={r.meetings} /></p>
      <h2 className="rewind-title">{plural(r.meetings, 'встреча', 'встречи', 'встреч')} за год</h2>
      <p className="rewind-line">А в них {n(r.games, 'короткая игра', 'короткие игры', 'коротких игр')}.</p>
      {r.aheadOfPercent !== null && <p className="rewind-pill">Больше, чем у {r.aheadOfPercent}% игроков твоих групп</p>}
    </> });
    const busiest = r.busiestMonth;
    if (busiest !== null) add(colors => ({ key: 'calendar', tone: 'lime', kicker: 'Календарь', art: null, body: <>
      <MonthWheel months={r.months} busiest={busiest} colors={colors} />
      <h2 className="rewind-title">Самый футбольный месяц — {REWIND_MONTHS[busiest]}</h2>
      <p className="rewind-line">{[r.favoriteWeekday !== null && `Чаще всего — ${REWIND_WEEKDAYS_ON[r.favoriteWeekday]}`,
        r.favoriteVenue && `любимое поле — ${r.favoriteVenue.name}`].filter(Boolean).join(', ')}{r.favoriteWeekday !== null || r.favoriteVenue ? '.' : ''}</p>
    </> }), 'lime');
    add({ key: 'goals', tone: 'black', kicker: 'Голы', art: null, scene: 'stripes', body: <>
      <h2 className="rewind-title rewind-title-big">{n(r.goals, 'гол', 'гола', 'голов')}{r.assistsTracked ? ` и ${n(r.assists, 'голевой пас', 'голевых паса', 'голевых пасов')}` : ''}</h2>
      {r.goalsPlace !== null && r.peers > 1 && <p className="rewind-pill">{r.goalsPlace}-е место по голам среди {r.peers} игроков</p>}
      {r.hatTricks > 0 && <p className="rewind-line">{n(r.hatTricks, 'встреча', 'встречи', 'встреч')} с хет-триком.</p>}
    </> });
    if (r.bestMeeting && r.bestMeeting.goals + r.bestMeeting.assists > 0) {
      const b = r.bestMeeting;
      add({ key: 'best', tone: 'black', kicker: 'Лучший вечер', art: 'juggle', body: <>
        <h2 className="rewind-title">{formatDateRu(b.date)}</h2>
        {b.place && <p className="rewind-line"><Icon name="pin" /> {b.place}</p>}
        <div className="rewind-stats">
          <span><b style={fit(b.goals)}>{b.goals}</b>{plural(b.goals, 'гол', 'гола', 'голов')}</span>
          {r.assistsTracked && <span><b style={fit(b.assists)}>{b.assists}</b>{plural(b.assists, 'пас', 'паса', 'пасов')}</span>}
          <span><b style={fit(`${b.wins}/${b.games}`)}>{b.wins}/{b.games}</b>побед</span>
        </div>
      </> });
    }
    const record = Math.max(r.wins, r.draws, r.losses);
    add({ key: 'wins', tone: 'blue', kicker: 'Результаты', art: 'trophy', body: <>
      <div className="rewind-record" aria-label={`${n(r.wins, 'победа', 'победы', 'побед')}, ${n(r.draws, 'ничья', 'ничьи', 'ничьих')}, ${n(r.losses, 'поражение', 'поражения', 'поражений')}`}>
        <span><b style={fit(record)}><CountUp value={r.wins} /></b>В</span><span><b style={fit(record)}><CountUp value={r.draws} /></b>Н</span><span><b style={fit(record)}><CountUp value={r.losses} /></b>П</span>
      </div>
      {r.winPercentage !== null && <h2 className="rewind-title">{r.winPercentage}% коротких игр — победы</h2>}
      {r.unbeatenRun > 1 && <p className="rewind-pill">Лучшая серия без поражений — {n(r.unbeatenRun, 'игра', 'игры', 'игр')} подряд</p>}
    </> });
    if (r.teammates.length) add({ key: 'teammates', tone: 'black', kicker: 'Твои люди', art: 'together', body: <>
      <h2 className="rewind-title">Чаще всего в одной команде</h2>
      <ol className="rewind-people">{r.teammates.map((t, i) => <li key={t.person.userId}>
        <span className="rewind-place">{i + 1}</span><Avatar name={t.person.displayName} photoUrl={t.person.photoUrl} />
        <span className="rewind-person"><b>{t.person.displayName}</b><small>{n(t.games, 'игра', 'игры', 'игр')} вместе · {n(t.wins, 'победа', 'победы', 'побед')}</small></span>
      </li>)}</ol>
    </> });
    if (r.assistedBy || r.assistedTo) add({ key: 'passes', tone: 'pink', kicker: 'Связки', art: 'passes', body: <>
      <h2 className="rewind-title">Голы на двоих</h2>
      {r.assistedBy && <Duo label="Пасы тебе" name={r.assistedBy.person.displayName} photoUrl={r.assistedBy.person.photoUrl}
        text={n(r.assistedBy.goals, 'голевой пас', 'голевых паса', 'голевых пасов')} />}
      {r.assistedTo && <Duo label="Твои пасы" name={r.assistedTo.person.displayName} photoUrl={r.assistedTo.person.photoUrl}
        text={`${n(r.assistedTo.goals, 'гол', 'гола', 'голов')} с твоей передачи`} />}
    </> });
    if (r.rival) add({ key: 'rival', tone: 'black', kicker: 'Соперник года', art: 'duel', body: <>
      <Avatar name={r.rival.person.displayName} photoUrl={r.rival.person.photoUrl} large />
      <h2 className="rewind-title">{r.rival.person.displayName}</h2>
      <p className="rewind-line">{n(r.rival.games, 'очная игра', 'очные игры', 'очных игр')}: {n(r.rival.wins, 'победа', 'победы', 'побед')}, {n(r.rival.losses, 'поражение', 'поражения', 'поражений')}{r.rival.draws ? `, ${n(r.rival.draws, 'ничья', 'ничьи', 'ничьих')}` : ''}.</p>
      <p className="rewind-pill">В новом сезоне — реванш</p>
    </> });
    const awards = (Object.entries(r.awards) as [AwardKey, number][]).filter(([, count]) => count > 0);
    if (awards.length || r.bestScore) add({ key: 'awards', tone: 'black', kicker: 'Признание', art: 'medal', body: <>
      {awards.length > 0 && <><h2 className="rewind-title">{n(awards.reduce((s, [, c]) => s + c, 0), 'награда', 'награды', 'наград')} от партнёров</h2>
        <ul className="rewind-chips">{awards.map(([key, count]) => <li key={key}>{key === 'mvp' && <Icon name="crown" />}{AWARD_SHORT_LABEL[key]}{count > 1 ? ` ×${count}` : ''}</li>)}</ul></>}
      {r.bestScore && <p className="rewind-line">Лучшая оценка за матч — <b>{score(r.bestScore.score)}</b> ({dayMonth(r.bestScore.date)}){r.averageScore !== null ? `, в среднем ${score(r.averageScore)}` : ''}.</p>}
    </> });
    if (r.achievements.length) add({ key: 'achievements', tone: 'black', kicker: 'Достижения', art: 'gem', body: <>
      <h2 className="rewind-title">Открыто за год</h2>
      <ul className="rewind-achievements">{r.achievements.map(a => <li key={a.id} className={`tier-${a.tier}`}><b>{a.title}</b><span>{ACHIEVEMENT_TIER_LABEL[a.tier]}{a.levels > 1 ? ` · +${a.levels} ${plural(a.levels, 'уровень', 'уровня', 'уровней')}` : ''}</span></li>)}</ul>
    </> });
  }
  const groups = r.groups.filter(g => g.meetings > 0);
  if (groups.length) add({ key: 'groups', tone: 'lime', kicker: groups.length > 1 ? 'Твои группы' : 'Твоя группа', art: 'shield', body: <>
    <h2 className="rewind-title">Год вместе</h2>
    <ul className="rewind-groups">{groups.map(g => <li key={g.community.id}>
      <b>{g.community.title}</b>
      <span>{n(g.meetings, 'встреча', 'встречи', 'встреч')} · {n(g.goals, 'гол', 'гола', 'голов')}</span>
      {g.topScorer && <span>Лучший бомбардир — {g.topScorer.person.displayName} ({g.topScorer.goals})</span>}
    </li>)}</ul>
  </> });
  if (r.meetings) {
    const archetype = REWIND_ARCHETYPE[r.archetype];
    add(colors => ({ key: 'archetype', tone: 'black', kicker: 'Твой стиль', art: null, body: <>
      <div className="rewind-deck" style={{ ['--c1' as string]: colors[0], ['--c2' as string]: colors[1] ?? colors[0], ['--c3' as string]: colors[2] ?? colors[0] }}>
        <i /><i />
        <div className="rewind-deck-card">
          <RewindPlayer pose={ARCHETYPE_POSE[r.archetype]} colors={colors} />
          <p className="rewind-kicker-small">Твой тип игрока</p>
          <h2 className="rewind-archetype">{archetype.title}</h2>
          <p className="rewind-line">{archetype.text}</p>
        </div>
      </div>
    </> }));
  }
  if (r.meetings) add({ key: 'soundtrack', tone: 'black', kicker: 'Саундтрек года', art: null, body: <>
    <SongPlayer song={REWIND_SOUNDTRACK} />
    <h2 className="rewind-title">{REWIND_SOUNDTRACK.artist} — {REWIND_SOUNDTRACK.title}</h2>
    <p className="rewind-line">Из {REWIND_SOUNDTRACK.game}: та самая песня из меню. Клип начнётся сразу с припева.</p>
  </> });
  add({ key: 'summary', tone: 'black', kicker: `Итоги ${r.year}`, art: 'strike', body: <>
    <h2 className="rewind-title">{name}</h2>
    <div className="rewind-summary">
      <span><b style={fit(r.meetings)}>{r.meetings}</b>{plural(r.meetings, 'встреча', 'встречи', 'встреч')}</span>
      <span><b style={fit(r.goals)}>{r.goals}</b>{plural(r.goals, 'гол', 'гола', 'голов')}</span>
      <span><b>{r.assistsTracked ? r.assists : '—'}</b>{plural(r.assists, 'пас', 'паса', 'пасов')}</span>
      <span><b>{r.winPercentage === null ? '—' : `${r.winPercentage}%`}</b>побед</span>
    </div>
    {r.meetings > 0 && <p className="rewind-pill">{REWIND_ARCHETYPE[r.archetype].title}</p>}
    <p className="rewind-credit">Музыка: Kevin MacLeod «Movement Proposition» и «Cipher» (incompetech, CC&nbsp;BY&nbsp;4.0), Zutsuri «Altar» и fluffy «Again, Once Again» (ccMixter, CC&nbsp;BY&nbsp;3.0)</p>
  </> });
  return slides;
}

/** Поза футболиста для типа игрока. */
const ARCHETYPE_POSE: Record<RewindDto['archetype'], RewindPose> = { star: 'bicycle', sniper: 'strike', playmaker: 'dribble', winner: 'leap', ironman: 'run', wall: 'dive', heart: 'juggle' };

/** Настроение музыки по карточкам: открытие, сильная статистика, люди, финал. */
const SCENE: Record<string, RewindScene> = {
  intro: 'open', empty: 'open', meetings: 'hype', calendar: 'hype', goals: 'hype', best: 'hype', wins: 'hype',
  teammates: 'warm', passes: 'warm', rival: 'warm', awards: 'hype', achievements: 'hype', groups: 'warm',
  archetype: 'finale', soundtrack: 'finale', summary: 'finale',
};

/** Число «набегает» от нуля, как в Wrapped; без движения сразу итог. Читалке экрана — только итог. */
function CountUp({ value, ms = 900 }: { value: number; ms?: number }) {
  const [shown, setShown] = useState(() => reducedMotion() ? value : 0);
  useEffect(() => {
    if (reducedMotion() || value <= 0) { setShown(value); return; }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      setShown(Math.round(value * (1 - (1 - t) ** 3)));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, ms]);
  return <><span aria-hidden="true">{shown}</span><span className="sr-only">{value}</span></>;
}

/** Карточка «Саундтрек года» говорит историям, что клип играет: листать дальше само не надо. */
const RewindSongContext = createContext<() => void>(() => {});

/**
 * Клип YouTube с секунды припева. До нажатия — только обложка, без cookies и чужих скриптов; по нажатию на её месте
 * встаёт обычный плеер YouTube (не меньше 200×200, как требуют правила встраивания).
 */
function SongPlayer({ song }: { song: RewindSong }) {
  const [on, setOn] = useState(false);
  const onPlay = useContext(RewindSongContext);
  // Касание обложки не должно листать карточку.
  const stop = (e: { stopPropagation(): void }) => e.stopPropagation();
  return <div className="rewind-song" onPointerDown={stop} onPointerUp={stop}>
    {on
      ? <iframe src={songEmbedUrl(song)} title={`${song.artist} — ${song.title}, клип на YouTube`} allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
      : <button type="button" className="rewind-song-cover" aria-label={`Включить клип «${song.title}» с припева`}
          onClick={() => { haptic('light'); setOn(true); onPlay(); }}>
          <img src={songThumbUrl(song)} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
          <span className="rewind-song-play"><Icon name="play" /></span>
          <small>YouTube</small>
        </button>}
  </div>;
}

function Duo({ label, name, photoUrl, text }: { label: string; name: string; photoUrl: string | null; text: string }) {
  return <p className="rewind-duo"><Avatar name={name} photoUrl={photoUrl} /><span><small>{label}</small><b>{name}</b>{text}</span></p>;
}

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function Rewind({ year }: { year: number }) {
  const [, navigate] = useLocation();
  const from = new URLSearchParams(useSearch()).get('from');
  const { data, error, reload } = useResource<RewindDto>(`/api/rewind/${year}`);
  const close = useCallback(() => navigate(from === 'profile' ? '/profile' : '/'), [from, navigate]);
  useBackButton(close);
  const me = useMe();
  const name = me.telegram?.firstName || me.displayName;
  return <main className="rewind" aria-label={`Итоги ${year} года`}>
    {error ? <div className="rewind-state"><ErrorNote text="Не получилось собрать итоги года" retry={reload} /><button type="button" className="btn wide" onClick={close}>Закрыть</button></div>
      : !data ? <div className="rewind-state rewind-loading" role="status"><p className="rewind-year">{year}</p><p className="rewind-line">Собираем твой год…</p></div>
      : <RewindStories data={data} name={name} onClose={close} />}
  </main>;
}

export function RewindStories({ data, name: me, onClose }: { data: RewindDto; name: string; onClose: () => void }) {
  const slides = useMemo(() => rewindSlides(data, me), [data, me]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  const still = reducedMotion();
  const [songOn, setSongOn] = useState(false);
  const press = useRef<{ at: number; x: number } | null>(null);
  const last = slides.length - 1;
  const go = useCallback((step: number) => setIndex(i => Math.max(0, Math.min(last, i + step))), [last]);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'Escape') onClose();
      else if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); setPaused(p => !p); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, onClose]);
  const slide = slides[index];
  // Клип играет только на своей карточке: ушли с неё — плеер исчез, автолистание вернулось.
  useEffect(() => { if (slide.key !== 'soundtrack') setSongOn(false); }, [slide.key]);
  const onSongPlay = useCallback(() => setSongOn(true), []);
  const sound = useRewindSound();
  // Музыка: если итоги открыли кнопкой «Смотреть», она уже играет; иначе начнётся с первого касания итогов.
  useEffect(() => {
    startRewindMusic('open');
    const onVisibility = () => pauseRewindMusicWhileHidden(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => { document.removeEventListener('visibilitychange', onVisibility); stopRewindMusic(); };
  }, []);
  useEffect(() => { setRewindScene(SCENE[slide.key] ?? 'finale'); }, [slide.key]);
  useEffect(() => { duckRewindMusic(songOn); }, [songOn]);
  const running = !still && !paused && !held && !songOn && index < last;
  return <RewindSongContext.Provider value={onSongPlay}><div className={`rewind-stage rewind-${slide.tone}`}
    data-music={sound.playing ? sound.scene : 'off'} onPointerDownCapture={() => startRewindMusic(SCENE[slide.key])}>
    {slide.scene === 'stripes'
      ? <NumberStripes key={`stripes-${index}`} value={data.goals} colors={[...slide.colors, '#0b0b0f']} />
      : <RewindShapes key={`shapes-${index}`} kind={REWIND_SHAPES[index % REWIND_SHAPES.length]} edge={TONE_BG[slide.tone]} colors={slide.colors} />}
    <div className="rewind-top">
      <ol className="rewind-progress" aria-hidden="true">{slides.map((s, i) =>
        <li key={s.key} className={i < index ? 'done' : i === index ? 'on' : ''}>
          {i === index && <i key={index} style={{ animationDuration: `${REWIND_SLIDE_MS}ms`, animationPlayState: running ? 'running' : 'paused' }} onAnimationEnd={() => go(1)} />}
        </li>)}</ol>
      <div className="rewind-controls">
        <span className="rewind-kicker">{slide.kicker}</span>
        <button type="button" className="rewind-icon" aria-label={sound.off ? 'Включить музыку' : 'Выключить музыку'} aria-pressed={!sound.off}
          onClick={() => setRewindSoundOff(!sound.off)}><Icon name={sound.off ? 'soundOff' : 'sound'} /></button>
        {!still && index < last && <button type="button" className="rewind-icon" aria-label={paused ? 'Продолжить' : 'Пауза'} onClick={() => setPaused(p => !p)}><Icon name={paused ? 'play' : 'pause'} /></button>}
        <button type="button" className="rewind-icon" aria-label="Закрыть итоги" onClick={onClose}><Icon name="close" /></button>
      </div>
    </div>
    <section key={slide.key} className={`rewind-slide${slide.scene ? ` scene-${slide.scene}` : ''}`} aria-roledescription="карточка" aria-label={`${index + 1} из ${slides.length}`} aria-live="polite"
      // Длинная карточка прокручивается: с клавиатуры до неё тоже можно добраться.
      tabIndex={0}
      onPointerDown={e => { press.current = { at: e.timeStamp, x: e.clientX }; setHeld(true); }}
      onPointerCancel={() => { press.current = null; setHeld(false); }}
      onPointerUp={e => {
        const start = press.current;
        press.current = null;
        setHeld(false);
        if (!start || e.timeStamp - start.at > HOLD_MS) return;
        const box = e.currentTarget.getBoundingClientRect();
        go(start.x - box.left < box.width / 3 ? -1 : 1);
      }}>
      <div className={`rewind-body from-${index % 2 ? 'right' : 'left'}`}>
        {slide.art && <RewindPlayer pose={slide.art} colors={slide.colors} className="rewind-art" />}
        {slide.body}
      </div>
    </section>
    <div className="rewind-nav">
      {index < last && <button type="button" className="rewind-icon" aria-label="Предыдущая карточка" disabled={index === 0} onClick={() => go(-1)}><Icon name="back" /></button>}
      {index === last
        ? <div className="rewind-actions">
            <button type="button" className="btn primary" onClick={() => { haptic('light'); shareLink(appLink('rewind'), shareText(data, me)); }}><Icon name="share" />Поделиться</button>
            <button type="button" className="btn" onClick={() => setIndex(0)}>Смотреть заново</button>
          </div>
        : <span className="rewind-count">{index + 1} из {slides.length}</span>}
      {index < last && <button type="button" className="rewind-icon" aria-label="Следующая карточка" onClick={() => go(1)}><Icon name="back" className="chevron-right" /></button>}
    </div>
  </div></RewindSongContext.Provider>;
}

/** Играет ли музыка, какой трек и не выключил ли её игрок — для кнопки звука. */
function useRewindSound() {
  const playing = useSyncExternalStore(subscribeRewindMusic, rewindMusicPlaying, () => false);
  const scene = useSyncExternalStore(subscribeRewindMusic, rewindMusicScene, () => 'open' as RewindScene);
  const off = useSyncExternalStore(subscribeRewindMusic, rewindSoundOff, () => false);
  return { playing, scene, off };
}

/** Текст для пересылки: без чужих имён — только свои цифры. */
export function shareText(r: RewindDto, name: string): string {
  if (!r.meetings) return `Мой ${r.year} в ФК Алтынка. Посмотри свои итоги года:`;
  const parts = [n(r.meetings, 'встреча', 'встречи', 'встреч'), n(r.goals, 'гол', 'гола', 'голов')];
  if (r.assistsTracked) parts.push(n(r.assists, 'пас', 'паса', 'пасов'));
  if (r.winPercentage !== null) parts.push(`${r.winPercentage}% побед`);
  return `${name ? `${name}: ` : ''}мой ${r.year} в ФК Алтынка — ${parts.join(', ')}. Тип игрока: ${REWIND_ARCHETYPE[r.archetype].title}. Посмотри свои итоги года:`;
}
