import {
  CITIES, isCity, type City, plural, REPORT_COMMENT_MAX, REPORT_REASONS, REPORT_REASON_LABEL, type BlocksDto, type MeDto, type PlayerSocialDto, type ProfileVisibility,
  type ReportReason, type ReportTarget,
} from '@altynka/core';
import { useId, useState } from 'react';
import { Link } from 'wouter';
import { api, ApiError } from '../lib/api';
import { haptic } from '../lib/tg';
import { useMe, useReloadMe, useUpdateMe } from '../state/me';
import { useResource } from '../hooks/useResource';
import { ActionSheet } from './ActionSheet';
import { Avatar, Icon } from './Icon';
import { ErrorNote, useToast } from './ui';

/** «48 подписчиков» с неразрывным пробелом. */
export function followersLabel(n: number): string {
  return `${n}\u00a0${plural(n, 'подписчик', 'подписчика', 'подписчиков')}`;
}

/** Подписаться или отписаться: кнопка меняется сразу, отказ сервера возвращает как было. */
export function FollowButton({ kind, id, following, onChange, className = 'btn primary' }: { kind: 'user' | 'community'; id: number; following: boolean; onChange?: (following: boolean) => void; className?: string }) {
  const [on, setOn] = useState(following);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  async function toggle() {
    if (busy) return;
    const next = !on;
    setOn(next); setBusy(true); haptic('light');
    try {
      await api.send(next ? 'PUT' : 'DELETE', `/api/follows/${kind}/${id}`);
      onChange?.(next);
    } catch {
      setOn(!next);
      toast('Не получилось. Попробуй ещё раз.', { tone: 'error' });
    } finally { setBusy(false); }
  }
  return <button type="button" className={on ? 'btn' : className} aria-pressed={on} disabled={busy} onClick={() => void toggle()}>{on ? 'Вы подписаны' : 'Подписаться'}</button>;
}

/** Строка подписки под карточкой игрока в листе «Профиль игрока». */
export function PlayerFollowRow({ userId, social, onChanged }: { userId: number; social: PlayerSocialDto; onChanged: () => void }) {
  const [followers, setFollowers] = useState(social.followers);
  const [following, setFollowing] = useState(social.following);
  return <div className="card material-graphite social-follow-row">
    <span className="social-follow-copy"><b>{followersLabel(followers)}</b>
      <small>{social.canFollow ? 'Профиль открыт для всех' : 'Профиль виден только группам'}</small></span>
    {(social.canFollow || following) && <FollowButton kind="user" id={userId} following={following}
      onChange={next => { setFollowing(next); setFollowers(n => Math.max(0, n + (next ? 1 : -1))); onChanged(); }} />}
  </div>;
}

/** Меню «⋯» чужого профиля, команды или поста: пожаловаться и (для игрока) заблокировать. */
export function SocialMenu({ target, id, name, onClose, onBlocked, reportOnly = false }: { target: ReportTarget; id: number; name: string; onClose: () => void; onBlocked?: () => void; reportOnly?: boolean }) {
  const [reporting, setReporting] = useState(reportOnly);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  async function blockNow() {
    setBusy(true);
    try {
      await api.send('PUT', `/api/blocks/${id}`);
      haptic('success');
      toast(`${name} заблокирован`);
      onBlocked?.();
      onClose();
    } catch { toast('Не получилось заблокировать. Попробуй ещё раз.', { tone: 'error' }); }
    finally { setBusy(false); }
  }
  if (reporting) return <ReportSheet target={target} id={id} onClose={onClose} onBlocked={onBlocked} />;
  return <ActionSheet title={name} onClose={onClose} busy={busy}>
    <button type="button" className="sheet-action" onClick={() => setReporting(true)}>Пожаловаться<Icon name="alert" /></button>
    {target === 'user' && <button type="button" className="sheet-action danger-text" disabled={busy} onClick={() => void blockNow()}>Заблокировать</button>}
    {target === 'user' && <p className="muted social-menu-note">Заблокированный не увидит твой открытый профиль и посты о тебе вне ваших общих групп. Он не узнает о блокировке.</p>}
  </ActionSheet>;
}

const REPORT_TITLE: Record<ReportTarget, string> = {
  user: 'Пожаловаться на игрока', community: 'Пожаловаться на команду', post: 'Пожаловаться на пост', user_post: 'Пожаловаться на пост', comment: 'Пожаловаться на комментарий',
};

