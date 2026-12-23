import { REWIND_MONTHS, REWIND_MONTHS_SHORT } from '@altynka/core';
import { useId } from 'react';
import { REWIND_POSES, type RewindPose } from './rewindPoses';

/** Точки шипастой вспышки: лучи разной длины, как у наклейки, чтобы звезда не выглядела циркульной. */
function burstPoints(cx: number, cy: number, spikes: number, outer: number, inner: number): string {
  const points: string[] = [];
  for (let i = 0; i < spikes * 2; i++) {
    const long = i % 2 === 0;
    const r = long ? outer * (0.82 + 0.18 * Math.abs(Math.sin(i * 1.7))) : inner;
    const a = (Math.PI * i) / spikes - Math.PI / 2;
    points.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
  }
  return points.join(' ');
}

/** Футболист-силуэт или значок в графике итогов: шипастая вспышка позади, цветное эхо контура и сам силуэт цветом текста. */
export function RewindPlayer({ pose, colors, className = '' }: { pose: RewindPose; colors: readonly string[]; className?: string }) {
  const id = useId().replace(/:/g, '');
  const p = REWIND_POSES[pose];
  const box = 300;
  const fit = 230;
  const scale = Math.min(fit / p.w, fit / p.h);
  const w = p.w * scale;
  const h = p.h * scale;
  const place = (dx: number, dy: number) => `translate(${((box - w) / 2 + dx).toFixed(1)} ${((box - h) / 2 + dy).toFixed(1)}) scale(${scale.toFixed(4)})`;
  const echo = [colors[2] ?? colors[0], colors[1] ?? colors[0], colors[0]];
  const rule = 'evenodd' in p ? 'evenodd' : undefined;
  return <svg className={`rewind-player ${className}`} viewBox={`0 0 ${box} ${box}`} aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id={`${id}-b`} x1="0" y1="0" x2="1" y2="1">
        {colors.map((c, i) => <stop key={i} offset={colors.length > 1 ? i / (colors.length - 1) : 0} stopColor={c} />)}
      </linearGradient>
    </defs>
    <g className="player-burst"><polygon points={burstPoints(150, 150, 13, 148, 92)} fill={`url(#${id}-b)`} /></g>
    {echo.map((c, i) => {
      const k = 3 - i;
      return <g key={i} transform={place(-k * 9, k * 6)}><g className="player-echo" style={{ ['--k' as string]: i }} fill={c}>
        <path d={p.body} fillRule={rule} />{'ball' in p && <path d={p.ball} />}
      </g></g>;
    })}
    <g transform={place(0, 0)}><g className="player-main">
      <path d={p.body} fill="var(--ink)" fillRule={rule} />{'ball' in p && <path d={p.ball} fill={colors[0]} stroke="var(--ink)" strokeWidth={4 / scale} />}
    </g></g>
  </svg>;
}

/** Волнистый круг с месяцами по краю: столбики внутрь от кольца, самый футбольный месяц выделен. */
export function MonthWheel({ months, busiest, colors }: { months: number[]; busiest: number; colors: readonly string[] }) {
  const id = useId().replace(/:/g, '');
  const max = Math.max(...months, 1);
  const c = 150;
  const wave = Array.from({ length: 73 }, (_, i) => {
    const a = (i / 72) * Math.PI * 2;
    const r = 140 + 7 * Math.sin(a * 9);
    return `${i ? 'L' : 'M'}${(c + r * Math.cos(a)).toFixed(1)} ${(c + r * Math.sin(a)).toFixed(1)}`;
  }).join('') + 'Z';
  const at = (i: number, r: number) => {
    const a = ((i + 0.5) / 12) * Math.PI * 2 - Math.PI / 2;
    return [c + r * Math.cos(a), c + r * Math.sin(a), (a * 180) / Math.PI + 90] as const;
  };
  return <svg className="rewind-wheel" viewBox="0 0 300 300" role="img" aria-label={`Встречи по месяцам, больше всего — ${REWIND_MONTHS[busiest]}`}>
    <defs>
      <linearGradient id={`${id}-w`} x1="0" y1="0" x2="1" y2="1">
        {colors.map((col, i) => <stop key={i} offset={colors.length > 1 ? i / (colors.length - 1) : 0} stopColor={col} />)}
      </linearGradient>
    </defs>
    <g className="wheel-wave"><path d={wave} fill={`url(#${id}-w)`} /></g>
    <circle cx={c} cy={c} r={118} fill="var(--bg)" />
    <circle cx={c} cy={c} r={118} fill="none" stroke="var(--ink)" strokeWidth={3} />
    {months.map((count, i) => {
      // Столбик с круглым концом заканчивается на радиусе 84, подпись начинается от 99: между ними зазор.
      const [x0, y0] = at(i, 77);
      const [x1, y1] = at(i, 77 - Math.max(2, (count / max) * 34));
      const [tx, ty, rot] = at(i, 107);
      const on = i === busiest;
      return <g key={i} className={`wheel-month${on ? ' on' : ''}`} style={{ ['--k' as string]: i }}>
        <line x1={x0} y1={y0} x2={x1} y2={y1} stroke={on ? 'var(--ink)' : 'color-mix(in srgb, var(--ink) 35%, transparent)'} strokeWidth={on ? 14 : 10} strokeLinecap="round" />
        <text x={tx} y={ty} transform={`rotate(${rot.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)})`} textAnchor="middle" dominantBaseline="central">{REWIND_MONTHS_SHORT[i]}</text>
      </g>;
    })}
    <circle cx={c} cy={c} r={30} fill="var(--ink)" />
    <text className="wheel-center" x={c} y={c} textAnchor="middle" dominantBaseline="central">{months[busiest]}</text>
  </svg>;
}

const DARK = '#0b0b0f';

/** Число, повторённое цветными полосами во весь экран; полосы едут навстречу друг другу. */
export function NumberStripes({ value, colors }: { value: number; colors: readonly string[] }) {
  const text = Array.from({ length: 6 }, () => String(value)).join(' ');
  return <div className="rewind-stripes" aria-hidden="true">
    {Array.from({ length: 9 }, (_, i) => {
      const band = colors[i % colors.length];
      return <div key={i} className={i % 2 ? 'to-left' : 'to-right'} style={{ background: band, color: band === DARK ? '#c6f432' : DARK, ['--k' as string]: i }}>
        <span>{text}</span>
      </div>;
    })}
  </div>;
}
