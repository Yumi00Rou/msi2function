// Raster ion image (colormap / RGB overlay / categorical) with colour bar or
// legend, scale bar, hover tooltip, ROI drawing and PNG/SVG export.
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { catColor, cmapCss, cmapHex, cmapLUT, hexToRgb, type Cmap } from './colormaps';
import { esc, pngFromSvg, rasterURL, svgDoc, svgImage, svgInner } from './export';
import { clamp, dpr, sig4, tw } from './format';
import { Tip } from './Tip';
import type { PlotHandle } from './types';
import { useWidth } from './useWidth';

export type Pt = [number, number];
export type RoiShape = { kind: 'rect' | 'polygon' | 'free'; points: Pt[] /* grid coords, floats */ };
export type Roi = { id: string; name: string; color: string; shape: RoiShape };
export type DrawProps = {
  mode: 'none' | 'rect' | 'polygon' | 'free';
  rois: Roi[];
  selectedId?: string | null;
  onCreate?(shape: RoiShape): void;
  onSelect?(id: string): void;
};
export type IonLayer = { values: (number | null)[]; label: string; lo: number; hi: number };
export type IonClasses = { values: (number | null)[]; names: string[]; highlight?: number | null };
export type IonHoverInfo = { x: number; y: number; index: number; values: (number | null)[] };

export type IonImageProps = {
  width: number; // grid size
  height: number;
  /** 1 layer = colormap mode; 2-3 layers = RGB overlay (R, G, B in order). */
  layers: IonLayer[];
  cmap: Cmap;
  /** µm per pixel, for the scale bar. */
  pixelSize?: number;
  /** Categorical mode (used instead of layers when given). */
  classes?: IonClasses;
  onClassClick?(i: number): void;
  onHover?(info: IonHoverInfo | null): void;
  onPixelClick?(index: number): void;
  /** Extra SVG children drawn over the image in grid coordinates (viewBox 0 0 width height). */
  overlay?: ReactNode;
  drawing?: DrawProps;
  /** Title used in exports (default: layer labels). */
  title?: string;
  ariaLabel?: string;
  maxHeight?: number;
};

// ------------------------------------------------------------------ geometry

export function pointInPolygon(x: number, y: number, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Rect given by 2 opposite corners is expanded to 4 corners; other shapes pass through. */
const asPolygon = (s: RoiShape): Pt[] => {
  if (s.kind === 'rect' && s.points.length === 2) {
    const [[a, b], [c, d]] = s.points;
    return [[a, b], [c, b], [c, d], [a, d]];
  }
  return s.points;
};

/** Grid indices (y*width + x) whose pixel centre lies inside the shape. */
export function pixelsInShape(shape: RoiShape, width: number, height: number): number[] {
  const p = asPolygon(shape);
  if (p.length < 3) return [];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of p) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const out: number[] = [];
  const ya = Math.max(0, Math.ceil(y0 - 0.5)), yb = Math.min(height - 1, Math.floor(y1 - 0.5));
  const xa = Math.max(0, Math.ceil(x0 - 0.5)), xb = Math.min(width - 1, Math.floor(x1 - 0.5));
  for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) if (pointInPolygon(x + 0.5, y + 0.5, p)) out.push(y * width + x);
  return out;
}

function scaleBar(width: number, pixelSize?: number): { len: number; label: string } {
  if (!pixelSize || !(pixelSize > 0)) return { len: Math.min(10, width), label: '10 px' };
  const target = width * pixelSize * 0.2;
  let best = 1;
  for (let k = -1; k <= 6; k++) for (const m of [1, 2, 5]) {
    const c = m * Math.pow(10, k);
    if (Math.abs(Math.log(c / target)) < Math.abs(Math.log(best / target))) best = c;
  }
  best = Number(best.toPrecision(3));
  return { len: best / pixelSize, label: best >= 1000 ? `${best / 1000} mm` : `${best} µm` };
}

const ptsAttr = (p: Pt[]) => p.map(([x, y]) => `${x},${y}`).join(' ');

// ------------------------------------------------------------------ component