export function ReportSheet({ target, id, onClose, onBlocked }: { target: ReportTarget; id: number; onClose: () => void; onBlocked?: () => void }) {
  const formId = useId();
  const [reason, setReason] = useState<ReportReason>('abuse');
  const [comment, setComment] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      await api.send('POST', '/api/reports', { target, id, reason, ...(comment.trim() ? { comment: comment.trim() } : {}), ...(target === 'user' && alsoBlock ? { block: true } : {}) });
      haptic('success');
      toast('Жалоба отправлена');
      if (alsoBlock) onBlocked?.();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'too_many' ? 'Сегодня уже много жалоб. Попробуй завтра.' : 'Не получилось отправить. Попробуй ещё раз.');
    } finally { setBusy(false); }
  }
  return <ActionSheet title={REPORT_TITLE[target]} description="Жалобу прочитает администратор ФК Алтынка. Никто не узнает, кто пожаловался." onClose={onClose} busy={busy}
    footer={<button type="submit" form={formId} className="btn primary wide" disabled={busy}>{busy ? 'Отправляем…' : 'Отправить жалобу'}</button>}>
    <form id={formId} className="form social-report" onSubmit={submit} aria-busy={busy}>
      <fieldset className="social-choices" disabled={busy}><legend className="sr-only">Причина</legend>
        {REPORT_REASONS.map(value => <label key={value} className="social-choice"><input type="radio" name="report-reason" checked={reason === value} onChange={() => setReason(value)} /><span>{REPORT_REASON_LABEL[value]}</span></label>)}
      </fieldset>
      <label>Комментарий, по желанию<textarea rows={2} maxLength={REPORT_COMMENT_MAX} value={comment} disabled={busy} onChange={e => setComment(e.target.value)} /></label>
      {target === 'user' && <label className="social-choice"><input type="checkbox" checked={alsoBlock} disabled={busy} onChange={e => setAlsoBlock(e.target.checked)} /><span>Также заблокировать</span></label>}
      <div className="field-error-slot" data-sizer="Сегодня уже много жалоб. Попробуй завтра.">{error && <p className="field-error" role="alert">{error}</p>}</div>
    </form>
  </ActionSheet>;
}

const VISIBILITY: { value: ProfileVisibility; title: string; text: string }[] = [
  { value: 'groups', title: 'Мои группы', text: 'Профиль видят только участники твоих групп.' },
  { value: 'public', title: 'Все', text: 'Имя, фото, позиция, рейтинг, награды и статистика открытых команд видны всем. Тебя можно найти в поиске и подписаться.' },
];

export function VisibilitySheet({ onClose }: { onClose: () => void }) {
  const me = useMe();
  const updateMe = useUpdateMe();
  const reloadMe = useReloadMe();
  const toast = useToast();
  const social = me.social!;
  const [value, setValue] = useState<ProfileVisibility>(social.profileVisibility);
  const [busy, setBusy] = useState(false);
  async function pick(next: ProfileVisibility) {
    if (busy || next === value) return;
    const previous = value;
    setValue(next); setBusy(true); haptic('light');
    try {
      const updated = await api.send<MeDto>('PATCH', '/api/me', { profileVisibility: next });
      if (updated?.social) updateMe(current => ({ ...current, social: updated.social }));
      reloadMe();
    } catch (err) {
      setValue(previous);
      toast(err instanceof ApiError && err.code === 'moderation_hidden' ? 'Профиль скрыт модерацией — открыть его нельзя' : 'Не получилось сохранить. Попробуй ещё раз.', { tone: 'error' });
    } finally { setBusy(false); }
  }
  return <ActionSheet title="Кто видит мой профиль" description="Kaspi, травмы, @username и ответы анкеты посторонним не видны никогда." onClose={onClose} busy={busy}>
    <fieldset className="social-choices" disabled={busy}><legend className="sr-only">Кто видит мой профиль</legend>
      {VISIBILITY.map(option => <label key={option.value} className="social-choice">
        <input type="radio" name="profile-visibility" checked={value === option.value} disabled={option.value === 'public' && social.moderationHidden} onChange={() => void pick(option.value)} />
        <span><b>{option.title}</b><small>{option.text}</small></span>
      </label>)}
    </fieldset>
    {social.moderationHidden && <p className="field-error">Профиль скрыт модерацией по жалобе. Посторонние его не видят, группы видят как раньше.</p>}
  </ActionSheet>;
}

function BlockedSheet({ onClose }: { onClose: () => void }) {
  const { data, error, reload, replace } = useResource<BlocksDto>('/api/blocks', { alwaysRefresh: true });
  const toast = useToast();
  async function unblock(userId: number) {
    replace(current => ({ blocked: current.blocked.filter(b => b.userId !== userId) }));
    try { await api.send('DELETE', `/api/blocks/${userId}`); }
    catch { reload(); toast('Не получилось. Попробуй ещё раз.', { tone: 'error' }); }
  }
  return <ActionSheet title="Заблокированные" onClose={onClose}>
    {error && <ErrorNote text="Не получилось загрузить" retry={reload} />}
    {data && !data.blocked.length && <p className="muted">Никого нет.</p>}
    {data?.blocked.map(person => <div key={person.userId} className="sheet-action social-blocked-row">
      <span className="social-blocked-person"><Avatar name={person.name} photoUrl={person.photoUrl} /><b>{person.name}</b></span>
      <button type="button" className="btn-text" onClick={() => void unblock(person.userId)}>Разблокировать</button>
    </div>)}
  </ActionSheet>;
}

