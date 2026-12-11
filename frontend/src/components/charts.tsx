// Shared chart kit (2026-12-08). Every step's charts use these pieces so they
// look like one system: same card, type sizes, axis style, one categorical
// palette (--c1..--c8, light and dark) and one intensity colormap (viridis)
// for every spatial map.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FigureExportButton } from '../export/ExportMenu';

// ------------------------------------------------------------------ helpers

export const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : NaN;
};

export const CAT = ['--c1', '--c2', '--c3', '--c4', '--c5', '--c6', '--c7', '--c8'];
export const catVar = (i: number) => `var(${CAT[((i % CAT.length) + CAT.length) % CAT.length]})`;

/** Re-renders when the light/dark theme changes (canvas colours are read from CSS). */
export function useThemeKey() {
  const [k, setK] = useState(() => document.documentElement.dataset.theme ?? 'light');
  useEffect(() => {
    const o = new MutationObserver(() => setK(document.documentElement.dataset.theme ?? 'light'));
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => o.disconnect();
  }, []);
  return k;
}

const cssColor = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
const hexRgb = (h: string): [number, number, number] => {
  const m = h.replace('#', '');
  const f = m.length === 3 ? m.split('').map((c) => c + c).join('') : m;
  return [parseInt(f.slice(0, 2), 16), parseInt(f.slice(2, 4), 16), parseInt(f.slice(4, 6), 16)];
};

// viridis, 9 anchors, linearly interpolated to 256 entries
const VIRIDIS = ['#440154', '#472d7b', '#3b528b', '#2c728e', '#21918c', '#28ae80', '#5ec962', '#addc30', '#fde725'].map(hexRgb);
export const LUT: [number, number, number][] = Array.from({ length: 256 }, (_, i) => {
  const t = (i / 255) * (VIRIDIS.length - 1);
  const a = Math.floor(t), b = Math.min(VIRIDIS.length - 1, a + 1), f = t - a;
  return [0, 1, 2].map((c) => Math.round(VIRIDIS[a][c] + (VIRIDIS[b][c] - VIRIDIS[a][c]) * f)) as [number, number, number];
});
export const VIRIDIS_CSS = `linear-gradient(90deg, ${VIRIDIS.map((c) => `rgb(${c.join(',')})`).join(', ')})`;