export const IonImage = forwardRef<PlotHandle, IonImageProps>(function IonImage(props, ref) {
  const { width, height, layers, cmap, pixelSize, classes, onClassClick, onHover, onPixelClick, overlay, drawing, maxHeight = 560 } = props;
  const mode: 'cmap' | 'rgb' | 'cat' = classes ? 'cat' : layers.length > 1 ? 'rgb' : 'cmap';
  const dmode = drawing?.mode ?? 'none';

  const [wrapRef, cw] = useWidth();
  const side = mode === 'cmap' ? 92 : 168;
  const avail = Math.max(60, cw - side - 16);
  const s = Math.max(0.05, Math.min(avail / Math.max(1, width), maxHeight / Math.max(1, height)));
  const dispW = Math.max(1, Math.round(width * s));
  const dispH = Math.max(1, Math.round(height * s));

  // grid-resolution RGBA image
  const grid = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, width);
    c.height = Math.max(1, height);
    const ctx = c.getContext('2d');
    if (!ctx || width < 1 || height < 1) return c;
    const img = ctx.createImageData(width, height);
    const d = img.data;
    const n = width * height;
    if (classes) {
      const hl = classes.highlight ?? null;
      const rgb = new Map<number, [number, number, number]>();
      for (let i = 0; i < n; i++) {
        const v = classes.values[i];
        if (v == null || !Number.isFinite(v)) continue;
        let col = rgb.get(v);
        if (!col) rgb.set(v, (col = hexToRgb(catColor(v))));
        d[i * 4] = col[0]; d[i * 4 + 1] = col[1]; d[i * 4 + 2] = col[2];
        d[i * 4 + 3] = hl == null || hl === v ? 255 : 64;
      }
    } else if (layers.length === 1) {
      const L = layers[0];
      const lut = cmapLUT(cmap);
      const span = L.hi - L.lo || 1;
      for (let i = 0; i < n; i++) {
        const v = L.values[i];
        if (v == null || !Number.isFinite(v)) continue;
        const k = Math.round(clamp((v - L.lo) / span, 0, 1) * 255) * 3;
        d[i * 4] = lut[k]; d[i * 4 + 1] = lut[k + 1]; d[i * 4 + 2] = lut[k + 2]; d[i * 4 + 3] = 255;
      }
    } else {
      const ls = layers.slice(0, 3);
      for (let i = 0; i < n; i++) {
        let any = false;
        for (let c2 = 0; c2 < ls.length; c2++) {
          const v = ls[c2].values[i];
          if (v == null || !Number.isFinite(v)) continue;
          any = true;
          d[i * 4 + c2] = Math.round(clamp((v - ls[c2].lo) / (ls[c2].hi - ls[c2].lo || 1), 0, 1) * 255);
        }
        if (any) d[i * 4 + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }, [width, height, layers, classes, cmap]);

  // display canvas (nearest neighbour)
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const r = dpr();
    c.width = dispW * r;
    c.height = dispH * r;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(grid, 0, 0, c.width, c.height);
  }, [grid, dispW, dispH]);

  // ---------------------------------------------------------------- pointer / drawing
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<{ gx: number; gy: number; px: number; py: number } | null>(null);
  const [draft, setDraft] = useState<RoiShape | null>(null);
  const [rubber, setRubber] = useState<Pt | null>(null);
  const pressed = useRef(false);
  const lastIdx = useRef(-1);

  useEffect(() => {
    setDraft(null);
    setRubber(null);
  }, [dmode]);
  useEffect(() => {
    if (!draft) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDraft(null);
        setRubber(null);
        pressed.current = false;
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [draft]);

  const toGrid = (e: { clientX: number; clientY: number }): Pt => {
    const r = svgRef.current!.getBoundingClientRect();
    return [clamp(((e.clientX - r.left) / r.width) * width, 0, width), clamp(((e.clientY - r.top) / r.height) * height, 0, height)];
  };
  const valuesAt = (i: number): (number | null)[] => (classes ? [classes.values[i] ?? null] : layers.map((l) => l.values[i] ?? null));
  const near = (a: Pt, b: Pt, px: number) => Math.hypot((a[0] - b[0]) * s, (a[1] - b[1]) * s) < px;
  const dedupe = (p: Pt[]) => p.filter((q, i) => i === 0 || !near(q, p[i - 1], 2));
  const emit = (shape: RoiShape) => {
    const pts = dedupe(shape.points);
    if (pts.length >= 3) drawing?.onCreate?.({ kind: shape.kind, points: pts });
    setDraft(null);
    setRubber(null);
  };

  const onPointerDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const p = toGrid(e);
    if (dmode === 'rect' || dmode === 'free') {
      e.currentTarget.setPointerCapture(e.pointerId);
      pressed.current = true;
      setDraft({ kind: dmode, points: dmode === 'rect' ? [p, p] : [p] });
    }
  };
  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
    const p = toGrid(e);
    const r = svgRef.current!.getBoundingClientRect();
    const x = Math.min(width - 1, Math.floor(p[0])), y = Math.min(height - 1, Math.floor(p[1]));
    setHover({ gx: x, gy: y, px: e.clientX - r.left, py: e.clientY - r.top });
    const idx = y * width + x;
    if (idx !== lastIdx.current) {
      lastIdx.current = idx;
      const v = valuesAt(idx);
      onHover?.(v.some((q) => q != null) ? { x, y, index: idx, values: v } : null);
    }
    if (pressed.current && draft?.kind === 'rect') setDraft({ kind: 'rect', points: [draft.points[0], p] });
    else if (pressed.current && draft?.kind === 'free') {
      if (!near(p, draft.points[draft.points.length - 1], 2)) setDraft({ kind: 'free', points: [...draft.points, p] });
    } else if (dmode === 'polygon' && draft) setRubber(p);
  };
  const onPointerUp = () => {
    if (!pressed.current || !draft) return;
    pressed.current = false;
    if (draft.kind === 'rect') {
      const [[a, b], [c, d]] = draft.points;
      if (Math.abs(c - a) * s < 3 || Math.abs(d - b) * s < 3) setDraft(null);
      else emit({ kind: 'rect', points: [[a, b], [c, b], [c, d], [a, d]] });
    } else emit(draft);
  };
  const onClick = (e: RMouseEvent<SVGSVGElement>) => {
    const p = toGrid(e);
    if (dmode === 'polygon') {
      if (draft && draft.points.length >= 3 && near(p, draft.points[0], 8)) emit(draft);
      else if (!draft) setDraft({ kind: 'polygon', points: [p] });
      else if (!near(p, draft.points[draft.points.length - 1], 2)) setDraft({ kind: 'polygon', points: [...draft.points, p] });
      return;
    }
    if (dmode !== 'none') return;
    const x = Math.min(width - 1, Math.floor(p[0])), y = Math.min(height - 1, Math.floor(p[1]));
    const rois = drawing?.rois ?? [];
    for (let i = rois.length - 1; i >= 0; i--) {
      if (pointInPolygon(p[0], p[1], asPolygon(rois[i].shape))) {
        drawing?.onSelect?.(rois[i].id);
        break;
      }
    }
    onPixelClick?.(y * width + x);
  };
  const onDoubleClick = () => {
    if (dmode === 'polygon' && draft) emit(draft);
  };
  const onLeave = () => {
    setHover(null);
    lastIdx.current = -1;
    onHover?.(null);
  };

  // ---------------------------------------------------------------- legends
  const sb = scaleBar(width, pixelSize);
  const sbPx = sb.len * s;
  const title = props.title ?? (classes ? 'Classes' : layers.map((l) => l.label).join(' / '));
  const barH = clamp(dispH, 100, 280);
  const ticks = mode === 'cmap' && layers[0] ? [0, 1, 2, 3].map((i) => layers[0].lo + ((layers[0].hi - layers[0].lo) * i) / 3) : [];
  const RGBC = ['#e8202a', '#1fa83a', '#2a5ff0'];

  let tipBody: ReactNode = null;
  if (hover) {
    const idx = hover.gy * width + hover.gx;
    const v = valuesAt(idx);
    if (v.some((q) => q != null)) {
      tipBody = (
        <>
          <div className="mut">x {hover.gx + 1}, y {hover.gy + 1}</div>
          {classes ? (
            <div>{v[0] != null ? classes.names[v[0]] ?? `#${v[0]}` : '–'}</div>
          ) : (
            layers.map((l, i) => (
              <div key={i} className="flex items-center gap-1.5">
                {mode === 'rgb' && <span style={{ width: 8, height: 8, borderRadius: 2, background: RGBC[i] }} />}
                <span className="mut">{l.label}</span> <b style={{ fontWeight: 600 }}>{sig4(v[i])}</b>
              </div>
            ))
          )}
        </>
      );
    }
  }

  // ---------------------------------------------------------------- export
  const buildSVG = (): string => {
    const pad = 16, titleH = 26, gap = 18;
    const ix = pad, iy = pad + titleH;
    const sx = ix + dispW + gap;
    const k = Math.max(1, Math.min(Math.ceil(s * 2), Math.floor(4096 / Math.max(1, width, height))));
    const parts: string[] = [];
    parts.push(`<text x="${pad}" y="${pad + 14}" font-size="14" font-weight="600" fill="#25262b">${esc(title)}</text>`);
    parts.push(svgImage(rasterURL(grid, k), ix, iy, dispW, dispH));
    if (svgRef.current) parts.push(`<svg x="${ix}" y="${iy}" width="${dispW}" height="${dispH}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" overflow="hidden">${svgInner(svgRef.current)}</svg>`);
    // scale bar
    const by = iy + dispH - 12;
    parts.push(`<rect x="${ix + 10}" y="${by}" width="${sbPx}" height="4" fill="#fff" stroke="#000" stroke-width="0.6"/>`);
    parts.push(`<text x="${ix + 10}" y="${by - 5}" font-size="11" fill="#fff" stroke="#000" stroke-width="2.4" paint-order="stroke" stroke-linejoin="round">${esc(sb.label)}</text>`);
    let sideW = 0, sideH = 0;
    if (mode === 'cmap' && layers[0]) {
      const L = layers[0];
      parts.push(`<text x="${sx}" y="${iy + 10}" font-size="11" fill="#626571">${esc(L.label)}</text>`);
      const stops = Array.from({ length: 17 }, (_, i) => `<stop offset="${i / 16}" stop-color="${cmapHex(cmap, 1 - i / 16)}"/>`).join('');
      parts.push(`<defs><linearGradient id="ion-cb" x1="0" y1="0" x2="0" y2="1">${stops}</linearGradient></defs>`);
      const top = iy + 20;
      parts.push(`<rect x="${sx}" y="${top}" width="12" height="${barH}" fill="url(#ion-cb)"/>`);
      ticks.forEach((t, i) => {
        const y = top + barH - (barH * i) / 3;
        parts.push(`<line x1="${sx + 12}" x2="${sx + 16}" y1="${y}" y2="${y}" stroke="#4a4c55"/><text x="${sx + 19}" y="${y + 4}" font-size="11" fill="#25262b">${esc(sig4(t))}</text>`);
      });
      sideW = Math.max(tw(L.label, 11), 19 + Math.max(...ticks.map((t) => tw(sig4(t), 11))));
      sideH = 20 + barH;
    } else {
      const items = mode === 'cat' ? classes!.names.map((n, i) => ({ label: n, color: catColor(i), dim: classes!.highlight != null && classes!.highlight !== i })) : layers.slice(0, 3).map((l, i) => ({ label: `${'RGB'[i]}  ${l.label}`, color: RGBC[i], dim: false }));
      items.forEach((it, i) => {
        const y = iy + i * 18;
        parts.push(`<g opacity="${it.dim ? 0.35 : 1}"><rect x="${sx}" y="${y + 2}" width="10" height="10" rx="2" fill="${it.color}"/><text x="${sx + 16}" y="${y + 11}" font-size="11" fill="#25262b">${esc(it.label)}</text></g>`);
        sideW = Math.max(sideW, 16 + tw(it.label, 11));
      });
      sideH = items.length * 18;
    }
    const W = sx + sideW + pad, H = iy + Math.max(dispH, sideH) + pad;
    return svgDoc(W, H, parts.join(''));
  };

  useImperativeHandle(ref, () => ({ toSVG: buildSVG, toPNG: () => pngFromSvg(buildSVG()) }));

  // ---------------------------------------------------------------- render
  const rois = drawing?.rois ?? [];
  const fs = 11 / s; // label font size in grid units
  return (
    <div ref={wrapRef} style={{ width: '100%', minWidth: 0 }}>
      <div className="flex items-start" style={{ gap: 16 }}>
        <div style={{ position: 'relative', width: dispW, height: dispH, flex: 'none', background: 'var(--color-side)' }}>
          <canvas ref={canvasRef} role="img" aria-label={props.ariaLabel ?? title} style={{ position: 'absolute', inset: 0, width: dispW, height: dispH, imageRendering: 'pixelated' }} />
          <svg
            ref={svgRef}
            viewBox={`0 0 ${Math.max(1, width)} ${Math.max(1, height)}`}
            preserveAspectRatio="none"
            width={dispW}
            height={dispH}
            style={{ position: 'absolute', inset: 0, cursor: dmode === 'none' ? (onPixelClick ? 'pointer' : 'crosshair') : 'crosshair', touchAction: 'none', overflow: 'hidden' }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={onLeave}
            onClick={onClick}
            onDoubleClick={onDoubleClick}
          >
            {rois.map((r) => {
              const sel = drawing?.selectedId === r.id;
              const p = asPolygon(r.shape);
              return (
                <g key={r.id}>
                  <polygon points={ptsAttr(p)} fill={r.color} fillOpacity={0.15} stroke={r.color} strokeWidth={sel ? 2.6 : 1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
                  {p[0] && (
                    <text x={p[0][0]} y={p[0][1] - 3 / s} fontSize={fs} fill="#fff" stroke="#000" strokeWidth={2.4 / s} paintOrder="stroke" fontWeight={sel ? 700 : 500}>
                      {r.name}
                    </text>
                  )}
                </g>
              );
            })}
            {overlay}
            {draft && (
              <g data-noexport="">
                {draft.kind === 'polygon' ? (
                  <polyline points={ptsAttr(rubber ? [...draft.points, rubber] : draft.points)} fill="none" stroke="var(--color-acc)" strokeWidth={1.6} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
                ) : (
                  <polygon
                    points={ptsAttr(draft.kind === 'rect' ? asPolygon(draft) : draft.points)}
                    fill="var(--color-acc)"
                    fillOpacity={0.12}
                    stroke="var(--color-acc)"
                    strokeWidth={1.6}
                    strokeDasharray="4 3"
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {draft.kind === 'polygon' && draft.points[0] && <circle cx={draft.points[0][0]} cy={draft.points[0][1]} r={4 / s} fill="var(--color-acc)" />}
              </g>
            )}
          </svg>
          <div aria-hidden style={{ position: 'absolute', left: 10, bottom: 8, pointerEvents: 'none', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
            <span style={{ fontSize: 11, color: '#fff', textShadow: '0 0 3px #000, 0 0 2px #000', fontVariantNumeric: 'tabular-nums' }}>{sb.label}</span>
            <span style={{ width: sbPx, height: 4, background: '#fff', boxShadow: '0 0 0 1px rgba(0,0,0,0.6)' }} />
          </div>
          {tipBody && hover && !draft && (
            <Tip x={hover.px} y={hover.py} cw={dispW}>
              {tipBody}
            </Tip>
          )}
        </div>

        <div style={{ width: side, minWidth: 0, flex: 'none', fontSize: 11.5, fontVariantNumeric: 'tabular-nums' }}>
          {mode === 'cmap' && layers[0] && (
            <>
              <div className="mut" title={layers[0].label} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: 6 }}>
                {layers[0].label}
              </div>
              <div className="flex" style={{ gap: 6, height: barH }}>
                <div style={{ width: 12, flex: 'none', background: cmapCss(cmap, '0deg'), borderRadius: 2 }} />
                <div style={{ position: 'relative', flex: 1 }}>
                  {ticks.map((t, i) => (
                    <span key={i} style={{ position: 'absolute', left: 0, top: `${(1 - i / 3) * 100}%`, transform: 'translateY(-50%)', color: 'var(--color-ink-3)', whiteSpace: 'nowrap' }}>
                      {sig4(t)}
                    </span>
                  ))}
                </div>
              </div>
            </>
          )}
          {mode === 'rgb' && (
            <div className="flex flex-col" style={{ gap: 6 }}>
              {layers.slice(0, 3).map((l, i) => (
                <div key={i} className="flex items-center" style={{ gap: 7, minWidth: 0 }} title={`${l.label}: ${sig4(l.lo)} – ${sig4(l.hi)}`}>
                  <span style={{ width: 16, height: 16, flex: 'none', borderRadius: 3, background: RGBC[i], color: '#fff', fontSize: 10, fontWeight: 700, display: 'grid', placeItems: 'center' }}>{'RGB'[i]}</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--color-ink)' }}>{l.label}</span>
                </div>
              ))}
            </div>
          )}
          {mode === 'cat' && classes && (
            <div className="flex flex-col" style={{ gap: 2, maxHeight: Math.max(dispH, 120), overflowY: 'auto' }}>
              {classes.names.map((n, i) => {
                const on = classes.highlight === i;
                const dim = classes.highlight != null && !on;
                return (
                  <button
                    key={i}
                    type="button"
                    aria-pressed={on}
                    onClick={() => onClassClick?.(i)}
                    className="flex items-center"
                    style={{ gap: 7, width: '100%', padding: '3px 6px', border: 0, borderRadius: 5, background: on ? 'var(--color-hl)' : 'transparent', color: 'var(--color-ink)', fontSize: 12, textAlign: 'left', cursor: onClassClick ? 'pointer' : 'default', opacity: dim ? 0.45 : 1, fontWeight: on ? 600 : 400 }}
                  >
                    <span style={{ width: 10, height: 10, flex: 'none', borderRadius: 2, background: catColor(i) }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
