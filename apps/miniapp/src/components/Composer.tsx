import { POST_MEDIA_MAX, POST_TEXT_MAX, type PostAudience, type UserPostDto } from '@altynka/core';
import { useEffect, useId, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { preparePhoto, uploadPhoto } from '../lib/photos';
import { haptic } from '../lib/tg';
import { useMe } from '../state/me';
import { ActionSheet } from './ActionSheet';
import { PollEditor } from './Engage';
import { Avatar, Icon } from './Icon';
import { useToast } from './ui';

interface Photo { key: string; preview: string; id?: number; failed?: boolean }

const DRAFT_KEY = 'altynka:post-draft';
const readDraft = () => { try { return localStorage.getItem(DRAFT_KEY) ?? ''; } catch { return ''; } };
const saveDraft = (text: string) => { try { if (text.trim()) localStorage.setItem(DRAFT_KEY, text); else localStorage.removeItem(DRAFT_KEY); } catch { /* приватный режим */ } };

const ERRORS: Record<string, string> = {
  audience: 'Пост «Все» видят посторонние, а профиль или команда сейчас закрыты. Открой их в настройках или выбери «Мои группы».',
  too_many: 'На сегодня постов достаточно: попробуй завтра.',
  too_long: `Слишком длинно: не больше ${POST_TEXT_MAX} символов.`,
  empty: 'Напиши текст или добавь фото.',
  forbidden: 'От имени команды пишут организаторы.',
  bad_poll: 'В опросе нужен вопрос в тексте и от двух разных вариантов.',
};

/**
 * «Написать пост»: текст, до четырёх фото и кто увидит. Фото начинают загружаться сразу после выбора, текст
 * сохраняется как черновик, если лист случайно закрыли. С `edit` — правка текста своего поста.
 */
export function Composer({ onClose, onPosted, edit, communityId }: { onClose: () => void; onPosted: (post: UserPostDto) => void; edit?: UserPostDto; communityId?: number }) {
  const me = useMe();
  const toast = useToast();
  const textId = useId(), hintId = useId();
  const teams = me.communities.filter(c => c.role !== 'player');
  const [author, setAuthor] = useState<number | null>(edit ? edit.team?.id ?? null : communityId ?? null);
  const [text, setText] = useState(edit ? edit.text : communityId ? '' : readDraft());
  const [audience, setAudience] = useState<PostAudience>(edit?.audience ?? 'groups');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [poll, setPoll] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach(url => URL.revokeObjectURL(url)), []);
  useEffect(() => { if (!edit && author === null) saveDraft(text); }, [text, edit, author]);
  // Клавиатура открывается сразу: человек пришёл писать.
  useEffect(() => { const t = setTimeout(() => area.current?.focus({ preventScroll: true }), 350); return () => clearTimeout(t); }, []);

  const length = [...text].length;
  const uploading = photos.some(p => p.id === undefined && !p.failed);
  const ready = photos.filter(p => p.id !== undefined);
  const pollReady = !poll || (!!text.trim() && new Set(poll.map(o => o.trim().toLocaleLowerCase('ru')).filter(Boolean)).size >= 2);
  const canPublish = !busy && !uploading && length <= POST_TEXT_MAX && (!!text.trim() || ready.length > 0 || !!edit) && pollReady;
  // «Все» доступно, когда соцсеть включена; закрытый профиль — подсказка вместо выбора.
  const team = author === null ? null : me.social?.teams.find(t => t.id === author);
  const publicBlocked = !me.social ? 'Соцсеть пока выключена'
    : author === null ? (me.social.profileVisibility !== 'public' || me.social.moderationHidden ? 'Сначала открой профиль: Профиль → Соцсеть' : null)
    : team && (!team.public || team.moderationHidden) ? 'Команда закрыта: открыть её может админ группы' : null;
  useEffect(() => { if (publicBlocked && audience === 'public' && !edit) setAudience('groups'); }, [publicBlocked, audience, edit]);

  async function pick(files: FileList | null) {
    if (!files?.length) return;
    const room = POST_MEDIA_MAX - photos.length;
    const chosen = [...files].filter(f => f.type.startsWith('image/')).slice(0, room);
    if (files.length > room) toast(`Можно добавить до ${POST_MEDIA_MAX} фото`);
    for (const file of chosen) {
      const key = `${Date.now()}-${Math.random()}`;
      const preview = URL.createObjectURL(file);
      urls.current.push(preview);
      setPhotos(list => [...list, { key, preview }]);
      try {
        const prepared = await preparePhoto(file);
        const saved = await uploadPhoto(prepared.blob);
        setPhotos(list => list.map(p => p.key === key ? { ...p, id: saved.id } : p));
      } catch (e) {
        setPhotos(list => list.map(p => p.key === key ? { ...p, failed: true } : p));
        toast(e instanceof ApiError && e.code === 'too_many' ? 'На сегодня фото достаточно' : 'Фото не загрузилось. Убери его и попробуй ещё раз.', { tone: 'error' });
      }
    }
    if (picker.current) picker.current.value = '';
  }

  async function publish() {
    if (!canPublish) return;
    setBusy(true);
    setError(null);
    try {
      const saved = edit
        ? await api.send<{ post: UserPostDto }>('PATCH', `/api/posts/${edit.id}`, { text })
        : await api.send<{ post: UserPostDto }>('POST', '/api/posts', { text, audience, mediaIds: ready.map(p => p.id!), ...(author !== null ? { communityId: author } : {}), ...(poll ? { poll: poll.filter(o => o.trim()) } : {}) });
      if (!edit && author === null) saveDraft('');
      haptic('success');
      toast(edit ? 'Сохранено' : 'Опубликовано');
      onPosted(saved.post);
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? ERRORS[e.code] ?? 'Не получилось опубликовать. Попробуй ещё раз.' : 'Нет связи. Текст сохранён, попробуй ещё раз.');
      haptic('error');
    } finally {
      setBusy(false);
    }
  }

  const authorName = author === null ? me.displayName : teams.find(t => t.id === author)?.title ?? 'Команда';
  return <ActionSheet title={edit ? 'Изменить пост' : 'Новый пост'} onClose={onClose} busy={busy} className="composer-sheet"
    footer={<button type="button" className="btn primary wide" disabled={!canPublish} onClick={() => void publish()}>
      {busy ? 'Публикуем…' : uploading ? 'Загружаем фото…' : edit ? 'Сохранить' : 'Опубликовать'}</button>}>
    {!edit && teams.length > 0 && !communityId && <div className="composer-chips" role="radiogroup" aria-label="От кого">
      <button type="button" role="radio" aria-checked={author === null} className="composer-chip" onClick={() => setAuthor(null)}>От себя</button>
      {teams.map(t => <button key={t.id} type="button" role="radio" aria-checked={author === t.id} className="composer-chip" onClick={() => setAuthor(t.id)}>
        <Icon name="shield" />{t.title}</button>)}
    </div>}
    <div className="composer-author">
      {author === null ? <Avatar name={me.displayName} photoUrl={me.telegram?.photoUrl} /> : <span className="feed-icon"><Icon name="shield" /></span>}
      <b>{authorName}</b>
    </div>
    <label className="sr-only" htmlFor={textId}>Текст поста</label>
    <textarea ref={area} id={textId} className="composer-text" rows={5} value={text} aria-describedby={hintId} aria-invalid={length > POST_TEXT_MAX}
      placeholder={author === null ? 'Как прошла игра? Ищешь, с кем сыграть?' : 'Новость команды: сбор, поле, результат…'}
      onChange={e => { setText(e.target.value); setError(null); }} />
    <div className="composer-tools">
      {!edit && <>
        <input ref={picker} type="file" accept="image/*" multiple hidden onChange={e => void pick(e.target.files)} />
        <button type="button" className="btn-text composer-photo" disabled={photos.length >= POST_MEDIA_MAX || busy} onClick={() => picker.current?.click()}>
          <Icon name="plus" />Фото{photos.length ? ` ${photos.length}/${POST_MEDIA_MAX}` : ''}</button>
        <button type="button" className="btn-text composer-photo" aria-pressed={!!poll} disabled={busy} onClick={() => setPoll(p => p ? null : ['', ''])}>
          <Icon name="chart" />{poll ? 'Без опроса' : 'Опрос'}</button>
      </>}
      <span id={hintId} className={`composer-count${length > POST_TEXT_MAX ? ' over' : ''}`} aria-live="polite">{length > POST_TEXT_MAX * 0.8 ? `${length}/${POST_TEXT_MAX}` : ''}</span>
    </div>
    {photos.length > 0 && <ul className="composer-photos" aria-label="Фото поста">
      {photos.map((p, i) => <li key={p.key} className={p.failed ? 'failed' : p.id === undefined ? 'loading' : ''}>
        <img src={p.preview} alt={`Фото ${i + 1}`} />
        {p.id === undefined && !p.failed && <span className="composer-photo-state" aria-label="Загружается" />}
        <button type="button" className="composer-photo-remove" aria-label={`Убрать фото ${i + 1}`} onClick={() => setPhotos(list => list.filter(x => x.key !== p.key))}><Icon name="close" /></button>
      </li>)}
    </ul>}
    {poll && <PollEditor options={poll} onChange={setPoll} />}
    {!edit && <fieldset className="composer-audience">
      <legend>Кто увидит</legend>
      <div className="composer-chips" role="radiogroup" aria-label="Кто увидит">
        <button type="button" role="radio" aria-checked={audience === 'groups'} className="composer-chip" onClick={() => setAudience('groups')}>
          <Icon name="people" />{author === null ? 'Мои группы' : 'Участники'}</button>
        <button type="button" role="radio" aria-checked={audience === 'public'} aria-disabled={!!publicBlocked} className="composer-chip"
          onClick={() => publicBlocked ? toast(publicBlocked) : setAudience('public')}><Icon name="search" />Все</button>
      </div>
      <small className="muted">{audience === 'public' ? 'Пост увидят подписчики и все, кто откроет профиль.' : publicBlocked && me.social ? `${author === null ? 'Соигроки по группам' : 'Только участники группы'}. ${publicBlocked}.` : author === null ? 'Только соигроки по твоим группам.' : 'Только участники группы.'}</small>
    </fieldset>}
    {error && <p className="field-error" role="alert">{error}</p>}
  </ActionSheet>;
}