export function decodeU8(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Width of a container in CSS pixels (charts draw at real size so text stays 10.5-11.5 px). */
export function useWidth(fallback = 460): [(el: HTMLDivElement | null) => void, number] {
  const [w, setW] = useState(fallback);
  const obs = useRef<ResizeObserver | null>(null);
  const ref = (el: HTMLDivElement | null) => {
    obs.current?.disconnect();
    if (!el) return;
    const ro = new ResizeObserver(([e]) => { const v = Math.round(e.contentRect.width); if (v > 0) setW((old) => (Math.abs(old - v) > 2 ? v : old)); });
    ro.observe(el);
    obs.current = ro;
  };
  return [ref, w];
}

// ------------------------------------------------------------------ layout

/** Set by the Workflow's step charts: cards get an export menu and a file name. */
export const ChartExportCtx = createContext<{ project: string; step: string; slug: (title: string) => string } | null>(null);

/** One chart: title, optional subtitle/action, body, optional note. Inside ChartExportCtx it has an export menu (PNG / SVG / PDF). */
export function ChartCard({ title, sub, action, note, children, wide }: { title: ReactNode; sub?: ReactNode; action?: ReactNode; note?: ReactNode; children: ReactNode; wide?: boolean }) {
  const ex = useContext(ChartExportCtx);
  const ref = useRef<HTMLElement>(null);
  const titleText = typeof title === 'string' ? title : '';
  const name = ex ? ex.slug(titleText) : undefined;
  return (
    <section ref={ref} className="vc" style={wide ? { gridColumn: '1 / -1' } : undefined} data-export-name={name} data-export-title={titleText || undefined}>
      <div className="vch">
        <div className="min-w-0" style={{ flex: '1 1 auto' }}>
          <div className="vct">{title}</div>
          {sub && <div className="vcs">{sub}</div>}
        </div>
        {action}
        {ex && <FigureExportButton card={() => ref.current} project={ex.project} step={ex.step} name={name ?? 'figure'} />}
      </div>
      <div className="vcb">{children}</div>
      {note && <div className="vcn">{note}</div>}
    </section>
  );
}

export function ChartGrid({ children, min = 320 }: { children: ReactNode; min?: number }) {
  return <div className="vgrid" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${min}px), 1fr))` }}>{children}</div>;
}

export function Legend({ items }: { items: { label: ReactNode; color: string; shape?: 'dot' | 'square' | 'ring' }[] }) {
  return (
    <div className="vleg">
      {items.map((it, i) => (
        <span key={i} className="inline-flex items-center gap-1.5">
          <span style={{ width: 9, height: 9, flex: 'none', borderRadius: it.shape === 'square' ? 2 : '50%', background: it.shape === 'ring' ? 'transparent' : it.color, border: it.shape === 'ring' ? `1.5px solid ${it.color}` : 0 }} />
          {it.label}
        </span>
      ))}
    </div>
  );
}

export function Stat({ k, v, sub }: { k: ReactNode; v: ReactNode; sub?: ReactNode }) {
  return (
    <div className="vstat">
      <span className="mut" style={{ fontSize: 12 }}>{k}</span>
      <b style={{ fontSize: 20, fontVariantNumeric: 'tabular-nums' }}>{v}</b>
      {sub && <span className="mut" style={{ fontSize: 11.5 }}>{sub}</span>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="mut" style={{ padding: '28px 8px', textAlign: 'center', fontSize: 12.5 }}>{children}</div>;
}

// ------------------------------------------------------------------ axes

const nice = (max: number) => {
  if (!(max > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(max)));
  const f = max / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
};
export const ticks = (lo: number, hi: number, n = 5) => {
  const span = hi - lo || 1;
  const step = nice(span / n);
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
};
const fmt = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1e6 || (a < 0.001 && v !== 0)) return v.toExponential(1);
  if (a >= 1000) return Math.round(v).toLocaleString('en-US');
  return String(+v.toFixed(3));
};

export interface Frame {
  W: number; H: number; L: number; R: number; T: number; B: number;
  sx: (v: number) => number; sy: (v: number) => number;
  x: [number, number]; y: [number, number];
}
export function frame(x: [number, number], y: [number, number], o: Partial<Pick<Frame, 'W' | 'H' | 'L' | 'R' | 'T' | 'B'>> = {}): Frame {
  const W = o.W ?? 460, H = o.H ?? 260, L = o.L ?? 46, R = o.R ?? 12, T = o.T ?? 10, B = o.B ?? 36;
  const pw = W - L - R, ph = H - T - B;
  const dx = x[1] - x[0] || 1, dy = y[1] - y[0] || 1;
  return { W, H, L, R, T, B, x, y, sx: (v) => L + ((v - x[0]) / dx) * pw, sy: (v) => T + ph - ((v - y[0]) / dy) * ph };
}

/** SVG with axes, tick labels, light grid and axis titles. Children draw marks inside. */
export function Axes({ f, xLabel, yLabel, xTicks, yTicks, label, children, xFmt = fmt, yFmt = fmt }: { f: Frame; xLabel?: string; yLabel?: string; xTicks?: number[]; yTicks?: number[]; label: string; children: ReactNode; xFmt?: (v: number) => string; yFmt?: (v: number) => string }) {
  const xt = xTicks ?? ticks(f.x[0], f.x[1]);
  const yt = yTicks ?? ticks(f.y[0], f.y[1], 4);
  const x1 = f.L, x2 = f.W - f.R, y1 = f.T, y2 = f.H - f.B;
  return (
    <svg viewBox={`0 0 ${f.W} ${f.H}`} width={f.W} height={f.H} role="img" aria-label={label} className="vsvg">
      {yt.map((v) => <line key={`gy${v}`} x1={x1} x2={x2} y1={f.sy(v)} y2={f.sy(v)} stroke="var(--color-line-2)" />)}
      <line x1={x1} y1={y2} x2={x2} y2={y2} stroke="var(--color-faint)" />
      <line x1={x1} y1={y1} x2={x1} y2={y2} stroke="var(--color-faint)" />
      {xt.map((v) => <text key={`x${v}`} x={f.sx(v)} y={y2 + 14} className="vtk" textAnchor="middle">{xFmt(v)}</text>)}
      {yt.map((v) => <text key={`y${v}`} x={x1 - 6} y={f.sy(v) + 3.5} className="vtk" textAnchor="end">{yFmt(v)}</text>)}
      {xLabel && <text x={(x1 + x2) / 2} y={f.H - 4} className="vax" textAnchor="middle">{xLabel}</text>}
      {yLabel && <text x={11} y={(y1 + y2) / 2} className="vax" textAnchor="middle" transform={`rotate(-90 11 ${(y1 + y2) / 2})`}>{yLabel}</text>}
      {children}
    </svg>
  );
}

// ------------------------------------------------------------------ charts

/** Horizontal bars: label on the left, value on the right. */
export function HBars({ items, max, fmtV = (v) => v.toLocaleString(), color = 'var(--c1)' }: { items: { label: ReactNode; value: number; color?: string; title?: string }[]; max?: number; fmtV?: (v: number) => string; color?: string }) {
  const m = max ?? Math.max(1e-9, ...items.map((i) => i.value));
  return (
    <div className="flex flex-col gap-1.5">
      {items.map((it, i) => (
        <div key={i} className="vhb" title={it.title}>
          <span className="ell">{it.label}</span>
          <span className="vhbt"><i style={{ width: `${Math.max(1.5, (it.value / m) * 100)}%`, background: it.color ?? color }} /></span>
          <span className="vhbv">{fmtV(it.value)}</span>
        </div>
      ))}
    </div>
  );
}

/** One horizontal bar split into parts (composition). */
export function SplitBar({ parts, height = 10 }: { parts: { label: ReactNode; value: number; color: string }[]; height?: number }) {
  const tot = parts.reduce((a, p) => a + p.value, 0) || 1;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex" style={{ height, borderRadius: height / 2, overflow: 'hidden', background: 'var(--color-hl)' }}>
        {parts.map((p, i) => p.value > 0 && <span key={i} style={{ width: `${(p.value / tot) * 100}%`, background: p.color }} title={`${p.value}`} />)}
      </div>
      <Legend items={parts.map((p) => ({ label: <>{p.label} · {p.value}</>, color: p.color, shape: 'square' }))} />
    </div>
  );
}

/** Histogram of values into n bins. */
export function Histogram({ values, bins = 20, xLabel, yLabel, label, color = 'var(--c1)', range, marks }: { values: number[]; bins?: number; xLabel: string; yLabel: string; label: string; color?: string; range?: [number, number]; marks?: { x: number; label: string }[] }) {
  const [ref, width] = useWidth();
  const v = values.filter(Number.isFinite);
  if (!v.length) return <Empty>—</Empty>;
  const lo = range?.[0] ?? Math.min(...v), hi0 = range?.[1] ?? Math.max(...v);
  const hi = hi0 > lo ? hi0 : lo + 1;
  const w = (hi - lo) / bins;
  const counts = new Array(bins).fill(0);
  v.forEach((x) => { counts[Math.min(bins - 1, Math.max(0, Math.floor((x - lo) / w)))]++; });
  const f = frame([lo, hi], [0, nice(Math.max(...counts))], { W: width, H: Math.min(260, Math.max(200, width * 0.55)) });
  return (
    <div ref={ref}><Axes f={f} xLabel={xLabel} yLabel={yLabel} label={label}>
      {counts.map((c, i) => c > 0 && (
        <rect key={i} x={f.sx(lo + i * w) + 0.5} width={Math.max(1, f.sx(lo + (i + 1) * w) - f.sx(lo + i * w) - 1)} y={f.sy(c)} height={f.sy(0) - f.sy(c)} fill={color} rx={1}>
          <title>{`${(lo + i * w).toPrecision(3)} – ${(lo + (i + 1) * w).toPrecision(3)}: ${c}`}</title>
        </rect>
      ))}
      {marks?.map((m) => (
        <g key={m.label}>
          <line x1={f.sx(m.x)} x2={f.sx(m.x)} y1={f.T} y2={f.H - f.B} stroke="var(--color-faint)" strokeDasharray="4 3" />
          <text x={f.sx(m.x) + 4} y={f.T + 10} className="vtk">{m.label}</text>
        </g>
      ))}
    </Axes></div>
  );
}

/** Scatter with categorical colours, optional highlight of one group. */
export function Scatter({ pts, xLabel, yLabel, label, highlight, onPick }: { pts: { x: number; y: number; g: number; id: string; title?: string }[]; xLabel: string; yLabel: string; label: string; highlight?: number | null; onPick?: (g: number) => void }) {
  const [ref, width] = useWidth();
  const p = pts.filter((q) => Number.isFinite(q.x) && Number.isFinite(q.y));
  if (!p.length) return <Empty>—</Empty>;
  const pad = (a: number, b: number) => { const d = (b - a) * 0.08 || 1; return [a - d, b + d] as [number, number]; };
  const f = frame(pad(Math.min(...p.map((q) => q.x)), Math.max(...p.map((q) => q.x))), pad(Math.min(...p.map((q) => q.y)), Math.max(...p.map((q) => q.y))), { W: width, H: Math.min(340, Math.max(240, width * 0.7)) });
  const order = [...p].sort((a, b) => Number(a.g === highlight) - Number(b.g === highlight));
  return (
    <div ref={ref}><Axes f={f} xLabel={xLabel} yLabel={yLabel} label={label}>
      <line x1={f.sx(0)} x2={f.sx(0)} y1={f.T} y2={f.H - f.B} stroke="var(--color-line)" />
      <line x1={f.L} x2={f.W - f.R} y1={f.sy(0)} y2={f.sy(0)} stroke="var(--color-line)" />
      {order.map((q) => {
        const dim = highlight != null && q.g !== highlight;
        return (
          <circle key={q.id} cx={f.sx(q.x)} cy={f.sy(q.y)} r={dim ? 3 : 4.2} fill={catVar(q.g)} fillOpacity={dim ? 0.18 : 0.9} stroke="var(--color-bg)" strokeWidth={dim ? 0 : 1}
            style={{ cursor: onPick ? 'pointer' : undefined }} onClick={onPick ? () => onPick(q.g) : undefined}>
            <title>{q.title ?? q.id}</title>
          </circle>
        );
      })}
    </Axes></div>
  );
}

/** Line(s) over x with point markers; one x may be marked as selected. */
export function Lines({ x, series, xLabel, yLabel, label, mark }: { x: number[]; series: { name: string; y: number[]; color: string; dash?: boolean }[]; xLabel: string; yLabel: string; label: string; mark?: number }) {
  const [ref, width] = useWidth();
  const ys = series.flatMap((s) => s.y).filter(Number.isFinite);
  if (!x.length || !ys.length) return <Empty>—</Empty>;
  const lo = Math.min(0, ...ys), hi = Math.max(...ys);
  const f = frame([Math.min(...x) - 0.5, Math.max(...x) + 0.5], [lo, hi + (hi - lo) * 0.1 || 1], { W: width, H: Math.min(260, Math.max(200, width * 0.55)) });
  return (
    <div ref={ref} className="flex flex-col gap-2">
      <Axes f={f} xLabel={xLabel} yLabel={yLabel} label={label} xTicks={x}>
        {mark != null && <rect x={f.sx(mark - 0.5)} width={f.sx(mark + 0.5) - f.sx(mark - 0.5)} y={f.T} height={f.H - f.B - f.T} fill="var(--color-hl)" opacity={0.7} />}
        {series.map((s) => (
          <g key={s.name}>
            <polyline points={x.map((xi, i) => `${f.sx(xi)},${f.sy(s.y[i])}`).join(' ')} fill="none" stroke={s.color} strokeWidth={1.8} strokeDasharray={s.dash ? '5 4' : undefined} />
            {x.map((xi, i) => Number.isFinite(s.y[i]) && <circle key={i} cx={f.sx(xi)} cy={f.sy(s.y[i])} r={xi === mark ? 4.5 : 3} fill={s.dash ? 'var(--color-bg)' : s.color} stroke={s.color} strokeWidth={1.5}><title>{`${s.name} · ${xi}: ${s.y[i].toFixed(4)}`}</title></circle>)}
          </g>
        ))}
      </Axes>
      <Legend items={series.map((s) => ({ label: s.name, color: s.color, shape: s.dash ? 'ring' : 'dot' }))} />
    </div>
  );
}

/** Stick spectrum: vertical lines at m/z; optional highlighted stick. */
export function Sticks({ mz, y, xLabel, yLabel, label, color = 'var(--c1)', mark, ids, xRange }: { mz: number[]; y: number[]; xLabel: string; yLabel: string; label: string; color?: string; mark?: { mz: number; label: string }; ids?: string[]; xRange?: [number, number] }) {
  const [ref, width] = useWidth();
  const ok = mz.map((m, i) => Number.isFinite(m) && Number.isFinite(y[i]));
  const mzs = mz.filter((_, i) => ok[i]);
  if (!mzs.length) return <Empty>—</Empty>;
  const ymax = nice(Math.max(...y.filter((_, i) => ok[i])));
  const lo = xRange?.[0] ?? Math.min(...mzs, mark?.mz ?? Infinity), hi = xRange?.[1] ?? Math.max(...mzs, mark?.mz ?? -Infinity);
  const pad = (hi - lo) * 0.04 || 10;
  const f = frame([lo - pad, hi + pad], [0, ymax], { W: width, H: 240, L: 52 });
  return (
    <div ref={ref}><Axes f={f} xLabel={xLabel} yLabel={yLabel} label={label}>
      {mz.map((m, i) => ok[i] && (
        <line key={i} x1={f.sx(m)} x2={f.sx(m)} y1={f.sy(0)} y2={f.sy(y[i])} stroke={color} strokeWidth={1.6}>
          <title>{`${ids?.[i] ? ids[i] + ' · ' : ''}m/z ${m.toFixed(4)} · ${y[i].toPrecision(3)}`}</title>
        </line>
      ))}
      {mark && (
        <g>
          <line x1={f.sx(mark.mz)} x2={f.sx(mark.mz)} y1={f.T} y2={f.sy(0)} stroke="var(--c2)" strokeWidth={1.6} strokeDasharray="4 3" />
          <text x={f.sx(mark.mz) - 4} y={f.T + 10} className="vtk" textAnchor="end">{mark.label}</text>
        </g>
      )}
    </Axes></div>
  );
}

// ------------------------------------------------------------------ spatial

export interface Grid { width: number; height: number }

/**
 * A spatial map drawn on a canvas. mode "intensity": 0 = no pixel (transparent),
 * 1..255 through viridis. mode "categorical": 0 = none, k = colours[k-1].
 */
export function SpatialMap({ grid, data, mode = 'intensity', colors, label, maxWidth = 420, onHover }: { grid: Grid; data: Uint8Array; mode?: 'intensity' | 'categorical'; colors?: string[]; label: string; maxWidth?: number; onHover?: (v: number | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const theme = useThemeKey();
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const img = ctx.createImageData(grid.width, grid.height);
    const pal = mode === 'categorical' ? (colors ?? []).map((k) => hexRgb(k.startsWith('--') ? cssColor(k) : k)) : null;
    for (let i = 0; i < grid.width * grid.height; i++) {
      const v = data[i] ?? 0;
      if (!v) continue;
      const rgb = pal ? pal[v - 1] ?? hexRgb(cssColor('--color-dis')) : LUT[v];
      img.data[i * 4] = rgb[0]; img.data[i * 4 + 1] = rgb[1]; img.data[i * 4 + 2] = rgb[2]; img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [grid.width, grid.height, data, mode, colors, theme]);
  return (
    <canvas ref={ref} width={grid.width} height={grid.height} role="img" aria-label={label} className="pixelated vmap"
      style={{ maxWidth, aspectRatio: `${grid.width} / ${grid.height}` }}
      onMouseMove={onHover ? (e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const x = Math.floor(((e.clientX - r.left) / r.width) * grid.width), y = Math.floor(((e.clientY - r.top) / r.height) * grid.height);
        onHover(data[y * grid.width + x] || null);
      } : undefined}
      onMouseLeave={onHover ? () => onHover(null) : undefined}
    />
  );
}

export function Colorbar({ lo, hi }: { lo: string; hi: string }) {
  return (
    <div className="flex items-center gap-2" style={{ fontSize: 11.5, color: 'var(--color-mute)' }}>
      <span>{lo}</span>
      <span style={{ width: 120, height: 8, borderRadius: 4, background: VIRIDIS_CSS }} />
      <span>{hi}</span>
    </div>
  );
}

/** Small multiples of intensity maps; clicking one calls onPick. */
export function MapGrid({ grid, items, size = 132, pick, onPick }: { grid: Grid; items: { key: string; data: Uint8Array; title: ReactNode; sub?: ReactNode; accent?: string }[]; size?: number; pick?: string; onPick?: (k: string) => void }) {
  return (
    <div className="vmg" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}px, 1fr))` }}>
      {items.map((it) => (
        <button key={it.key} className={`vmgi ${pick === it.key ? 'on' : ''}`} onClick={onPick ? () => onPick(it.key) : undefined} style={{ cursor: onPick ? 'pointer' : 'default' }}>
          <SpatialMap grid={grid} data={it.data} label={String(it.key)} maxWidth={size * 2} />
          <span className="flex items-center gap-1.5" style={{ fontSize: 12, minWidth: 0 }}>
            {it.accent && <span style={{ width: 8, height: 8, borderRadius: '50%', background: it.accent, flex: 'none' }} />}
            <span className="ell">{it.title}</span>
          </span>
          {it.sub && <span className="mut ell" style={{ fontSize: 11 }}>{it.sub}</span>}
        </button>
      ))}
    </div>
  );
}

/** Memoised decode of a base64 image. */
export function useU8(b64?: string | null) {
  return useMemo(() => (b64 ? decodeU8(b64) : null), [b64]);
}
