import { MEDIA_MAX_BYTES, MEDIA_MAX_SIDE, MEDIA_PER_DAY, type PostMediaDto } from '@altynka/core';
import { and, asc, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { media } from '../db/schema';
import type { Env } from '../env';
import type { Deps } from './events';

/**
 * Фото постов. Мини-апп уже уменьшил фото и пересохранил в JPEG (метаданные и GPS не доходят до сервера); здесь
 * только проверка, хранение и подписанные ссылки. Пока байты лежат в D1 (base64): у токена Cloudflare нет доступа к
 * R2. Переезд в R2 меняет только `store`/`load` (openspec/changes/user-posts/design.md «Фото»).
 */
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const enc = new TextEncoder();

export type UploadResult = { id: number; key: string; width: number; height: number } | 'bad_image' | 'too_large' | 'too_many';

/** Ширина и высота из маркера SOF; null — это не JPEG или он повреждён. */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    // SOF0–SOF15, кроме DHT (C4), JPG (C8) и DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = (bytes[i + 5] << 8) | bytes[i + 6];
      const width = (bytes[i + 7] << 8) | bytes[i + 8];
      return width && height ? { width, height } : null;
    }
    i += 2 + length;
  }
  return null;
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Загрузка фото: только JPEG разумного размера, не больше `MEDIA_PER_DAY` в сутки. */
export async function uploadMedia(d: Deps, ownerUserId: number, bytes: Uint8Array): Promise<UploadResult> {
  if (bytes.length > MEDIA_MAX_BYTES) return 'too_large';
  const size = jpegSize(bytes);
  // Небольшой запас к стороне: мини-апп округляет при уменьшении.
  if (!size || size.width > MEDIA_MAX_SIDE + 8 || size.height > MEDIA_MAX_SIDE + 8) return 'bad_image';
  const [today] = await d.db.select({ n: sql<number>`count(*)` }).from(media)
    .where(and(eq(media.ownerUserId, ownerUserId), gt(media.createdAt, d.now - DAY_MS)));
  if (Number(today?.n ?? 0) >= MEDIA_PER_DAY) return 'too_many';
  const key = crypto.randomUUID().replace(/-/g, '');
  const [row] = await d.db.insert(media).values({ ownerUserId, key, width: size.width, height: size.height, size: bytes.length,
    data: toBase64(bytes), createdAt: d.now }).returning({ id: media.id });
  return { id: row.id, key, ...size };
}

async function hmac(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(`media:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
  return toBase64(sig).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 32);
}

/**
 * Ссылка на фото действует от часа до двух: срок округлён до часа, чтобы одна и та же ссылка кешировалась.
 * Ключ подписи выводится из `WEBHOOK_SECRET`, отдельный секрет не нужен.
 */
export async function signedUrl(env: Pick<Env, 'WEBHOOK_SECRET'>, key: string, now: number): Promise<string> {
  const exp = Math.ceil(now / HOUR_MS) * HOUR_MS + HOUR_MS;
  return `/media/${key}?e=${exp}&s=${await hmac(env.WEBHOOK_SECRET, `${key}:${exp}`)}`;
}

export async function verifySignature(env: Pick<Env, 'WEBHOOK_SECRET'>, key: string, exp: string | undefined, sig: string | undefined, now: number): Promise<boolean> {
  if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < now) return false;
  const expected = await hmac(env.WEBHOOK_SECRET, `${key}:${exp}`);
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

/** Байты фото по ключу; фото удалённого поста или неприкреплённое фото чужого человека не отдаются. */
export async function loadMedia(db: Db, key: string): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!/^[0-9a-f]{32}$/.test(key)) return null;
  const [row] = await db.select({ data: media.data }).from(media).where(eq(media.key, key));
  return row ? fromBase64(row.data) : null;
}

/** Фото постов по порядку, с подписанными ссылками. */
export async function mediaOf(db: Db, env: Pick<Env, 'WEBHOOK_SECRET'>, postIds: number[], now: number): Promise<Map<number, PostMediaDto[]>> {
  const out = new Map<number, PostMediaDto[]>();
  if (!postIds.length) return out;
  const rows = await db.select({ id: media.id, key: media.key, width: media.width, height: media.height, postId: media.postId }).from(media)
    .where(inArray(media.postId, postIds)).orderBy(asc(media.postId), asc(media.position));
  for (const r of rows) {
    const list = out.get(r.postId!) ?? [];
    list.push({ id: r.id, url: await signedUrl(env, r.key, now), width: r.width, height: r.height });
    out.set(r.postId!, list);
  }
  return out;
}

/** Прикрепляет свои ещё свободные фото к посту по порядку; чужие и уже занятые не трогает. */
export async function attachMedia(db: Db, ownerUserId: number, postId: number, ids: number[]): Promise<number> {
  let attached = 0;
  for (const [position, id] of ids.entries()) {
    const r = await db.update(media).set({ postId, position })
      .where(and(eq(media.id, id), eq(media.ownerUserId, ownerUserId), isNull(media.postId))).returning({ id: media.id });
    attached += r.length;
  }
  return attached;
}

export const deletePostMedia = (db: Db, postIds: number[]) => postIds.length ? db.delete(media).where(inArray(media.postId, postIds)) : Promise.resolve();

/** Крон: загруженные, но так и не прикреплённые к посту фото старше суток. */
export async function cleanupOrphanMedia(db: Db, now: number): Promise<void> {
  await db.delete(media).where(and(isNull(media.postId), lt(media.createdAt, now - DAY_MS)));
}
