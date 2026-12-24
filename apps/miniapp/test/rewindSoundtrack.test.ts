import { describe, expect, it } from 'vitest';
import { REWIND_SONGS, REWIND_SOUNDTRACK, songEmbedUrl } from '../src/components/rewindSoundtrack';

describe('песня итогов', () => {
  it('клип стартует с припева во встроенном плеере без cookies', () => {
    expect(REWIND_SOUNDTRACK.title).toBe('Love Me Again');
    for (const song of Object.values(REWIND_SONGS)) {
      expect(songEmbedUrl(song)).toMatch(new RegExp(`^https://www\\.youtube-nocookie\\.com/embed/${song.id}\\?start=${song.start}&`));
      expect(song.start).toBeGreaterThan(0);
    }
  });
});
