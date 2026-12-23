import { MEDIA_MAX_BYTES, MEDIA_MAX_SIDE, type PostMediaDto } from '@altynka/core';
import { ApiError } from './api';
import { reportReachable } from './connection';
import { initData } from './tg';

/**
 * Фото для поста: уменьшить до `MEDIA_MAX_SIDE` по длинной стороне и пересохранить в JPEG. Перерисовка на canvas
 * поворачивает снимок по EXIF и отбрасывает все метаданные, включая геолокацию: на сервер они не попадают.
 */
export async function preparePhoto(file: File): Promise<{ blob: Blob; width: number; height: number }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, MEDIA_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no_canvas');
    // Прозрачный PNG на чёрном выглядит хуже, чем на белом.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    for (const quality of [0.82, 0.7, 0.55]) {
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= MEDIA_MAX_BYTES) return { blob, width, height };
    }
    throw new ApiError(413, 'too_large');
  } finally {
    bitmap.close();
  }
}

/** Загрузка готового JPEG; фото прикрепится к посту при публикации. */
export async function uploadPhoto(blob: Blob): Promise<PostMediaDto> {
  let res: Response;
  try {
    res = await fetch('/api/media', { method: 'POST', headers: { Authorization: `tma ${initData()}`, 'content-type': 'image/jpeg' }, body: blob });
  } catch (error) {
    reportReachable(false);
    throw error;
  }
  reportReachable(true);
  const data = await res.json().catch(() => ({})) as PostMediaDto & { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'error');
  return data;
}
