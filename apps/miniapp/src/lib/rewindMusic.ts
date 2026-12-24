/**
 * Фоновая музыка «Итогов года». Один `<audio>` на всё приложение: его надо запустить прямо в обработчике нажатия
 * («Смотреть» на баннере или первое касание итогов), иначе Telegram на iPhone не даст играть звуку.
 * Трек: Kevin MacLeod «Movement Proposition» (CC BY 4.0), обрезан так, что дроп звучит на восьмой секунде.
 * Песни FIFA фоном играть нельзя: их дают только видимым плеером YouTube на карточке «Саундтрек года».
 */
export const REWIND_MUSIC_SRC = '/audio/rewind-theme.mp3';
const VOLUME = 0.55;
const FADE_MS = 600;
const PREF_KEY = 'rewind:sound';

let audio: HTMLAudioElement | null = null;
let fade = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(fn => fn());

function element(): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  if (!audio) {
    audio = new Audio(REWIND_MUSIC_SRC);
    audio.loop = true;
    audio.preload = 'auto';
    audio.volume = 0;
    audio.addEventListener('play', notify);
    audio.addEventListener('pause', notify);
  }
  return audio;
}

function ramp(to: number, then?: () => void) {
  const a = audio;
  if (!a) return;
  cancelAnimationFrame(fade);
  const from = a.volume;
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / FADE_MS);
    a.volume = from + (to - from) * t;
    if (t < 1) fade = requestAnimationFrame(step);
    else then?.();
  };
  fade = requestAnimationFrame(step);
}

/** Игрок сам выключил звук: помним между открытиями итогов. */
export function rewindSoundOff(): boolean {
  try { return localStorage.getItem(PREF_KEY) === 'off'; } catch { return false; }
}

export function setRewindSoundOff(off: boolean) {
  try { if (off) localStorage.setItem(PREF_KEY, 'off'); else localStorage.removeItem(PREF_KEY); } catch { /* приватный режим */ }
  if (off) pauseRewindMusic(); else startRewindMusic(true);
  notify();
}

/** Вызывать из обработчика нажатия. Повторный вызов, пока музыка играет, ничего не делает. */
export function startRewindMusic(fromStart = false) {
  if (rewindSoundOff()) return;
  const a = element();
  if (!a) return;
  if (fromStart && a.paused) a.currentTime = 0;
  if (!a.paused) { ramp(VOLUME); return; }
  a.play()?.then(() => ramp(VOLUME), () => notify());
}

/** Тише на время клипа YouTube, вовсе на паузу при закрытии итогов. */
export function pauseRewindMusic(reset = false) {
  const a = audio;
  if (!a || a.paused) { if (a && reset) a.currentTime = 0; return; }
  ramp(0, () => { a.pause(); if (reset) a.currentTime = 0; });
}

export function rewindMusicPlaying(): boolean {
  return !!audio && !audio.paused;
}

export function subscribeRewindMusic(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Для тестов: забыть элемент между тестами. */
export function __resetRewindMusicForTests() {
  audio?.pause();
  audio = null;
  listeners.clear();
}
