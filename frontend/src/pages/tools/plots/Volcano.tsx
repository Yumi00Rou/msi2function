// Volcano plot (SVG): x = log2FC, y = -log10(padj) capped at 50.
import { forwardRef, useImperativeHandle, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { pngFromSvg, svgDoc, svgInner } from './export';
import { decimalsFor, niceStep, niceTicks, sig4 } from './format';
import { Tip } from './Tip';
import type { PlotHandle } from './types';
import { useWidth } from './useWidth';

export type VolcanoRow = { mz: number; log2fc: number; padj: number; direction: 'up' | 'down' | 'ns' };
export type VolcanoProps = {
  rows: VolcanoRow[];
  fcThr: number;
  pThr: number;
  /** Selected feature (m/z). */
  selected?: number | null;
  onSelect?(mz: number): void;
  labels?: { up: string; down: string };
  height?: number;
  ariaLabel?: string;
};

const YCAP = 50;
const COL = { up: 'var(--color-acc)', down: 'var(--color-pri)', ns: 'var(--color-line)' } as const;

export const Volcano = forwardRef<PlotHandle, VolcanoProps>(function Volcano({ rows, fcThr, pThr, selected, onSelect, labels, height = 360, ariaLabel }, ref) {
  const [wrapRef, cw] = useWidth();
  const W = Math.max(280, cw), H = height;
  const L = 52, R = 14, T = 12, B = 40;
  const pw = W - L - R, ph = H - T - B;

  const pts = useMemo(
    () =>
      rows
        .map((r) => ({ ...r, y: Math.min(YCAP, -Math.log10(Math.max(r.padj, 1e-300))) }))
        .filter((p) => Number.isFinite(p.log2fc) && Number.isFinite(p.y)),
    [rows],
  );
  const xMaxRaw = pts.reduce((m, p) => Math.max(m, Math.abs(p.log2fc)), Math.max(Math.abs(fcThr) * 1.3, 1)) * 1.05;
  const xStep = niceStep(2 * xMaxRaw, 6);
  const xMax = Math.ceil(xMaxRaw / xStep) * xStep;
  const pLine = -Math.log10(Math.max(pThr, 1e-300));
  const yMax = pts.reduce((m, p) => Math.max(m, p.y), Math.max(pLine * 1.25, 1)) * 1.05;
  const sx = (v: number) => L + ((v + xMax) / (2 * xMax)) * pw;
  const sy = (v: number) => T + ph - (v / yMax) * ph;

  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
  const nearest = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current!.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    let best = -1, bd = 100; // 10 px radius, squared
    for (let i = 0; i < pts.length; i++) {
      const dx = sx(pts[i].log2fc) - px, dy = sy(pts[i].y) - py;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
    return { i: best, x: px, y: py };
  };
  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    const n = nearest(e);
    setHover(n.i >= 0 ? n : null);
  };

  const order = ['ns', 'down', 'up'] as const;
  const counts = { up: 0, down: 0, ns: 0 };
  pts.forEach((p) => counts[p.direction]++);
  const sel = selected != null ? pts.find((p) => p.mz === selected) : undefined;
  const xt = niceTicks(-xMax, xMax, 6);
  const xd = decimalsFor(xStep);
  const yt = niceTicks(0, yMax, 5);

  const buildSVG = () => svgDoc(W, H, svgRef.current ? svgInner(svgRef.current) : '');
  useImperativeHandle(ref, () => ({ toSVG: buildSVG, toPNG: () => pngFromSvg(buildSVG()) }));

  const hp = hover ? pts[hover.i] : null;
  return (
    <div ref={wrapRef} style={{ width: '100%', minWidth: 0 }}>
      <div style={{ position: 'relative' }}>
        <svg
          ref={svgRef}
          xmlns="http://www.w3.org/2000/svg"
          width={W}
          height={H}
          role="img"
          aria-label={ariaLabel ?? 'Volcano plot'}
          style={{ display: 'block', cursor: hp && onSelect ? 'pointer' : 'default' }}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          onClick={(e) => {
            const n = nearest(e);
            if (n.i >= 0) onSelect?.(pts[n.i].mz);
          }}
        >
          {yt.map((v) => (
            <g key={`y${v}`}>
              <line x1={L - 4} x2={L} y1={sy(v)} y2={sy(v)} stroke="var(--color-ink-3)" />
              <text x={L - 7} y={sy(v) + 4} fontSize={11} textAnchor="end" fill="var(--color-ink-3)" style={{ fontVariantNumeric: 'tabular-nums' }}>{v}</text>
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
          <g stroke="var(--color-faint)" strokeDasharray="4 3">
            <line x1={L} x2={L + pw} y1={sy(pLine)} y2={sy(pLine)} />
            <line x1={sx(-fcThr)} x2={sx(-fcThr)} y1={T} y2={T + ph} />
            <line x1={sx(fcThr)} x2={sx(fcThr)} y1={T} y2={T + ph} />
          </g>
          {order.map((d) => (
            <g key={d} fill={COL[d]} fillOpacity={d === 'ns' ? 1 : 0.85} pointerEvents="none">
              {pts.filter((p) => p.direction === d).map((p, i) => (
                <circle key={i} cx={sx(p.log2fc)} cy={sy(p.y)} r={d === 'ns' ? 2.4 : 3.3} />
              ))}
            </g>
          ))}
          {sel && <circle cx={sx(sel.log2fc)} cy={sy(sel.y)} r={7} fill="none" stroke="var(--color-ink)" strokeWidth={1.6} pointerEvents="none" />}
          {hp && <circle data-noexport="" cx={sx(hp.log2fc)} cy={sy(hp.y)} r={5.5} fill="none" stroke="var(--color-ink-3)" strokeWidth={1} pointerEvents="none" />}
          <text x={L + pw / 2} y={H - 4} fontSize={12} textAnchor="middle" fill="var(--color-ink-3)">log2 fold change</text>
          <text x={13} y={T + ph / 2} fontSize={12} textAnchor="middle" fill="var(--color-ink-3)" transform={`rotate(-90 13 ${T + ph / 2})`}>−log10 adj. p</text>
        </svg>
        {hp && hover && (
          <Tip x={hover.x} y={hover.y} cw={W}>
            <div><b style={{ fontWeight: 600 }}>m/z {hp.mz.toFixed(4)}</b></div>
            <div className="mut">log2FC {sig4(hp.log2fc)} · padj {sig4(hp.padj)}</div>
          </Tip>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-center" style={{ gap: '6px 18px', marginTop: 6, fontSize: 12, color: 'var(--color-ink-3)', fontVariantNumeric: 'tabular-nums' }}>
        <span className="inline-flex items-center gap-1.5"><span style={{ width: 9, height: 9, borderRadius: '50%', background: COL.up }} />{labels?.up ?? 'Up'} · {counts.up}</span>
        <span className="inline-flex items-center gap-1.5"><span style={{ width: 9, height: 9, borderRadius: '50%', background: COL.down }} />{labels?.down ?? 'Down'} · {counts.down}</span>
        <span className="inline-flex items-center gap-1.5"><span style={{ width: 9, height: 9, borderRadius: '50%', background: COL.ns }} />n.s. · {counts.ns}</span>
      </div>
    </div>
  );
});
