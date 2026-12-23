import {
  addDays, CHALLENGE_MESSAGE_MAX, formatDateRu, plural, SCORE_MAX, todayAlmaty,
  type TeamLeagueDto, type TeamMatchDto,
} from '@altynka/core';
import { useId, useState } from 'react';
import { Link } from 'wouter';
import { useResource } from '../hooks/useResource';
import { api, ApiError } from '../lib/api';
import { haptic } from '../lib/tg';
import { useMe } from '../state/me';
import { ActionSheet } from './ActionSheet';
import { Icon } from './Icon';
import { TemporalInput } from './TemporalInput';
import { useToast } from './ui';

const CHALLENGE_ERRORS: Record<string, string> = {
  exists: 'Между вашими командами уже есть ждущий вызов.',
  too_many: 'У команды уже 5 ждущих вызовов: дождись ответов.',
  not_found: 'Команда закрыта: вызвать можно только открытую.',
  invalid: 'Проверь дату: от сегодня и не дальше чем через 60 дней.',
  forbidden: 'Вызывать могут организаторы и администраторы команды.',
};

/** «Вызвать на матч»: от какой своей команды, когда, где и пара слов сопернику. */
export function ChallengeSheet({ rival, onClose }: { rival: { id: number; title: string }; onClose: () => void }) {
  const me = useMe();
  const toast = useToast();
  const teams = (me.find?.teams ?? []).filter(t => t.id !== rival.id);
  const today = todayAlmaty(new Date());
  const [from, setFrom] = useState(teams[0]?.id ?? 0);
  const [date, setDate] = useState(addDays(today, 7));
  const [time, setTime] = useState('20:00');
  const [place, setPlace] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = { from: useId(), date: useId(), time: useId(), place: useId(), message: useId() };
  async function submit() {
    setBusy(true); setError(null);
    try {
      await api.send('POST', '/api/team-matches', { fromCommunityId: from, toCommunityId: rival.id, date, startTime: time || null, place: place.trim() || null, message: message.trim() });
      haptic('success');
      toast(`Вызов отправлен. «${rival.title}» ответят в приложении.`);
      onClose();
    } catch (e) { setError(CHALLENGE_ERRORS[e instanceof ApiError ? e.code : ''] ?? 'Не получилось отправить вызов. Попробуй ещё раз.'); }
    finally { setBusy(false); }
  }
  return <ActionSheet title="Вызвать на матч" description={`Организаторы «${rival.title}» получат вызов. Если примут, в обеих группах откроется запись на матч.`} onClose={onClose} busy={busy}
    footer={<button type="button" className="btn primary wide" disabled={busy || !from || !date || [...message].length > CHALLENGE_MESSAGE_MAX} onClick={() => void submit()}>Отправить вызов</button>}>
    <div className="form challenge-form">
      {teams.length > 1 && <label htmlFor={ids.from}>Моя команда
        <select id={ids.from} value={from} onChange={e => setFrom(Number(e.target.value))}>{teams.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select>
      </label>}
      <div className="challenge-when">
        <label htmlFor={ids.date}>День<TemporalInput id={ids.date} type="date" required min={today} max={addDays(today, 60)} value={date} onChange={e => setDate(e.target.value)} /></label>
        <label htmlFor={ids.time}>Начало<TemporalInput id={ids.time} type="time" value={time} onChange={e => setTime(e.target.value)} /></label>
      </div>
      <label htmlFor={ids.place}>Поле<input id={ids.place} type="text" maxLength={120} placeholder="Можно договориться позже" value={place} onChange={e => setPlace(e.target.value)} /></label>
      <label htmlFor={ids.message}>Сообщение<textarea id={ids.message} rows={3} maxLength={CHALLENGE_MESSAGE_MAX * 2} placeholder="Например: играем 8 на 8, поле пополам" value={message} onChange={e => setMessage(e.target.value)} /></label>
      {error && <p className="danger-text" role="alert">{error}</p>}
    </div>
  </ActionSheet>;
}

/** Блок «Рейтинг» на странице команды: рейтинг, место в городе и последние матчи команд. */
export function TeamLeagueCard({ id, canChallenge, title }: { id: number; canChallenge: boolean; title: string }) {
  const { data } = useResource<TeamLeagueDto>(`/api/teams/${id}/league`);
  const [challenging, setChallenging] = useState(false);
  if (!data) return null;
  const record = data.played ? `${data.won} ${plural(data.won, 'победа', 'победы', 'побед')} · ${data.drawn} ${plural(data.drawn, 'ничья', 'ничьи', 'ничьих')} · ${data.lost} ${plural(data.lost, 'поражение', 'поражения', 'поражений')}` : 'Матчей с другими командами пока не было';
  return <section className="card material-graphite team-league" aria-labelledby={`team-league-${id}`}>
    <div className="team-league-head">
      <span className="team-league-rating"><b>{data.rating}</b><small className="muted">рейтинг</small></span>
      <span className="team-league-copy">
        <h2 id={`team-league-${id}`}>{data.place && data.city ? `${data.place}-е место · ${data.city}` : 'Матчи команд'}</h2>
        <small className="muted">{record}</small>
      </span>
    </div>
    {data.recent.length > 0 && <ul className="team-league-recent">{data.recent.map(m => <li key={m.id}><MatchLine match={m} viewpoint={id} /></li>)}</ul>}
    {canChallenge && <button type="button" className="btn primary wide" onClick={() => setChallenging(true)}><Icon name="ball" />Вызвать на матч</button>}
    {challenging && <ChallengeSheet rival={{ id, title }} onClose={() => setChallenging(false)} />}
  </section>;
}

/** «Футбол 5:3 Жетысу» с результатом с точки зрения команды `viewpoint`. */
export function MatchLine({ match, viewpoint }: { match: TeamMatchDto; viewpoint?: number }) {
  const score = match.score;
  const mine = viewpoint === undefined ? null : viewpoint === match.home.id ? 0 : 1;
  const outcome = score && mine !== null ? (score[mine] > score[1 - mine] ? 'win' : score[mine] === score[1 - mine] ? 'draw' : 'loss') : null;
  return <span className={`team-match-line ${outcome ?? ''}`}>
    <small className="muted">{formatDateRu(match.date)}</small>
    <span><Link href={`/team/${match.home.id}`}>{match.home.title}</Link> <b>{score ? `${score[0]}:${score[1]}` : '–:–'}</b> <Link href={`/team/${match.away.id}`}>{match.away.title}</Link></span>
  </span>;
}

/** На странице матча группы: соперник и итог. */
export function RivalCard({ eventId, manage }: { eventId: number; manage: boolean }) {
  const { data } = useResource<{ rival: { teamMatchId: number; rival: { id: number; title: string }; score: [number, number] | null; side: 'home' | 'away' } | null }>(`/api/events/${eventId}/rival`);
  const r = data?.rival;
  if (!r) return null;
  const ours = r.score ? (r.side === 'home' ? r.score : [r.score[1], r.score[0]]) : null;
  return <section className="card material-blue rival-card" aria-label="Матч команд">
    <span className="discover-team-mark" aria-hidden="true"><Icon name="shield" /></span>
    <span className="rival-copy"><small>Матч против команды</small><Link href={`/team/${r.rival.id}`}><b>{r.rival.title}</b></Link></span>
    {ours ? <b className="rival-score">{ours[0]}:{ours[1]}</b> : manage && <Link className="btn" href="/team-matches">Счёт</Link>}
  </section>;
}

export function ScoreSheet({ match, onClose, onSaved }: { match: TeamMatchDto; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const initial = (match.side === 'home' ? match.awayReport : match.homeReport) ?? [0, 0];
  const [home, setHome] = useState(initial[0]);
  const [away, setAway] = useState(initial[1]);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { await api.send('POST', `/api/team-matches/${match.id}/score`, { home, away }); haptic('success'); onSaved(); onClose(); }
    catch { toast('Не получилось сохранить счёт. Попробуй ещё раз.', { tone: 'error' }); }
    finally { setBusy(false); }
  }
  const stepper = (label: string, value: number, set: (n: number) => void) => <div className="score-stepper" role="group" aria-label={label}>
    <span className="score-stepper-team">{label}</span>
    <span className="score-stepper-controls">
      <button type="button" className="btn" aria-label={`${label}: меньше`} disabled={value <= 0} onClick={() => set(value - 1)}>−</button>
      <output aria-live="polite">{value}</output>
      <button type="button" className="btn" aria-label={`${label}: больше`} disabled={value >= SCORE_MAX} onClick={() => set(value + 1)}>+</button>
    </span>
  </div>;
  const theirs = match.side === 'home' ? match.awayReport : match.homeReport;
  return <ActionSheet title="Счёт матча" description={theirs ? `Соперник ввёл ${theirs[0]}:${theirs[1]}. Совпадёт — результат подтвердится.` : 'Соперник подтвердит счёт или введёт свой. Без ответа через 72 часа он засчитается.'} onClose={onClose} busy={busy}
    footer={<button type="button" className="btn primary wide" disabled={busy} onClick={() => void save()}>{theirs && theirs[0] === home && theirs[1] === away ? 'Подтвердить' : 'Сохранить счёт'}</button>}>
    <div className="score-sheet">{stepper(match.home.title, home, setHome)}{stepper(match.away.title, away, setAway)}</div>
  </ActionSheet>;
}
