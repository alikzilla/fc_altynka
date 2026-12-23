import {
  CITIES, formatDateRu, isCity, PLAYING_POSITIONS, playingPositionLabel, plural, WANTED_TEXT_MAX,
  type City, type LeagueDto, type OpenGameDto, type OpenGamesDto, type PlayingPosition, type WantedAdDto, type WantedAdsDto, type WantedKind,
} from '@altynka/core';
import { useId, useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { ActionSheet } from '../components/ActionSheet';
import { Avatar, Icon } from '../components/Icon';
import { PlayersSkeleton } from '../components/skeletons';
import { EmptyState, ErrorNote, Screen, useReveal, useToast } from '../components/ui';
import { useResource } from '../hooks/useResource';
import { api, ApiError } from '../lib/api';
import { ago } from '../lib/feedPosts';
import { timeRange } from '../lib/labels';
import { haptic } from '../lib/tg';
import { useMe, useReloadMe } from '../state/me';
import { PlayerProfileSheet } from './PlayerProfile';

type Tab = 'games' | 'ads' | 'teams';
const TABS: [Tab, string][] = [['games', 'Матчи'], ['ads', 'Объявления'], ['teams', 'Команды']];
type KindFilter = 'all' | WantedKind;
const KINDS: [KindFilter, string][] = [['all', 'Все'], ['team', 'Ищут игрока'], ['player', 'Ищут команду']];

/** Город поиска: из адреса, иначе мой; `all` — все города. */
function CityPicker({ value, onChange }: { value: City | 'all'; onChange: (city: City | 'all') => void }) {
  const id = useId();
  return <label className="find-city" htmlFor={id}>
    <Icon name="pin" />
    <span className="sr-only">Город</span>
    <select id={id} value={value} onChange={e => onChange(e.target.value === 'all' ? 'all' : e.target.value as City)}>
      <option value="all">Все города</option>
      {CITIES.map(c => <option key={c} value={c}>{c}</option>)}
    </select>
  </label>;
}

function GameCard({ game, onChange }: { game: OpenGameDto; onChange: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  async function act(method: 'POST' | 'DELETE') {
    setBusy(true);
    try {
      await api.send('POST' === method ? 'POST' : 'DELETE', `/api/find/games/${game.eventId}/request`);
      haptic(method === 'POST' ? 'success' : 'light');
      if (method === 'POST') toast('Заявка отправлена. Бот напишет, когда организатор решит.');
      setConfirm(false);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      toast(code === 'too_many' ? 'На сегодня заявок достаточно: попробуй завтра.' : code === 'full' || code === 'not_found' ? 'Места уже заняли.' : 'Не получилось. Попробуй ещё раз.', { tone: 'error' });
    } finally { setBusy(false); onChange(); }
  }
  const when = `${formatDateRu(game.date)}${game.startTime ? `, ${game.durationHours ? timeRange(game.startTime, game.durationHours) : game.startTime}` : ''}`;
  let action: React.ReactNode;
  if (game.member) action = <Link className="btn" href={`/event/${game.eventId}`}>Твоя группа</Link>;
  else if (game.myRequest === 'approved') action = <Link className="btn primary" href={`/event/${game.eventId}`}>Ты в составе</Link>;
  else if (game.myRequest === 'pending') action = <button type="button" className="btn" disabled={busy} onClick={() => void act('DELETE')}>Отменить заявку</button>;
  else if (game.myRequest === 'declined') action = <small className="muted">Заявку не приняли</small>;
  else action = <button type="button" className="btn primary" disabled={busy} onClick={() => setConfirm(true)}>Хочу сыграть</button>;
  return <li className="card material-graphite find-game">
    <div className="find-game-head">
      <Link className="find-game-team" href={`/team/${game.community.id}`}><span className="discover-team-mark" aria-hidden="true"><Icon name="shield" /></span><b>{game.community.title}</b></Link>
      {game.community.city && <small className="muted">{game.community.city}</small>}
    </div>
    <p className="find-game-when"><Icon name="calendar" /><span>{when}</span></p>
    {game.place && <p className="find-game-when"><Icon name="pin" /><span>{game.place}</span></p>}
    <div className="find-game-foot">
      <span className="find-game-spots"><b>{game.spots}</b> {plural(game.spots, 'место', 'места', 'мест')}<small className="muted"> · в составе {game.signedUp} из {game.limit}</small></span>
      {game.myRequest === 'pending' && <small className="find-game-pending">Заявка отправлена</small>}
      {action}
    </div>
    {confirm && <ActionSheet title="Попроситься на матч" description={`Организатор ${game.community.title} увидит твой профиль: имя, фото, позицию и рейтинг. Если примет, ты станешь гостем матча, как по приглашению.`} onClose={() => setConfirm(false)} busy={busy}
      footer={<button type="button" className="btn primary wide" disabled={busy} onClick={() => void act('POST')}>Отправить заявку</button>}>
      <p className="find-confirm-when">{when}{game.place ? ` · ${game.place}` : ''}</p>
    </ActionSheet>}
  </li>;
}

function Games({ city }: { city: City | 'all' }) {
  const { data, error, loading, reload } = useResource<OpenGamesDto>(`/api/find/games?city=${encodeURIComponent(city)}`, { alwaysRefresh: true });
  const reveal = useReveal(loading && !data);
  if (loading && !data) return <PlayersSkeleton />;
  if (error) return <ErrorNote text="Не получилось загрузить матчи" retry={reload} />;
  if (!data?.games.length) return <EmptyState className={reveal} icon="ball" title="Свободных мест пока нет" text={city === 'all' ? 'Когда организаторы откроют набор, матчи появятся здесь.' : `В городе ${city} сейчас никто не ищет игроков. Загляни в «Объявления» или выбери все города.`} />;
  return <ul className={`find-list ${reveal}`}>{data.games.map(g => <GameCard key={g.eventId} game={g} onChange={reload} />)}</ul>;
}

function AdCard({ ad, onChange, onOpen }: { ad: WantedAdDto; onChange: () => void; onOpen: (userId: number) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const now = Date.now();
  async function respond() {
    setBusy(true);
    try {
      await api.send('POST', `/api/find/ads/${ad.id}/respond`);
      haptic('success');
      toast('Отклик отправлен. Автор напишет тебе в Telegram.');
      setConfirm(false);
    } catch { toast('Не получилось откликнуться. Попробуй ещё раз.', { tone: 'error' }); } finally { setBusy(false); onChange(); }
  }
  async function close() {
    setBusy(true);
    try { await api.send('DELETE', `/api/find/ads/${ad.id}`); toast('Объявление снято'); } catch { toast('Не получилось снять объявление.', { tone: 'error' }); } finally { setBusy(false); onChange(); }
  }
  const who = ad.team ? ad.team.title : ad.author?.name ?? 'Игрок';
  return <li className="card material-graphite find-ad">
    <div className="find-ad-head">
      {ad.team
        ? <Link className="find-game-team" href={`/team/${ad.team.id}`}><span className="discover-team-mark" aria-hidden="true"><Icon name="shield" /></span><b>{who}</b></Link>
        : <button type="button" className="btn-plain find-game-team" onClick={() => ad.author && onOpen(ad.author.userId)}><Avatar name={who} photoUrl={ad.author?.photoUrl} /><b>{who}</b></button>}
      <small className="muted">{ad.city} · {ago(ad.createdAt, now)}</small>
    </div>
    <p className="find-ad-kind">{ad.kind === 'team' ? 'Ищем игрока' : 'Ищу команду'}{ad.position ? ` · ${playingPositionLabel[ad.position]}` : ''}</p>
    <p className="find-ad-text">{ad.text}</p>
    <div className="find-game-foot">
      {ad.mine
        ? <><small className="muted">{ad.responses ? `${ad.responses} ${plural(ad.responses, 'отклик', 'отклика', 'откликов')}: смотри «Активность»` : 'Откликов пока нет'}</small>
          <button type="button" className="btn" disabled={busy} onClick={() => void close()}>Снять</button></>
        : ad.responded ? <small className="find-game-pending">Ты откликнулся(-ась)</small>
        : <button type="button" className="btn primary" disabled={busy} onClick={() => setConfirm(true)}>Откликнуться</button>}
    </div>
    {confirm && <ActionSheet title="Откликнуться" description={`${who} получит сообщение от бота с твоим именем, ссылкой на профиль и твоим @username в Telegram, чтобы написать тебе. Профиль станет виден автору, даже если он закрыт.`} onClose={() => setConfirm(false)} busy={busy}
      footer={<button type="button" className="btn primary wide" disabled={busy} onClick={() => void respond()}>Отправить отклик</button>}>
      <p className="find-ad-text">{ad.text}</p>
    </ActionSheet>}
  </li>;
}

const AD_ERRORS: Record<string, string> = {
  too_many: 'У тебя уже три объявления: сними одно из старых.',
  forbidden: 'От имени команды пишут организаторы.',
  invalid: 'Напиши, кого ищешь.',
};

function NewAdSheet({ city, onClose, onPosted }: { city: City | null; onClose: () => void; onPosted: () => void }) {
  const me = useMe();
  const toast = useToast();
  const teams = me.find?.teams ?? [];
  const [kind, setKind] = useState<WantedKind>(teams.length ? 'team' : 'player');
  const [team, setTeam] = useState<number | null>(teams[0]?.id ?? null);
  const [where, setWhere] = useState<City>(city ?? me.find?.city ?? teams[0]?.city ?? 'Алматы');
  const [position, setPosition] = useState<PlayingPosition | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textId = useId(), cityId = useId(), positionId = useId(), teamId = useId();
  const length = [...text].length;
  async function submit() {
    setBusy(true); setError(null);
    try {
      await api.send('POST', '/api/find/ads', { kind, city: where, position, text: text.trim(), ...(kind === 'team' && team ? { communityId: team } : {}) });
      haptic('success');
      toast('Объявление опубликовано на 14 дней');
      onPosted(); onClose();
    } catch (e) {
      setError(AD_ERRORS[e instanceof ApiError ? e.code : ''] ?? 'Не получилось опубликовать. Попробуй ещё раз.');
    } finally { setBusy(false); }
  }
  return <ActionSheet title="Новое объявление" onClose={onClose} busy={busy}
    footer={<button type="button" className="btn primary wide" disabled={busy || !text.trim() || length > WANTED_TEXT_MAX || kind === 'team' && !team} onClick={() => void submit()}>Опубликовать</button>}>
    <div className="form find-ad-form">
      {teams.length > 0 && <div className="tabs" role="group" aria-label="Кого ищешь">
        <button type="button" aria-pressed={kind === 'team'} className={kind === 'team' ? 'on' : ''} onClick={() => setKind('team')}>Игрока в команду</button>
        <button type="button" aria-pressed={kind === 'player'} className={kind === 'player' ? 'on' : ''} onClick={() => setKind('player')}>Команду себе</button>
      </div>}
      {kind === 'team' && teams.length > 1 && <label htmlFor={teamId}>Команда
        <select id={teamId} value={team ?? ''} onChange={e => setTeam(Number(e.target.value))}>{teams.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select>
      </label>}
      <label htmlFor={cityId}>Город
        <select id={cityId} value={where} onChange={e => isCity(e.target.value) && setWhere(e.target.value)}>{CITIES.map(c => <option key={c} value={c}>{c}</option>)}</select>
      </label>
      <label htmlFor={positionId}>Позиция
        <select id={positionId} value={position ?? ''} onChange={e => setPosition(e.target.value ? e.target.value as PlayingPosition : null)}>
          <option value="">Любая</option>
          {PLAYING_POSITIONS.map(p => <option key={p} value={p}>{playingPositionLabel[p]}</option>)}
        </select>
      </label>
      <label htmlFor={textId}>Текст
        <textarea id={textId} rows={4} maxLength={WANTED_TEXT_MAX * 2} value={text} onChange={e => setText(e.target.value)}
          placeholder={kind === 'team' ? 'Например: играем по субботам в 20:00 на Тимирязева, нужен вратарь' : 'Например: защитник, могу по будням вечером'} />
      </label>
      <small className={length > WANTED_TEXT_MAX ? 'danger-text' : 'muted'}>{length} из {WANTED_TEXT_MAX}. Объявление провисит 14 дней, снять можно раньше.</small>
      {error && <p className="danger-text" role="alert">{error}</p>}
    </div>
  </ActionSheet>;
}

function Ads({ city, kind, setKind }: { city: City | 'all'; kind: KindFilter; setKind: (k: KindFilter) => void }) {
  const { data, error, loading, reload } = useResource<WantedAdsDto>(`/api/find/ads?city=${encodeURIComponent(city)}${kind === 'all' ? '' : `&kind=${kind}`}`, { alwaysRefresh: true });
  const reveal = useReveal(loading && !data);
  const [composing, setComposing] = useState(false);
  const [profileId, setProfileId] = useState<number | null>(null);
  return <>
    <div className="find-ads-top">
      <div className="tabs discover-filters" role="group" aria-label="Какие объявления">
        {KINDS.map(([value, label]) => <button key={value} type="button" aria-pressed={kind === value} className={kind === value ? 'on' : ''} onClick={() => setKind(value)}>{label}</button>)}
      </div>
      <button type="button" className="btn primary wide" onClick={() => setComposing(true)}><Icon name="plus" />Разместить объявление</button>
    </div>
    {loading && !data ? <PlayersSkeleton /> : error ? <ErrorNote text="Не получилось загрузить объявления" retry={reload} />
      : !data?.ads.length ? <EmptyState className={reveal} icon="people" title="Объявлений пока нет" text="Разместись первым: напиши, кого ищешь, и тебе ответят." />
      : <ul className={`find-list ${reveal}`}>{data.ads.map(ad => <AdCard key={ad.id} ad={ad} onChange={reload} onOpen={setProfileId} />)}</ul>}
    {composing && <NewAdSheet city={city === 'all' ? null : city} onClose={() => setComposing(false)} onPosted={reload} />}
    {profileId !== null && <PlayerProfileSheet key={profileId} userId={profileId} onClose={() => setProfileId(null)} />}
  </>;
}

function Teams({ city }: { city: City | 'all' }) {
  const me = useMe();
  const { data, error, loading, reload } = useResource<LeagueDto>(city === 'all' ? null : `/api/league?city=${encodeURIComponent(city)}`, { alwaysRefresh: true });
  const reveal = useReveal(loading && !data);
  if (city === 'all') return <EmptyState icon="shield" title="Выбери город" text="Таблицу команд показываем по городам. Найти команду по названию можно в поиске." action={<Link className="btn" href="/discover?show=teams">Поиск по названию</Link>} />;
  if (loading && !data) return <PlayersSkeleton />;
  if (error) return <ErrorNote text="Не получилось загрузить команды" retry={reload} />;
  if (!data?.rows.length) return <EmptyState className={reveal} icon="shield" title="Открытых команд пока нет" text={`В городе ${city} никто ещё не открыл свою команду. Организатор может указать город и открыть команду в профиле, раздел «Соцсеть».`} />;
  const organizer = (me.find?.teams.length ?? 0) > 0;
  return <div className={`league ${reveal}`}>
    <p className="muted find-hint">Рейтинг по матчам команд: вызови соперника на его странице, результат подтверждают обе стороны.{organizer ? '' : ' Вызывают организаторы.'}</p>
    <table className="card league-table">
      <caption className="sr-only">Таблица команд, {city}</caption>
      <thead><tr><th scope="col">#</th><th scope="col">Команда</th><th scope="col"><abbr title="Игры">И</abbr></th><th scope="col"><abbr title="Победы, ничьи, поражения">В-Н-П</abbr></th><th scope="col">Рейтинг</th></tr></thead>
      <tbody>{data.rows.map(r => <tr key={r.team.id}>
        <td>{r.played ? r.place : '–'}</td>
        <th scope="row"><Link href={`/team/${r.team.id}`}>{r.team.title}</Link><small className="muted">{r.team.players} {plural(r.team.players, 'игрок', 'игрока', 'игроков')}</small></th>
        <td>{r.played}</td>
        <td>{r.played ? `${r.won}-${r.drawn}-${r.lost}` : '–'}</td>
        <td><b>{r.rating}</b></td>
      </tr>)}</tbody>
    </table>
    {organizer && <Link className="btn wide" href="/team-matches"><Icon name="shield" />Мои матчи команд</Link>}
  </div>;
}

/**
 * «Найти игру»: открытые матчи, где не хватает людей, объявления «ищу игрока / ищу команду» и открытые команды города.
 * Вкладка, город и фильтр живут в адресе: «Назад» со страницы команды возвращает туда же.
 */
export function Find() {
  const me = useMe();
  const reloadMe = useReloadMe();
  const [, navigate] = useLocation();
  const params = new URLSearchParams(useSearch());
  const tab = (TABS.find(([t]) => t === params.get('tab'))?.[0] ?? 'games') as Tab;
  const kind = (KINDS.find(([k]) => k === params.get('kind'))?.[0] ?? 'all') as KindFilter;
  const fromUrl = params.get('city');
  const mine = me.find?.city ?? null;
  const city: City | 'all' = fromUrl === 'all' ? 'all' : isCity(fromUrl) ? fromUrl : mine ?? 'all';

  const go = (next: { tab?: Tab; city?: City | 'all'; kind?: KindFilter }) => {
    const search = new URLSearchParams();
    const t = next.tab ?? tab, c = next.city ?? city, k = next.kind ?? kind;
    if (t !== 'games') search.set('tab', t);
    if (c !== (mine ?? 'all')) search.set('city', c);
    if (t === 'ads' && k !== 'all') search.set('kind', k);
    navigate(`/find${search.size ? `?${search}` : ''}`, { replace: true });
  };
  async function pickCity(next: City | 'all') {
    go({ city: next });
    // Первый выбранный город становится «моим»: дальше поиск открывается сразу с ним.
    if (!mine && next !== 'all') { try { await api.send('PUT', '/api/find/city', { city: next }, { refresh: false }); reloadMe(); } catch { /* останется в адресе */ } }
  }

  return <Screen title="Найти игру" back="/" className="find-screen">
    <div className="find-top">
      <CityPicker value={city} onChange={c => void pickCity(c)} />
      <Link className="btn find-search-link" href="/discover"><Icon name="search" />Поиск</Link>
    </div>
    {!mine && <p className="muted find-hint">Выбери свой город: покажем матчи и команды рядом.</p>}
    <div className="tabs" role="tablist" aria-label="Что ищем">
      {TABS.map(([value, label]) => <button key={value} id={`find-tab-${value}`} role="tab" aria-selected={tab === value} aria-controls={tab === value ? 'find-panel' : undefined} tabIndex={tab === value ? 0 : -1} className={tab === value ? 'on' : ''} onClick={() => go({ tab: value })}>{label}</button>)}
    </div>
    <div id="find-panel" role="tabpanel" aria-labelledby={`find-tab-${tab}`} className="find-panel">
      {tab === 'games' && <Games key={city} city={city} />}
      {tab === 'ads' && <Ads key={`${city}-${kind}`} city={city} kind={kind} setKind={k => go({ kind: k })} />}
      {tab === 'teams' && <Teams key={city} city={city} />}
    </div>
  </Screen>;
}
