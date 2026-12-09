// Mass spectrum line plot (SVG) with wheel / drag zoom, peak markers and overlays.
import { forwardRef, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { RotateCcw } from 'lucide-react';
import { pngFromSvg, svgDoc, svgInner } from './export';
import { clamp, compact, decimalsFor, niceStep, niceTicks, sig4 } from './format';
import { Tip } from './Tip';
import type { PlotHandle } from './types';
import { useWidth } from './useWidth';

export type SpectrumPeak = { mz: number; intensity: number };
export type SpectrumSeries = { label: string; color: string; mz: number[]; intensity: number[] };
export type SpectrumProps = {
  mz: number[];
  intensity: number[];
  peaks?: SpectrumPeak[];
  onPeakClick?(mz: number): void;
  /** Optional overlays, e.g. ROI mean spectra. */
  series?: SpectrumSeries[];
  /** Legend label of the main trace (shown only when series are given). */
  label?: string;
  height?: number;
  ariaLabel?: string;
};

type Pair = { mz: ArrayLike<number>; int: ArrayLike<number> };

function sortPair(mz: number[], int: number[]): Pair {
  const n = Math.min(mz.length, int.length);
  let sorted = true;
  for (let i = 1; i < n; i++) if (mz[i] < mz[i - 1]) { sorted = false; break; }
  if (sorted) return { mz, int };
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => mz[a] - mz[b]);
  return { mz: Float64Array.from(idx, (i) => mz[i]), int: Float64Array.from(idx, (i) => int[i]) };
}

function lowerBound(a: ArrayLike<number>, v: number): number {
  let lo = 0, hi = a.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (a[m] < v) lo = m + 1;
    else hi = m;
  }
  return lo;
}

const visible = (p: Pair, x0: number, x1: number): [number, number] => [Math.max(0, lowerBound(p.mz, x0) - 1), Math.min(p.mz.length, lowerBound(p.mz, x1) + 1)];

function maxIn(p: Pair, x0: number, x1: number): number {
  const [a, b] = visible(p, x0, x1);
  let m = 0;
  for (let i = a; i < b; i++) if (p.mz[i] >= x0 && p.mz[i] <= x1 && p.int[i] > m) m = p.int[i];
  return m;
}

