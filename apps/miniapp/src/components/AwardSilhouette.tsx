import { REWIND_POSES, type RewindPose } from './rewindPoses';

/**
 * Силуэт футболиста для номинации в стиле приложения: один сплошной контур цветом награды (`currentColor`), мяч —
 * кольцом того же цвета, без вспышки и эха итогов года. Контуры — те же OpenClipart (CC0), без лиц и имён.
 */
export function AwardSilhouette({ pose, className = '' }: { pose: RewindPose; className?: string }) {
  const p = REWIND_POSES[pose];
  const pad = 8;
  return <svg className={`award-silhouette ${className}`} viewBox={`${-pad} ${-pad} ${p.w + pad * 2} ${p.h + pad * 2}`} aria-hidden="true" focusable="false">
    <path d={p.body} fill="currentColor" fillRule={'evenodd' in p ? 'evenodd' : undefined} />
    {'ball' in p && <path d={p.ball} fill="var(--award-ball, transparent)" stroke="currentColor" strokeWidth={5} />}
  </svg>;
}
