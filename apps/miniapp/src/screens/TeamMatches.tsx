import { formatDateRu, type TeamMatchDto, type TeamMatchesDto } from '@altynka/core';
import { useState } from 'react';
import { Link } from 'wouter';
import { MatchLine, ScoreSheet } from '../components/TeamMatches';
import { Icon } from '../components/Icon';
import { PlayersSkeleton } from '../components/skeletons';
import { EmptyState, ErrorNote, Screen, useReveal, useToast } from '../components/ui';
import { useResource } from '../hooks/useResource';
import { api } from '../lib/api';
import { haptic } from '../lib/tg';

const when = (m: TeamMatchDto) => `${formatDateRu(m.date)}${m.startTime ? `, ${m.startTime}` : ''}${m.place ? ` · ${m.place}` : ''}`;
const rivalOf = (m: TeamMatchDto) => m.side === 'home' ? m.away : m.home;
const mineOf = (m: TeamMatchDto) => m.side === 'home' ? m.home : m.away;

const STATUS_NOTE: Partial<Record<TeamMatchDto['status'], (m: TeamMatchDto) => string>> = {
  accepted: () => 'Счёт ещё не ввели',
  reported: m => {
    const mine = m.side === 'home' ? m.homeReport : m.awayReport;
    const r = mine ?? (m.side === 'home' ? m.awayReport : m.homeReport)!;
    return mine ? `Ты ввёл ${r[0]}:${r[1]}, ждём соперника` : `Соперник ввёл ${r[0]}:${r[1]}: подтверди или исправь`;
  },
  disputed: m => `Счёт не совпал: у вас ${(m.side === 'home' ? m.homeReport : m.awayReport)?.join(':') ?? '–'}, у соперника ${(m.side === 'home' ? m.awayReport : m.homeReport)?.join(':') ?? '–'}`,
  confirmed: () => 'Результат подтверждён',
};

/**
 * «Матчи команд» у организатора: вызовы вам и ваши, ближайшие матчи с другими командами и сыгранные со счётом.
 * Все действия здесь: принять, отклонить, отозвать, ввести или подтвердить счёт.
 */
export function TeamMatches() {
  const { data, error, loading, reload, replace } = useResource<TeamMatchesDto>('/api/team-matches', { alwaysRefresh: true });
  const reveal = useReveal(loading && !data);
  const toast = useToast();
  const [busy, setBusy] = useState<number | null>(null);
  const [scoring, setScoring] = useState<TeamMatchDto | null>(null);
  async function act(id: number, path: string, body?: unknown, done?: string) {
    setBusy(id);
    try { replace(await api.send<TeamMatchesDto>('POST', `/api/team-matches/${id}/${path}`, body)); haptic('success'); if (done) toast(done); }
    catch { toast('Не получилось. Попробуй ещё раз.', { tone: 'error' }); reload(); }
    finally { setBusy(null); }
  }
  const card = (m: TeamMatchDto, actions: React.ReactNode, note?: string) => <li key={m.id} className="card material-graphite team-match-card">
    <div className="team-match-head">
      <span className="discover-team-mark" aria-hidden="true"><Icon name="shield" /></span>
      <span className="team-match-copy"><small className="muted">{mineOf(m).title} против</small><Link href={`/team/${rivalOf(m).id}`}><b>{rivalOf(m).title}</b></Link></span>
    </div>
    <p className="find-game-when"><Icon name="calendar" /><span>{when(m)}</span></p>
    {m.message && <p className="team-match-message">«{m.message}»</p>}
    {note && <p className="team-match-note">{note}</p>}
    {actions && <div className="find-game-foot">{actions}</div>}
  </li>;
  const empty = data && !data.incoming.length && !data.outgoing.length && !data.upcoming.length && !data.played.length;
  return <Screen title="Матчи команд" back="/" className="team-matches-screen">
    {loading && !data && <PlayersSkeleton />}
    {error && <ErrorNote text="Не получилось загрузить матчи команд" retry={reload} />}
    {empty && <EmptyState className={reveal} icon="shield" title="Пока ни одного вызова" text="Найди соперника в таблице своего города и вызови его на матч: если примут, в обеих группах откроется запись."
      action={<Link className="btn primary" href="/find?tab=teams">Найти соперника</Link>} />}
    {data && <div className={`team-matches ${reveal}`}>
      {data.incoming.length > 0 && <section aria-labelledby="tm-in"><h2 className="section" id="tm-in">Вас вызывают</h2><ul className="find-list">{data.incoming.map(m => card(m, <>
        <button type="button" className="btn" disabled={busy !== null} onClick={() => void act(m.id, 'decision', { accept: false }, 'Вызов отклонён')}>Отклонить</button>
        <button type="button" className="btn primary" disabled={busy !== null} onClick={() => void act(m.id, 'decision', { accept: true }, 'Матч принят: в группе открыта запись')}>Принять</button>
      </>))}</ul></section>}
      {data.outgoing.length > 0 && <section aria-labelledby="tm-out"><h2 className="section" id="tm-out">Ваши вызовы</h2><ul className="find-list">{data.outgoing.map(m => card(m, <>
        <small className="muted">Ждём ответа</small>
        <button type="button" className="btn" disabled={busy !== null} onClick={() => void act(m.id, 'cancel', undefined, 'Вызов отозван')}>Отозвать</button>
      </>))}</ul></section>}
      {data.upcoming.length > 0 && <section aria-labelledby="tm-next"><h2 className="section" id="tm-next">Скоро</h2><ul className="find-list">{data.upcoming.map(m => card(m, <>
        {m.myEventId && <Link className="btn primary" href={`/event/${m.myEventId}`}>Запись на матч</Link>}
        <button type="button" className="btn" disabled={busy !== null} onClick={() => void act(m.id, 'cancel', undefined, 'Матч отменён. Матч в группе отмени на его странице.')}>Отменить</button>
      </>))}</ul></section>}
      {data.played.length > 0 && <section aria-labelledby="tm-played"><h2 className="section" id="tm-played">Сыграно</h2><ul className="find-list">{data.played.map(m => <li key={m.id} className="card material-graphite team-match-card">
        <MatchLine match={m} viewpoint={mineOf(m).id} />
        {STATUS_NOTE[m.status] && <p className={`team-match-note ${m.status}`}>{STATUS_NOTE[m.status]!(m)}</p>}
        {m.canReport && <div className="find-game-foot"><button type="button" className="btn primary" onClick={() => setScoring(m)}>{m.status === 'accepted' ? 'Ввести счёт' : 'Счёт'}</button></div>}
      </li>)}</ul></section>}
    </div>}
    {scoring && <ScoreSheet match={scoring} onClose={() => setScoring(null)} onSaved={reload} />}
  </Screen>;
}