/** «Открытая команда» для администратора Telegram-группы: переключатель меняется сразу, отказ возвращает. */
function TeamSwitch({ team }: { team: NonNullable<MeDto['social']>['teams'][number] }) {
  const [open, setOpen] = useState(team.public && !team.moderationHidden);
  const [busy, setBusy] = useState(false);
  const reloadMe = useReloadMe();
  const toast = useToast();
  const descriptionId = useId();
  async function change(next: boolean) {
    setOpen(next); setBusy(true); haptic('light');
    try { await api.send('PATCH', `/api/communities/${team.id}/visibility`, { public: next }); reloadMe(); }
    catch { setOpen(!next); toast('Не получилось изменить. Попробуй ещё раз.', { tone: 'error' }); }
    finally { setBusy(false); }
  }
  return <div className="system-setting-item"><label className="system-switch-row">
    <span className="system-switch-copy"><b>Открытая команда · {team.title}</b><small id={descriptionId}>{team.moderationHidden ? 'Скрыта модерацией' : open ? 'Видна в поиске, на неё можно подписаться' : 'Видна только участникам'}</small></span>
    <input className="system-switch-input" type="checkbox" role="switch" aria-label={`Открытая команда ${team.title}`} aria-describedby={descriptionId} checked={open} disabled={busy || team.moderationHidden} onChange={e => void change(e.target.checked)} />
    <span className="system-switch-control" aria-hidden="true" />
  </label></div>;
}

/** Город в настройках: мой или команды. Нужен «Найти игру»: матчи, объявления и команды показываем по городу. */
function CityRow({ title, hint, value, path }: { title: string; hint: string; value: City | null; path: string }) {
  const id = useId();
  const [city, setCity] = useState<City | ''>(value ?? '');
  const reloadMe = useReloadMe();
  const toast = useToast();
  async function change(next: City | '') {
    const before = city;
    setCity(next);
    try { await api.send('PUT', path, { city: next || null }); reloadMe(); }
    catch { setCity(before); toast('Не получилось сохранить город. Попробуй ещё раз.', { tone: 'error' }); }
  }
  return <div className="system-setting-item"><label className="system-switch-row city-row" htmlFor={id}>
    <span className="system-switch-copy"><b>{title}</b><small>{hint}</small></span>
    <select id={id} className="city-select" value={city} onChange={e => void change(isCity(e.target.value) ? e.target.value : '')}>
      <option value="">Не указан</option>
      {CITIES.map(c => <option key={c} value={c}>{c}</option>)}
    </select>
  </label></div>;
}

/** Раздел профиля «Соцсеть»: видимость профиля, открытые команды администратора, заблокированные. */
export function SocialSettings() {
  const me = useMe();
  const [sheet, setSheet] = useState<'visibility' | 'blocked' | null>(null);
  if (!me.social) return null;
  const visibility = VISIBILITY.find(v => v.value === me.social!.profileVisibility)!;
  return <section className="profile-social-settings" aria-labelledby="social-settings-title">
    <h2 className="section" id="social-settings-title">Соцсеть</h2>
    <div className="card material-graphite system-settings-list">
      <div className="system-setting-item">
        <button type="button" className="system-switch-row system-theme-row" onClick={() => setSheet('visibility')}>
          <span className="system-switch-copy"><b>Кто видит мой профиль</b><small>{me.social.moderationHidden ? 'Скрыт модерацией' : visibility.title}</small></span>
          <Icon name="back" className="chevron-right" />
        </button>
      </div>
      <div className="system-setting-item">
        <Link className="system-switch-row system-theme-row" href="/discover">
          <span className="system-switch-copy"><b>Поиск и подписки</b><small>Другие команды и игроки, на кого ты подписан</small></span>
          <Icon name="back" className="chevron-right" />
        </Link>
      </div>
      {me.find && <CityRow title="Мой город" hint="Для «Найти игру»: матчи и объявления рядом" value={me.find.city} path="/api/find/city" />}
      {me.social.teams.map(team => <TeamSwitch key={team.id} team={team} />)}
      {me.find?.teams.map(team => <CityRow key={`city-${team.id}`} title={`Город · ${team.title}`} hint="По нему команду и её матчи найдут в «Найти игру»" value={team.city} path={`/api/communities/${team.id}/city`} />)}
      <div className="system-setting-item">
        <button type="button" className="system-switch-row system-theme-row" onClick={() => setSheet('blocked')}>
          <span className="system-switch-copy"><b>Заблокированные</b><small>Кто не видит твой открытый профиль</small></span>
          <Icon name="back" className="chevron-right" />
        </button>
      </div>
    </div>
    {sheet === 'visibility' && <VisibilitySheet onClose={() => setSheet(null)} />}
    {sheet === 'blocked' && <BlockedSheet onClose={() => setSheet(null)} />}
  </section>;
}