/** Path for the visible range, min/max decimated per pixel column when dense. */
function linePath(p: Pair, x0: number, x1: number, sx: (v: number) => number, sy: (v: number) => number, cols: number): string {
  const [a, b] = visible(p, x0, x1);
  if (b - a <= 0) return '';
  const out: string[] = [];
  if (b - a <= cols * 2) {
    for (let i = a; i < b; i++) out.push(`${i === a ? 'M' : 'L'}${sx(p.mz[i]).toFixed(1)} ${sy(p.int[i]).toFixed(1)}`);
    return out.join('');
  }
  let col = NaN, mn = 0, mx = 0;
  const flush = () => {
    if (Number.isNaN(col)) return;
    out.push(`${out.length ? 'L' : 'M'}${col} ${sy(mx).toFixed(1)}L${col} ${sy(mn).toFixed(1)}`);
  };
  for (let i = a; i < b; i++) {
    const c = Math.round(sx(p.mz[i]));
    const v = p.int[i];
    if (c !== col) {
      flush();
      col = c;
      mn = mx = v;
    } else {
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
  }
  flush();
  return out.join('');
}

export const Spectrum = forwardRef<PlotHandle, SpectrumProps>(function Spectrum({ mz, intensity, peaks, onPeakClick, series, label = 'Spectrum', height = 300, ariaLabel }, ref) {
  const [wrapRef, cw] = useWidth();
  const W = Math.max(260, cw), H = height;
  const L = 58, R = 14, T = 12, B = 38;
  const pw = W - L - R, ph = H - T - B;
  const clipId = 'spc' + useId().replace(/[^a-zA-Z0-9_-]/g, '');

  const main = useMemo(() => sortPair(mz, intensity), [mz, intensity]);
  const ser = useMemo(() => (series ?? []).map((s) => ({ ...s, p: sortPair(s.mz, s.intensity) })), [series]);
  const full = useMemo<[number, number]>(() => {
    let lo = Infinity, hi = -Infinity;
    const take = (p: Pair) => {
      if (p.mz.length) {
        lo = Math.min(lo, p.mz[0]);
        hi = Math.max(hi, p.mz[p.mz.length - 1]);
      }
    };
    take(main);
    ser.forEach((s) => take(s.p));
    (peaks ?? []).forEach((p) => { lo = Math.min(lo, p.mz); hi = Math.max(hi, p.mz); });
    if (!Number.isFinite(lo)) return [0, 1];
    if (hi - lo < 1e-6) return [lo - 0.5, hi + 0.5];
    return [lo, hi];
  }, [main, ser, peaks]);

  const [view, setView] = useState<[number, number] | null>(null);
  useEffect(() => setView(null), [full[0], full[1]]);
  const [x0, x1] = view ?? full;
  const sx = (v: number) => L + ((v - x0) / (x1 - x0)) * pw;
  const ix = (px: number) => x0 + ((px - L) / pw) * (x1 - x0);

  const vPeaks = (peaks ?? []).filter((p) => p.mz >= x0 && p.mz <= x1);
  const yTop = Math.max(maxIn(main, x0, x1), ...ser.map((s) => maxIn(s.p, x0, x1)), ...vPeaks.map((p) => p.intensity), 0) * 1.08 || 1;
  const sy = (v: number) => T + ph - (Math.max(0, v) / yTop) * ph;

  // wheel zoom (non-passive listener so the page does not scroll)
  const svgRef = useRef<SVGSVGElement>(null);
  const st = useRef({ x0, x1, full, pw });
  st.current = { x0, x1, full, pw };
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const h = (e: WheelEvent) => {
      const r = el.getBoundingClientRect();
      const px = e.clientX - r.left;
      const { x0: a, x1: b, full: f, pw: w } = st.current;
      if (px < L || px > L + w) return;
      e.preventDefault();
      const m = a + ((px - L) / w) * (b - a);
      const fs = f[1] - f[0];
      const span = clamp((b - a) * (e.deltaY > 0 ? 1.25 : 0.8), Math.max(fs * 1e-6, 1e-3), fs);
      let n0 = m - ((m - a) / (b - a)) * span;
      n0 = clamp(n0, f[0], f[1] - span);
      setView(span >= fs ? null : [n0, n0 + span]);
    };
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  }, []);

  // drag-to-zoom + hover
  const drag = useRef<number | null>(null);
  const [sel, setSel] = useState<[number, number] | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number; mz: number; int: number } | null>(null);
  const [hPeak, setHPeak] = useState<SpectrumPeak | null>(null);
  const local = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const onDown = (e: RPointerEvent<SVGSVGElement>) => {
    const [px, py] = local(e);
    if (e.button !== 0 || px < L || px > L + pw || py < T || py > T + ph) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = px;
    setSel([px, px]);
  };
  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    const [px, py] = local(e);
    if (drag.current != null) {
      setSel([drag.current, clamp(px, L, L + pw)]);
      setHover(null);
      return;
    }
    if (px < L || px > L + pw || py < T || py > T + ph || !main.mz.length) return setHover(null);
    const m = ix(px);
    let i = lowerBound(main.mz, m);
    if (i >= main.mz.length || (i > 0 && m - main.mz[i - 1] < main.mz[i] - m)) i -= 1;
    setHover({ x: px, y: py, mz: main.mz[i], int: main.int[i] });
  };
  const onUp = () => {
    if (drag.current == null || !sel) return;
    const a = Math.min(...sel), b = Math.max(...sel);
    drag.current = null;
    setSel(null);
    if (b - a > 4) setView([ix(a), ix(b)]);
  };

  // axes
  const xt = niceTicks(x0, x1, Math.max(3, Math.floor(pw / 90)));
  const xd = decimalsFor(niceStep(x1 - x0, Math.max(3, Math.floor(pw / 90))));
  const yt = niceTicks(0, yTop, 5);
  const cols = Math.max(1, Math.round(pw));

  const buildSVG = () => (svgRef.current ? svgDoc(W, H, svgInner(svgRef.current)) : svgDoc(W, H, ''));
  useImperativeHandle(ref, () => ({ toSVG: buildSVG, toPNG: () => pngFromSvg(buildSVG()) }));

  return (
    <div ref={wrapRef} style={{ width: '100%', minWidth: 0, position: 'relative' }}>
      <div className="flex items-center flex-wrap" style={{ gap: '4px 14px', minHeight: 26, fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
        <span className="mut">m/z {x0.toFixed(4)} – {x1.toFixed(4)}</span>
        {view && (
          <button type="button" className="tbtn" style={{ fontSize: 12 }} onClick={() => setView(null)} title="Reset zoom (double-click)">
            <RotateCcw style={{ width: 13, height: 13 }} />
            Reset
          </button>
        )}
        {ser.length > 0 && (
          <span className="flex items-center flex-wrap" style={{ gap: '4px 12px', marginLeft: 'auto', color: 'var(--color-ink-3)' }}>
            <span className="inline-flex items-center gap-1.5"><span style={{ width: 12, height: 2, background: 'var(--color-pri)' }} />{label}</span>
            {ser.map((s, i) => (
              <span key={i} className="inline-flex items-center gap-1.5"><span style={{ width: 12, height: 2, background: s.color }} />{s.label}</span>
            ))}
          </span>
        )}
      </div>
      <div style={{ position: 'relative' }}>
        <svg
          ref={svgRef}
          xmlns="http://www.w3.org/2000/svg"
          width={W}
          height={H}
          role="img"
          aria-label={ariaLabel ?? 'Mass spectrum'}
          style={{ display: 'block', touchAction: 'none', userSelect: 'none', cursor: 'crosshair' }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerLeave={() => drag.current == null && setHover(null)}
          onDoubleClick={() => setView(null)}
        >
          <defs>
            <clipPath id={clipId}>
              <rect x={L} y={T - 6} width={pw} height={ph + 6} />
            </clipPath>
          </defs>
          {yt.map((v) => (
            <g key={`y${v}`}>
              <line x1={L} x2={L + pw} y1={sy(v)} y2={sy(v)} stroke="var(--color-line-2)" />
              <text x={L - 7} y={sy(v) + 4} fontSize={11} textAnchor="end" fill="var(--color-ink-3)" style={{ fontVariantNumeric: 'tabular-nums' }}>{compact(v)}</text>
            </g>
          ))}
          {xt.map((v) => (
            <g key={`x${v}`}>
              <line x1={sx(v)} x2={sx(v)} y1={T + ph} y2={T + ph + 4} stroke="var(--color-ink-3)" />
              <text x={sx(v)} y={T + ph + 16} fontSize={11} textAnchor="middle" fill="var(--color-ink-3)" style={{ fontVariantNumeric: 'tabular-nums' }}>{v.toFixed(xd)}</text>
            </g>
          ))}
          <line x1={L} x2={L + pw} y1={T + ph} y2={T + ph} stroke="var(--color-ink-3)" />
          <line x1={L} x2={L} y1={T} y2={T + ph} stroke="var(--color-ink-3)" />
          <text x={L + pw / 2} y={H - 4} fontSize={12} textAnchor="middle" fill="var(--color-ink-3)">m/z</text>
          <text x={13} y={T + ph / 2} fontSize={12} textAnchor="middle" fill="var(--color-ink-3)" transform={`rotate(-90 13 ${T + ph / 2})`}>Intensity</text>
          <g clipPath={`url(#${clipId})`}>
            <path d={linePath(main, x0, x1, sx, sy, cols)} fill="none" stroke="var(--color-pri)" strokeWidth={1} strokeLinejoin="round" />
            {ser.map((s, i) => (
              <path key={i} d={linePath(s.p, x0, x1, sx, sy, cols)} fill="none" stroke={s.color} strokeWidth={1.2} strokeOpacity={0.9} strokeLinejoin="round" />
            ))}
            {vPeaks.map((p, i) => (
              <g
                key={i}
                style={{ cursor: onPeakClick ? 'pointer' : 'default' }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => onPeakClick?.(p.mz)}
                onPointerEnter={() => setHPeak(p)}
                onPointerLeave={() => setHPeak(null)}
              >
                <circle cx={sx(p.mz)} cy={sy(p.intensity)} r={8} fill="transparent" data-noexport="" />
                <circle cx={sx(p.mz)} cy={sy(p.intensity) - 1} r={hPeak === p ? 4.5 : 3.2} fill="var(--color-acc)" stroke="var(--color-bg)" strokeWidth={1} />
              </g>
            ))}
          </g>
          {hover && !hPeak && (
            <g data-noexport="" pointerEvents="none">
              <line x1={sx(hover.mz)} x2={sx(hover.mz)} y1={T} y2={T + ph} stroke="var(--color-faint)" strokeDasharray="3 3" />
              <circle cx={sx(hover.mz)} cy={sy(hover.int)} r={3} fill="none" stroke="var(--color-pri)" strokeWidth={1.5} />
            </g>
          )}
          {sel && <rect data-noexport="" x={Math.min(...sel)} y={T} width={Math.abs(sel[1] - sel[0])} height={ph} fill="var(--color-pri)" fillOpacity={0.12} stroke="var(--color-pri)" strokeOpacity={0.5} pointerEvents="none" />}
        </svg>
        {hPeak ? (
          <Tip x={sx(hPeak.mz)} y={sy(hPeak.intensity)} cw={W}>
            m/z {hPeak.mz.toFixed(4)} · {sig4(hPeak.intensity)}
          </Tip>
        ) : (
          hover && (
            <Tip x={hover.x} y={hover.y} cw={W}>
              m/z {hover.mz.toFixed(4)} · {sig4(hover.int)}
            </Tip>
          )
        )}
      </div>
    </div>
  );
});
