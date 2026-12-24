import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetRewindMusicForTests, duckRewindMusic, REWIND_TRACKS, rewindMusicPlaying, rewindMusicScene, setRewindScene, setRewindSoundOff, startRewindMusic, stopRewindMusic } from '../src/lib/rewindMusic';

const flush = () => new Promise(r => setTimeout(r, 0));
const audios: HTMLAudioElement[] = [];
const byScene = (s: keyof typeof REWIND_TRACKS) => audios.find(a => a.src.endsWith(REWIND_TRACKS[s].src))!;

beforeEach(() => {
  vi.stubGlobal('AudioContext', undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) { audios.push(this as HTMLAudioElement); return Promise.resolve(); });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
});
afterEach(() => { __resetRewindMusicForTests(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); audios.length = 0; });

describe('музыка итогов', () => {
  it('одно нажатие запускает все треки, слышен только текущий', async () => {
    startRewindMusic('open');
    await flush();
    expect(rewindMusicPlaying()).toBe(true);
    expect(audios).toHaveLength(4);
    expect(byScene('open').volume).toBe(1);
    expect(byScene('hype').volume).toBe(0);
    expect(audios.every(a => a.loop)).toBe(true);
  });

  it('на карточке со статистикой входит в бит перед дропом; тот же трек при листании не перезапускается', async () => {
    startRewindMusic('open');
    await flush();
    setRewindScene('hype');
    expect(rewindMusicScene()).toBe('hype');
    expect(byScene('hype').currentTime).toBe(REWIND_TRACKS.hype.enter);
    expect(byScene('hype').volume).toBe(1);
    expect(byScene('open').volume).toBe(0);
    byScene('hype').currentTime = 10;
    setRewindScene('hype');
    expect(byScene('hype').currentTime).toBe(10);
  });

  it('клип YouTube приглушает музыку, кнопка звука выключает и помнит выбор', async () => {
    startRewindMusic('warm');
    await flush();
    duckRewindMusic(true);
    expect(byScene('warm').volume).toBe(0);
    duckRewindMusic(false);
    expect(byScene('warm').volume).toBe(1);
    setRewindSoundOff(true);
    expect(rewindMusicPlaying()).toBe(false);
    startRewindMusic('warm');
    await flush();
    expect(rewindMusicPlaying()).toBe(false);
    setRewindSoundOff(false);
    await flush();
    expect(rewindMusicPlaying()).toBe(true);
    stopRewindMusic();
    expect(rewindMusicPlaying()).toBe(false);
  });

  it('без разрешения на звук молча ждёт следующего касания', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new DOMException('no', 'NotAllowedError'));
    startRewindMusic('open');
    await flush();
    expect(rewindMusicPlaying()).toBe(false);
  });
});
