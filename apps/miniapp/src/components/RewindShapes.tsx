/**
 * Фон карточек «Итогов года»: формы, собранные из повторов одного контура со сдвигом и поворотом, с переливом
 * цвета от копии к копии. Заходят с краёв и из углов, центр остаётся чистым под текст. Формы свои: веер из
 * скруглённых полос, ступенчатая пиксельная рамка, лента из линий и «эхо» зубчатого клина.
 */

export type RewindShapeKind = 'fan' | 'steps' | 'ribbon' | 'echo';
export const REWIND_SHAPES: readonly RewindShapeKind[] = ['fan', 'steps', 'ribbon', 'echo'];

const W = 400;
const H = 860;

function hex(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16);
  return [n >> 16 & 255, n >> 8 & 255, n & 255];
}
/** Цвет на доле `t` пути через несколько опорных цветов. */
export function blend(stops: readonly string[], t: number): string {
  const x = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const a = hex(stops[i]), b = hex(stops[i + 1]);
  const f = x - i;
  return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * f)).join(' ')})`;
}

/** Веер: скруглённые полосы, повёрнутые вокруг угла экрана. */
function Fan({ x, y, from, sweep, colors, edge, n = 16 }: { x: number; y: number; from: number; sweep: number; colors: readonly string[]; edge: string; n?: number }) {
  return <g className="shape-group" style={{ transformOrigin: `${x}px ${y}px` }}>
    {Array.from({ length: n }, (_, i) => {
      const t = i / (n - 1);
      const len = 270 - t * 135;
      return <rect key={i} x={x - 30} y={y - 34} width={len} height={56} rx={28} fill={blend(colors, t)} stroke={edge} strokeWidth={2}
        transform={`rotate(${from + sweep * t} ${x} ${y})`} />;
    })}
  </g>;
}

/** Ступенчатая рамка: слои лестницы к центру, каждый следующий ближе к краю и другого цвета. */
function Steps({ top, colors, edge }: { top: boolean; colors: readonly string[]; edge: string }) {
  const layers = 7, step = 26, rise = 15;
  const shapes = Array.from({ length: layers }, (_, k) => {
    const depth = 168 - k * 18;
    const pts: string[] = [];
    // Лестница от левого края к центру и обратно к правому.
    const stairs = Math.floor((W / 2) / step);
    for (let s = 0; s <= stairs; s++) {
      const yy = depth - s * rise * (depth / 168);
      pts.push(`${s * step},${yy}`, `${(s + 1) * step},${yy}`);
    }
    for (let s = stairs; s >= 0; s--) {
      const yy = depth - s * rise * (depth / 168);
      pts.push(`${W - (s + 1) * step},${yy}`, `${W - s * step},${yy}`);
    }
    pts.push(`${W},0`, `0,0`);
    return pts.join(' ');
  });
  return <g transform={top ? undefined : `translate(0 ${H}) scale(1 -1)`}><g className="shape-group" style={{ transformOrigin: '200px 0px' }}>
    {shapes.map((p, k) => <polygon key={k} points={p} fill={blend(colors, k / (layers - 1))} stroke={edge} strokeWidth={2} />)}
  </g></g>;
}

/** Лента: десятки кривых со сдвигом, вместе — скрученная полоса через край экрана. */
function Ribbon({ flip, colors }: { flip: boolean; colors: readonly string[] }) {
  const n = 34;
  return <g transform={flip ? `translate(${W} ${H}) rotate(180)` : undefined}><g className="shape-group" style={{ transformOrigin: '0px 0px' }}>
    {Array.from({ length: n }, (_, i) => {
      const t = i / (n - 1);
      const d = `M -20 ${250 + t * 90} C ${40 + t * 40} ${200 + t * 40}, ${120 + t * 30} ${110 + t * 50}, ${200 + t * 90} -20`;
      return <path key={i} d={d} fill="none" stroke={blend(colors, t)} strokeWidth={9} strokeLinecap="round" opacity={0.55 + 0.45 * Math.sin(t * Math.PI)} />;
    })}
  </g></g>;
}

/** Эхо: зубчатый клин повторён со сдвигом по диагонали. */
function Echo({ corner, colors, edge }: { corner: 'tl' | 'br'; colors: readonly string[]; edge: string }) {
  const n = 11;
  const wedge = 'M 0 0 L 260 0 L 210 60 L 250 110 L 170 150 L 200 210 L 90 230 L 60 300 L 0 260 Z';
  const flip = corner === 'br';
  return <g transform={flip ? `translate(${W} ${H}) rotate(180)` : undefined}><g className="shape-group" style={{ transformOrigin: '0px 0px' }}>
    {Array.from({ length: n }, (_, i) => {
      const t = i / (n - 1);
      return <path key={i} d={wedge} fill={blend(colors, t)} stroke={edge} strokeWidth={2}
        transform={`translate(${-50 + (n - 1 - i) * 9} ${-60 + (n - 1 - i) * 8}) scale(${0.62 + (n - 1 - i) * 0.03})`} />;
    })}
  </g></g>;
}

export function RewindShapes({ kind, colors, edge }: { kind: RewindShapeKind; colors: readonly string[]; edge: string }) {
  const back = [...colors].reverse();
  return <svg className={`rewind-shapes shapes-${kind}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
    {kind === 'fan' && <><Fan x={W + 10} y={-10} from={95} sweep={60} colors={colors} edge={edge} /><Fan x={-10} y={H + 10} from={-85} sweep={60} colors={back} edge={edge} /></>}
    {kind === 'steps' && <><Steps top colors={colors} edge={edge} /><Steps top={false} colors={back} edge={edge} /></>}
    {kind === 'ribbon' && <><Ribbon flip={false} colors={colors} /><Ribbon flip colors={back} /></>}
    {kind === 'echo' && <><Echo corner="tl" colors={colors} edge={edge} /><Echo corner="br" colors={back} edge={edge} /></>}
  </svg>;
}
