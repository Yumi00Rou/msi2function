// UMAP scatter (canvas) with categorical colours and a clickable legend.
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { catColor } from './colormaps';
import { esc, pngFromSvg, svgDoc, svgImage } from './export';
import { dpr, sig4, tw } from './format';
import { Tip } from './Tip';
import type { PlotHandle } from './types';
import { useWidth } from './useWidth';

export type ScatterPoint = { x: number; y: number; c: number };
export type ScatterProps = {
  points: ScatterPoint[];
  names: string[];
  highlight?: number | null;
  onClassClick?(c: number): void;
  xLabel?: string;
  yLabel?: string;
  ariaLabel?: string;
};

const LEG = 170;
const AX = 22; // room for the rotated y label

export const Scatter = forwardRef<PlotHandle, ScatterProps>(function Scatter({ points, names, highlight = null, onClassClick, xLabel = 'UMAP 1', yLabel = 'UMAP 2', ariaLabel }, ref) {
  const [wrapRef, cw] = useWidth();
  const pw = Math.max(160, cw - LEG - AX - 12);
  const ph = Math.min(pw, 460);
  const pad = 8;
  const n = points.length;
  const r = n > 20000 ? 1.2 : n > 5000 ? 1.8 : 2.6;

  const b = useMemo(() => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of points) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
    if (!Number.isFinite(x0)) return { x0: 0, x1: 1, y0: 0, y1: 1 };
    const dx = x1 - x0 || 1, dy = y1 - y0 || 1;
    return { x0: x0 - dx * 0.03, x1: x1 + dx * 0.03, y0: y0 - dy * 0.03, y1: y1 + dy * 0.03 };
  }, [points]);
  const sx = (v: number) => pad + ((v - b.x0) / (b.x1 - b.x0)) * (pw - 2 * pad);
  const sy = (v: number) => ph - pad - ((v - b.y0) / (b.y1 - b.y0)) * (ph - 2 * pad);

  const counts = useMemo(() => {
    const m = new Map<number, number>();
    for (const p of points) m.set(p.c, (m.get(p.c) ?? 0) + 1);
    return m;
  }, [points]);

  const draw = (ctx: CanvasRenderingContext2D, k: number) => {
    ctx.save();
    ctx.scale(k, k);
    const pass = (dim: boolean) => {
      ctx.globalAlpha = dim ? 0.12 : 0.85;
      let last = '';
      for (const p of points) {
        const isDim = highlight != null && p.c !== highlight;
        if (isDim !== dim) continue;
        const col = catColor(p.c);
        if (col !== last) { ctx.fillStyle = col; last = col; }
        ctx.beginPath();
        ctx.arc(sx(p.x), sy(p.y), highlight != null && !dim ? r + 0.6 : r, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    if (highlight != null) pass(true);
    pass(false);
    ctx.restore();
  };

  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const k = dpr();
    c.width = pw * k;
    c.height = ph * k;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    draw(ctx, k);
  });

  const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
  const onMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const rc = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rc.left, py = e.clientY - rc.top;
    let best = -1, bd = 64;
    for (let i = 0; i < n; i++) {
      const p = points[i];
      if (highlight != null && p.c !== highlight) continue;
      const dx = sx(p.x) - px, dy = sy(p.y) - py, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
    setHover(best >= 0 ? { i: best, x: px + AX, y: py } : null);
  };

  const buildSVG = () => {
    const ox = 36, oy = 16;
    const parts: string[] = [];
    if (n > 5000) {
      const c = document.createElement('canvas');
      c.width = pw * 2;
      c.height = ph * 2;
      const ctx = c.getContext('2d');
      if (ctx) draw(ctx, 2);
      parts.push(svgImage(c.toDataURL('image/png'), ox, oy, pw, ph));
    } else {
      const circ = (dim: boolean) =>
        points
          .filter((p) => (highlight != null && p.c !== highlight) === dim)
          .map((p) => `<circle cx="${(ox + sx(p.x)).toFixed(1)}" cy="${(oy + sy(p.y)).toFixed(1)}" r="${r}" fill="${catColor(p.c)}" fill-opacity="${dim ? 0.12 : 0.85}"/>`)
          .join('');
      parts.push(circ(true), circ(false));
    }
    parts.push(`<path d="M${ox} ${oy}V${oy + ph}H${ox + pw}" fill="none" stroke="#4a4c55"/>`);
    parts.push(`<text x="${ox + pw / 2}" y="${oy + ph + 18}" font-size="12" text-anchor="middle" fill="#4a4c55">${esc(xLabel)}</text>`);
    parts.push(`<text x="${ox - 12}" y="${oy + ph / 2}" font-size="12" text-anchor="middle" fill="#4a4c55" transform="rotate(-90 ${ox - 12} ${oy + ph / 2})">${esc(yLabel)}</text>`);
    const lx = ox + pw + 18;
    let lw = 0;
    names.forEach((nm, i) => {
      const y = oy + i * 18;
      const dim = highlight != null && highlight !== i;
      parts.push(`<g opacity="${dim ? 0.35 : 1}"><circle cx="${lx + 5}" cy="${y + 7}" r="5" fill="${catColor(i)}"/><text x="${lx + 16}" y="${y + 11}" font-size="11" fill="#25262b">${esc(nm)}</text></g>`);
      lw = Math.max(lw, 16 + tw(nm, 11));
    });
    return svgDoc(lx + lw + 16, Math.max(oy + ph + 28, oy + names.length * 18 + 16), parts.join(''));
  };
  useImperativeHandle(ref, () => ({ toSVG: buildSVG, toPNG: () => pngFromSvg(buildSVG()) }));

  const hp = hover ? points[hover.i] : null;
  return (
    <div ref={wrapRef} style={{ width: '100%', minWidth: 0 }}>
      <div className="flex items-start" style={{ gap: 12 }}>
        <div style={{ position: 'relative', flex: 'none', width: AX + pw }}>
          <div className="flex">
            <div style={{ width: AX, flex: 'none', position: 'relative' }}>
              <span style={{ position: 'absolute', left: '50%', top: ph / 2, transform: 'translate(-50%, -50%) rotate(-90deg)', whiteSpace: 'nowrap', fontSize: 12, color: 'var(--color-ink-3)' }}>{yLabel}</span>
            </div>
            <canvas
              ref={canvasRef}
              role="img"
              aria-label={ariaLabel ?? `UMAP scatter, ${n} points, ${names.length} classes`}
              style={{ width: pw, height: ph, display: 'block', borderLeft: '1px solid var(--color-ink-3)', borderBottom: '1px solid var(--color-ink-3)' }}
              onPointerMove={onMove}
              onPointerLeave={() => setHover(null)}
            />
          </div>
          <div style={{ marginLeft: AX, textAlign: 'center', fontSize: 12, color: 'var(--color-ink-3)', paddingTop: 4 }}>{xLabel}</div>
          {hp && hover && (
            <Tip x={hover.x} y={hover.y} cw={AX + pw}>
              <div className="flex items-center gap-1.5"><span style={{ width: 8, height: 8, borderRadius: '50%', background: catColor(hp.c) }} /><b style={{ fontWeight: 600 }}>{names[hp.c] ?? `#${hp.c}`}</b></div>
              <div className="mut">{sig4(hp.x)}, {sig4(hp.y)}</div>
            </Tip>
          )}
        </div>
        <div className="flex flex-col" style={{ width: LEG, flex: 'none', gap: 2, maxHeight: ph, overflowY: 'auto', fontVariantNumeric: 'tabular-nums' }}>
          {names.map((nm, i) => {
            const on = highlight === i;
            const dim = highlight != null && !on;
            return (
              <button
                key={i}
                type="button"
                aria-pressed={on}
                onClick={() => onClassClick?.(i)}
                className="flex items-center"
                style={{ gap: 7, width: '100%', padding: '3px 6px', border: 0, borderRadius: 5, background: on ? 'var(--color-hl)' : 'transparent', color: 'var(--color-ink)', fontSize: 12, textAlign: 'left', cursor: onClassClick ? 'pointer' : 'default', opacity: dim ? 0.45 : 1, fontWeight: on ? 600 : 400 }}
              >
                <span style={{ width: 9, height: 9, flex: 'none', borderRadius: '50%', background: catColor(i) }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>{nm}</span>
                <span className="mut" style={{ fontSize: 11 }}>{counts.get(i) ?? 0}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
});
