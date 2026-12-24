/**
 * Музыка «Итогов года»: четыре трека под настроение карточек, переходы плавные.
 * - open — первая карточка: Kevin MacLeod «Movement Proposition» с нарастания, которое уходит в дроп первой цифры;
 * - hype — карточки с сильной статистикой: Kevin MacLeod «Cipher», дроп через 0,6 с после появления карточки,
 *   то есть на появлении цифры;
 * - warm — люди и группы: Zutsuri «Altar»; finale — тип игрока и итог: fluffy «Again, Once Again», тоже с дропа.
 *
 * Все четыре трека запускаются разом в обработчике нажатия («Смотреть» или первое касание итогов) и играют по кругу,
 * а слышен только текущий: так Telegram на iPhone не блокирует смену трека без нового нажатия. Громкость ведёт Web Audio
 * (GainNode): на iPhone у `<audio>` свойство volume не работает. Авторы и лицензии — в `public/audio/LICENSE.md`.
 */
export type RewindScene = 'open' | 'hype' | 'warm' | 'finale';

interface Track { src: string; /** С какой секунды входить в трек при каждом переходе на него. */ enter?: number }
export const REWIND_TRACKS: Record<RewindScene, Track> = {
  open: { src: '/audio/rewind-open.mp3' },
  hype: { src: '/audio/rewind-hype.mp3', enter: 5.15 },
  warm: { src: '/audio/rewind-warm.mp3' },
  finale: { src: '/audio/rewind-finale.mp3', enter: 4.4 },
};
const SCENES = Object.keys(REWIND_TRACKS) as RewindScene[];
const FADE_IN = 0.6;
const FADE_OUT = 0.9;
const PREF_KEY = 'rewind:sound';

interface Voice { el: HTMLAudioElement; gain: GainNode | null }
type Ctx = AudioContext;

let ctx: Ctx | null = null;
let master: GainNode | null = null;
let voices: Partial<Record<RewindScene, Voice>> = {};
let scene: RewindScene = 'open';
let playing = false;
let ducked = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(fn => fn());

export function rewindSoundOff(): boolean {
  try { return localStorage.getItem(PREF_KEY) === 'off'; } catch { return false; }
}

function audioContext(): Ctx | null {
  if (ctx) return ctx;
  const Ctor = typeof window !== 'undefined' ? window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext : undefined;
  if (!Ctor) return null;
  // Звук через Web Audio на iPhone по умолчанию молчит при беззвучном режиме; «playback» — как у обычного плеера.
  try { (navigator as unknown as { audioSession?: { type: string } }).audioSession!.type = 'playback'; } catch { /* нет audioSession — не iOS 17+ */ }
  try {
    ctx = new Ctor();
    master = ctx.createGain();
    master.connect(ctx.destination);
  } catch { ctx = null; master = null; }
  return ctx;
}

function voice(s: RewindScene): Voice | null {
  if (voices[s]) return voices[s]!;
  if (typeof Audio === 'undefined') return null;
  const el = new Audio(REWIND_TRACKS[s].src);
  el.loop = true;
  el.preload = 'auto';
  el.setAttribute('playsinline', '');
  let gain: GainNode | null = null;
  const c = audioContext();
  if (c && master) {
    try {
      gain = c.createGain();
      gain.gain.value = 0;
      c.createMediaElementSource(el).connect(gain);
      gain.connect(master);
    } catch { gain = null; }
  }
  if (!gain) el.volume = 0;
  voices[s] = { el, gain };
  return voices[s]!;
}

/** Плавно к громкости: через Web Audio, а без него (тесты, старые браузеры) — свойством volume. */
function ramp(v: Voice, to: number, seconds: number) {
  if (v.gain && ctx) {
    const p = v.gain.gain;
    const now = ctx.currentTime;
    p.cancelScheduledValues(now);
    p.setValueAtTime(p.value, now);
    p.linearRampToValueAtTime(to, now + seconds);
  } else {
    v.el.volume = to;
  }
}

function level(s: RewindScene) {
  return playing && !ducked && s === scene ? 1 : 0;
}

function apply(entering?: RewindScene) {
  for (const s of SCENES) {
    const v = voices[s];
    if (!v) continue;
    const to = level(s);
    ramp(v, to, to > 0 ? (s === entering && REWIND_TRACKS[s].enter !== undefined ? 0.08 : FADE_IN) : FADE_OUT);
  }
}

/**
 * Вызывать из обработчика нажатия: запускает все треки (тихо, кроме текущего). Повторный вызов, пока музыка играет,
 * ничего не делает; если игрок выключил звук — тоже.
 */
export function startRewindMusic(from: RewindScene = scene) {
  if (rewindSoundOff()) return;
  const c = audioContext();
  void c?.resume().catch(() => {});
  if (playing) return;
  scene = from;
  const tries = SCENES.map(s => {
    const v = voice(s);
    if (!v) return Promise.resolve(false);
    if (s === from && REWIND_TRACKS[s].enter !== undefined) v.el.currentTime = REWIND_TRACKS[s].enter!;
    try {
      return Promise.resolve(v.el.play()).then(() => true, () => false);
    } catch { return Promise.resolve(false); }
  });
  void Promise.all(tries).then(ok => {
    if (!ok.some(Boolean)) return;
    playing = true;
    apply(from);
    notify();
  });
}

/** Смена настроения при листании. Тот же трек не перезапускается; трек с точкой входа стартует с неё. */
export function setRewindScene(next: RewindScene) {
  if (next === scene) return;
  scene = next;
  const enter = REWIND_TRACKS[next].enter;
  const v = voices[next];
  if (enter !== undefined && v && playing) v.el.currentTime = enter;
  apply(next);
  notify();
}

/** Тише, пока на карточке «Саундтрек года» играет клип YouTube. */
export function duckRewindMusic(on: boolean) {
  if (ducked === on) return;
  ducked = on;
  apply();
}

/** Закрыли итоги: затихнуть и остановить всё. Следующее открытие начнёт заново с нажатия. */
export function stopRewindMusic() {
  if (!playing) { for (const v of Object.values(voices)) v?.el.pause(); return; }
  playing = false;
  apply();
  const vs = Object.values(voices);
  setTimeout(() => { if (!playing) for (const v of vs) { v?.el.pause(); } }, FADE_OUT * 1000 + 50);
  notify();
}

/** Свернули Telegram: звук на паузу; вернулись — продолжить. */
export function pauseRewindMusicWhileHidden(hidden: boolean) {
  if (!ctx) { for (const v of Object.values(voices)) if (hidden) v?.el.pause(); else if (playing) void v?.el.play()?.catch(() => {}); return; }
  if (hidden) void ctx.suspend().catch(() => {});
  else if (playing) void ctx.resume().catch(() => {});
}

export function setRewindSoundOff(off: boolean) {
  try { if (off) localStorage.setItem(PREF_KEY, 'off'); else localStorage.removeItem(PREF_KEY); } catch { /* приватный режим */ }
  if (off) stopRewindMusic(); else startRewindMusic(scene);
  notify();
}

export const rewindMusicPlaying = () => playing;
export const rewindMusicScene = () => scene;

export function subscribeRewindMusic(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Для тестов: забыть всё между тестами. */
export function __resetRewindMusicForTests() {
  for (const v of Object.values(voices)) v?.el.pause();
  voices = {};
  playing = false;
  ducked = false;
  scene = 'open';
  void ctx?.close().catch(() => {});
  ctx = null;
  master = null;
  listeners.clear();
}
