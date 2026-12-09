// Box plot (SVG) from precomputed five-number summaries plus optional jittered points.
import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { pngFromSvg, svgDoc, svgInner } from './export';
import { compact, niceTicks, sig4 } from './format';
import { Tip } from './Tip';
import type { PlotHandle } from './types';
import { useWidth } from './useWidth';

export type BoxStats = { min: number; q1: number; median: number; q3: number; max: number; n: number };
export type BoxGroup = { label: string; color: string; stats: BoxStats; points?: number[] };
export type BoxPlotProps = { groups: BoxGroup[]; yLabel: string; height?: number; ariaLabel?: string };

/** Deterministic jitter in [-0.5, 0.5]. */
const jit = (i: number) => {
  const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s) - 0.5;
};

export const BoxPlot = forwardRef<PlotHandle, BoxPlotProps>(function BoxPlot({ groups, yLabel, height = 300, ariaLabel }, ref) {
  const [wrapRef, cw] = useWidth();
  const W = Math.max(220, cw), H = height;
  const L = 58, R = 12, T = 12, B = 46;
  const pw = W - L - R, ph = H - T - B;

  let lo = Infinity, hi = -Infinity;
  for (const g of groups) {
    lo = Math.min(lo, g.stats.min);
    hi = Math.max(hi, g.stats.max);
    for (const v of g.points ?? []) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  }
  if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
  if (hi - lo < 1e-12) { lo -= 0.5; hi += 0.5; }
  const padY = (hi - lo) * 0.06;
  const yt = niceTicks(lo - padY, hi + padY, 5);
  const y0 = Math.min(lo - padY, yt[0] ?? lo), y1 = Math.max(hi + padY, yt[yt.length - 1] ?? hi);
  const sy = (v: number) => T + ph - ((v - y0) / (y1 - y0)) * ph;
  const slot = pw / Math.max(1, groups.length);
  const bw = Math.min(56, slot * 0.5);
  const cx = (i: number) => L + slot * (i + 0.5);
  const maxChars = Math.max(4, Math.floor(slot / 6.5));

  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
  const buildSVG = () => svgDoc(W, H, svgRef.current ? svgInner(svgRef.current) : '');
  useImperativeHandle(ref, () => ({ toSVG: buildSVG, toPNG: () => pngFromSvg(buildSVG()) }));

  const hg = hover ? groups[hover.i] : null;
  return (
    <div ref={wrapRef} style={{ width: '100%', minWidth: 0, position: 'relative' }}>
      <svg
        ref={svgRef}
        xmlns="http://www.w3.org/2000/svg"
        width={W}
        height={H}
        role="img"
        aria-label={ariaLabel ?? `Box plot of ${yLabel}`}
        style={{ display: 'block' }}
        onPointerLeave={() => setHover(null)}
      >
        {yt.map((v) => (
          <g key={v}>
            <line x1={L} x2={L + pw} y1={sy(v)} y2={sy(v)} stroke="var(--color-line-2)" />
            <text x={L - 7} y={sy(v) + 4} fontSize={11} textAnchor="end" fill="var(--color-ink-3)" style={{ fontVariantNumeric: 'tabular-nums' }}>{compact(v)}</text>
          </g>
        ))}
        <line x1={L} x2={L} y1={T} y2={T + ph} stroke="var(--color-ink-3)" />
        <line x1={L} x2={L + pw} y1={T + ph} y2={T + ph} stroke="var(--color-ink-3)" />
        <text x={13} y={T + ph / 2} fontSize={12} textAnchor="middle" fill="var(--color-ink-3)" transform={`rotate(-90 13 ${T + ph / 2})`}>{yLabel}</text>
        {groups.map((g, i) => {
          const { min, q1, median, q3, max, n } = g.stats;
          const x = cx(i);
          const lab = g.label.length > maxChars ? g.label.slice(0, maxChars - 1) + '…' : g.label;
          return (
            <g key={i}>
              <line x1={x} x2={x} y1={sy(max)} y2={sy(q3)} stroke={g.color} strokeWidth={1.2} />
              <line x1={x} x2={x} y1={sy(q1)} y2={sy(min)} stroke={g.color} strokeWidth={1.2} />
              <line x1={x - bw / 4} x2={x + bw / 4} y1={sy(max)} y2={sy(max)} stroke={g.color} strokeWidth={1.2} />
              <line x1={x - bw / 4} x2={x + bw / 4} y1={sy(min)} y2={sy(min)} stroke={g.color} strokeWidth={1.2} />
              <rect x={x - bw / 2} y={sy(q3)} width={bw} height={Math.max(1, sy(q1) - sy(q3))} fill={g.color} fillOpacity={0.18} stroke={g.color} strokeWidth={1.4} rx={2} />
              {(g.points ?? []).map((v, k) => (
                <circle key={k} cx={x + jit(k + i * 7919) * bw * 0.8} cy={sy(v)} r={2} fill={g.color} fillOpacity={0.55} />
              ))}
              <line x1={x - bw / 2} x2={x + bw / 2} y1={sy(median)} y2={sy(median)} stroke={g.color} strokeWidth={2.4} />
              <text x={x} y={T + ph + 16} fontSize={11.5} textAnchor="middle" fill="var(--color-ink)">{lab}</text>
              <text x={x} y={T + ph + 31} fontSize={10.5} textAnchor="middle" fill="var(--color-mute)" style={{ fontVariantNumeric: 'tabular-nums' }}>n = {n}</text>
              <rect
                data-noexport=""
                x={L + slot * i}
                y={T}
                width={slot}
                height={ph}
                fill="transparent"
                onPointerMove={(e) => {
                  const r = svgRef.current!.getBoundingClientRect();
                  setHover({ i, x: e.clientX - r.left, y: e.clientY - r.top });
                }}
              />
            </g>
          );
        })}
      </svg>
      {hg && hover && (
        <Tip x={hover.x} y={hover.y} cw={W}>
          <div><b style={{ fontWeight: 600 }}>{hg.label}</b> <span className="mut">n = {hg.stats.n}</span></div>
          <div className="mut">max {sig4(hg.stats.max)} · Q3 {sig4(hg.stats.q3)}</div>
          <div>median {sig4(hg.stats.median)}</div>
          <div className="mut">Q1 {sig4(hg.stats.q1)} · min {sig4(hg.stats.min)}</div>
        </Tip>
      )}
    </div>
  );
});
