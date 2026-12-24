import type { RewindDto } from '@altynka/core';

/**
 * Песни из FIFA 13 и новее для карточки «Саундтрек года». Играют только во встроенном плеере YouTube (официальный
 * клип или трек канала исполнителя), который виден на карточке и включается нажатием: так разрешают правила YouTube.
 * `start` — секунда припева или дропа, с которой стартует клип. Подобраны на слух примерно, поправлять здесь.
 */
export interface RewindSong { id: string; artist: string; title: string; game: string; start: number }

export const REWIND_SONGS = {
  nights: { id: 'UtF6Jej8yb4', artist: 'Avicii', title: 'The Nights', game: 'FIFA 15', start: 44 },
  loveMeAgain: { id: 'CfihYWRWRTQ', artist: 'John Newman', title: 'Love Me Again', game: 'FIFA 14', start: 48 },
  playGod: { id: 'L12ORqw6R7A', artist: 'Sam Fender', title: 'Play God', game: 'FIFA 19', start: 55 },
  postpone: { id: 'HS0q76zkcKU', artist: 'Catfish and the Bottlemen', title: 'Postpone', game: 'FIFA 17', start: 38 },
  protocol: { id: 'HE8y5V235ps', artist: 'Society', title: 'Protocol', game: 'FIFA 17', start: 50 },
  bigDreams: { id: '2TasEMbkFHY', artist: 'Bakar', title: 'Big Dreams', game: 'FIFA 19', start: 40 },
} as const satisfies Record<string, RewindSong>;

/** Своя песня у каждого типа игрока. */
export const ARCHETYPE_SONG: Record<RewindDto['archetype'], RewindSong> = {
  star: REWIND_SONGS.nights,
  sniper: REWIND_SONGS.playGod,
  playmaker: REWIND_SONGS.protocol,
  winner: REWIND_SONGS.bigDreams,
  ironman: REWIND_SONGS.nights,
  wall: REWIND_SONGS.postpone,
  heart: REWIND_SONGS.loveMeAgain,
};

/** Без cookies до нажатия: грузится только картинка, плеер появляется по нажатию. */
export const songEmbedUrl = (s: RewindSong) =>
  `https://www.youtube-nocookie.com/embed/${s.id}?start=${s.start}&autoplay=1&playsinline=1&rel=0`;
export const songThumbUrl = (s: RewindSong) => `https://i.ytimg.com/vi/${s.id}/hqdefault.jpg`;
