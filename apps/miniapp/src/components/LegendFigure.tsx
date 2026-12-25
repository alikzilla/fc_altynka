import { useId } from 'react';
import { LEGEND_POSES, type LegendPoseKey, type PosePart } from './legendPoses';

/** Ближние части, которые идут поверх этой и вырезают в ней просвет. */
const cutters = (parts: readonly PosePart[], i: number) => parts.slice(i + 1).filter(p => p.kind === 'line' && p.cut);
/** Просвет между частями, как в спортивных пиктограммах. */
const GAP = 4.5;
const pts = (p: readonly (readonly [number, number])[]) => p.map(([x, y]) => `${x},${y}`).join(' ');

function Shape({ part, halo = 0, fill }: { part: PosePart; halo?: number; fill: string }) {
  if (part.kind === 'line') return <polyline points={pts(part.pts)} fill="none" stroke={fill} strokeWidth={part.w + halo * 2} strokeLinecap="round" strokeLinejoin="round" />;
  if (part.kind === 'poly') return <polygon points={pts(part.pts)} fill={fill} stroke={fill} strokeWidth={6 + halo * 2} strokeLinejoin="round" />;
  const r = part.r + (part.ring ? 2 : 0) + halo;
  return part.ring && !halo
    ? <circle cx={part.c[0]} cy={part.c[1]} r={part.r} fill="none" stroke={fill} strokeWidth={4} />
    : <circle cx={part.c[0]} cy={part.c[1]} r={r} fill={fill} />;
}

/**
 * Пиктограмма фирменной позы легенды цветом `currentColor`. Каждая часть закрыта маской с ореолами ближних частей,
 * помеченных `cut`, поэтому там, где рука идёт поверх груди, остаётся просвет — фигура читается при любом фоне карточки.
 */
export function LegendFigure({ pose, className = '' }: { pose: LegendPoseKey; className?: string }) {
  const id = useId().replace(/:/g, '');
  const parts: readonly PosePart[] = LEGEND_POSES[pose].parts;
  return <svg className={`legend-figure ${className}`} viewBox="0 0 200 200" aria-hidden="true" focusable="false" data-pose={pose}>
    <defs>{parts.map((_, i) => cutters(parts, i).length > 0 && <mask key={i} id={`${id}-m${i}`} maskUnits="userSpaceOnUse" x="-20" y="-20" width="240" height="240">
      <rect x="-20" y="-20" width="240" height="240" fill="#fff" />
      {cutters(parts, i).map((front, j) => <Shape key={j} part={front} halo={GAP} fill="#000" />)}
    </mask>)}</defs>
    {parts.map((part, i) => <g key={i} mask={cutters(parts, i).length ? `url(#${id}-m${i})` : undefined}><Shape part={part} fill="currentColor" /></g>)}
  </svg>;
}
