import { afterEach, describe, expect, it, vi } from 'vitest';
import { __resetRewindMusicForTests, rewindMusicPlaying, rewindSoundOff, setRewindSoundOff, startRewindMusic } from '../src/lib/rewindMusic';
import { ARCHETYPE_SONG, songEmbedUrl } from '../src/components/rewindSoundtrack';

afterEach(() => { __resetRewindMusicForTests(); localStorage.clear(); vi.restoreAllMocks(); });

describe('фоновая музыка итогов', () => {
  it('запускается нажатием и помнит, что игрок выключил звук', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    startRewindMusic(true);
    expect(play).toHaveBeenCalledTimes(1);
    setRewindSoundOff(true);
    expect(rewindSoundOff()).toBe(true);
    startRewindMusic();
    expect(play).toHaveBeenCalledTimes(1);
    setRewindSoundOff(false);
    expect(rewindSoundOff()).toBe(false);
    expect(play).toHaveBeenCalledTimes(2);
  });

  it('без разрешения на звук молча ждёт следующего касания', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new DOMException('no', 'NotAllowedError'));
    startRewindMusic(true);
    await Promise.resolve();
    expect(rewindMusicPlaying()).toBe(false);
  });

  it('клип у каждого типа игрока стартует с припева, без cookies до нажатия', () => {
    for (const song of Object.values(ARCHETYPE_SONG)) {
      expect(songEmbedUrl(song)).toMatch(new RegExp(`^https://www\\.youtube-nocookie\\.com/embed/${song.id}\\?start=${song.start}&`));
      expect(song.start).toBeGreaterThan(0);
    }
  });
});
