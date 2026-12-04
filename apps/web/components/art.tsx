/** Generative card art + pixel faces, ported 1:1 from design/ballast-mockup.html. Pure, deterministic. */
import type { ReactElement } from 'react';
import type { Verdict } from '@ballast/core';

export const VERDICT_FILL: Record<Verdict | 'none', string> = {
  convert: '#3ddc97', wait: '#ffd23f', ask: '#2b4bff', refuse: '#ff5a36', none: '#d9d9d9',
};

const rng = (seed: number) => {
  let s = seed % 2147483647 || 7;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
};

export function CardArt({ seed, verdict, w, h }: { seed: number; verdict: Verdict | null; w: number; h: number }) {
  const r = rng(seed * 31);
  const cols = w / h > 2.5 ? 12 : 8, rows = 4, cw = w / cols, ch = h / rows;
  const shapes: ReactElement[] = [];
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const k = r(), px = x * cw, py = y * ch, f = r() > 0.5 ? '#0d0d0d' : '#ffffff', key = `${x}-${y}`;
    if (k < 0.3) shapes.push(<circle key={key} cx={px + cw / 2} cy={py + ch / 2} r={Math.min(cw, ch) * 0.38} fill={f} />);
    else if (k < 0.5) shapes.push(<path key={key} d={`M${px} ${py + ch}L${px} ${py}A${cw} ${ch} 0 0 1 ${px + cw} ${py + ch}Z`} fill={f} />);
    else if (k < 0.62) shapes.push(<rect key={key} x={px + cw * 0.2} y={py + ch * 0.2} width={cw * 0.6} height={ch * 0.6} fill={f} />);
  }
  return (
    <svg className="art" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width={w} height={h} fill={VERDICT_FILL[verdict ?? 'none']} />
      {shapes}
    </svg>
  );
}

export function Face({ seed, colour }: { seed: number; colour: string }) {
  const r = rng(seed), n = 10;
  const px: ReactElement[] = [];
  for (let y = 1; y < n - 1; y++) for (let x = 1; x < n / 2; x++) {
    if (r() > 0.45 || (y > 2 && y < 7 && x > 2)) {
      px.push(<rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="#0d0d0d" />);
      px.push(<rect key={`m${x}-${y}`} x={n - 1 - x} y={y} width="1" height="1" fill="#0d0d0d" />);
    }
  }
  return (
    <svg className="face" viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges" aria-hidden="true">
      <rect width={n} height={n} fill={colour} />
      {px}
      <rect x="3" y="4" width="1" height="1" fill="#fff" />
      <rect x="6" y="4" width="1" height="1" fill="#fff" />
      <rect x="4" y="6" width="2" height="1" fill={colour} />
    </svg>
  );
}

export function Logo() {
  return (
    <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
      <rect x="2" y="2" width="30" height="30" rx="9" fill="var(--lem)" stroke="currentColor" strokeWidth="3" />
      <path d="M9 21h16l-3 6H12z" fill="currentColor" />
      <rect x="15" y="7" width="4" height="12" fill="currentColor" />
    </svg>
  );
}
