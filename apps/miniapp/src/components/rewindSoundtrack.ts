/**
 * Песни из FIFA 13 и новее для карточки «Саундтрек года». Играют только во встроенном плеере YouTube (официальный
 * клип или трек канала исполнителя), который виден на карточке и включается нажатием: так разрешают правила YouTube.
 * `start` — секунда припева или дропа, с которой стартует клип. Поправлять здесь.
 */
export interface RewindSong { id: string; artist: string; title: string; game: string; start: number }

/**
 * Любимые песни FIFA Алихана. Первая звучит на карточке у всех игроков. Секунда старта выверена по тексту с таймкодами
 * (lrclib.net): в альбомной версии припев «I need to know now» на 0:49; официальный клип на 4 секунды короче, поэтому
 * старт на 0:45 попадает либо в паузу прямо перед припевом, либо в первое «I need to know now».
 */
export const REWIND_SONGS = {
  loveMeAgain: { id: 'CfihYWRWRTQ', artist: 'John Newman', title: 'Love Me Again', game: 'FIFA 14', start: 45 },
} as const satisfies Record<string, RewindSong>;

export const REWIND_SOUNDTRACK: RewindSong = REWIND_SONGS.loveMeAgain;

/** Без cookies до нажатия: грузится только картинка, плеер появляется по нажатию. */
export const songEmbedUrl = (s: RewindSong) =>
  `https://www.youtube-nocookie.com/embed/${s.id}?start=${s.start}&autoplay=1&playsinline=1&rel=0`;
export const songThumbUrl = (s: RewindSong) => `https://i.ytimg.com/vi/${s.id}/hqdefault.jpg`;
