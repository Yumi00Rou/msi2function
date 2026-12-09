// Heatmap of z-scored values (canvas cells + SVG labels), diverging blue-white-red clipped to ±2.5.
import { forwardRef, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { catColor, hexToRgb } from './colormaps';
import { pngFromSvg, rasterURL, svgDoc, svgImage, svgInner } from './export';
import { clamp, dpr, sig4, tw } from './format';
import { Tip } from './Tip';
import type { PlotHandle } from './types';
import { useWidth } from './useWidth';

export type HeatmapGroup = { label: string; start: number; end: number /* exclusive */ };
export type HeatmapProps = {
  rowLabels: string[];
  /** rows x columns, already z-scored. */
  matrix: number[][];
  columnGroups: HeatmapGroup[];
  ariaLabel?: string;
  maxHeight?: number;
};

const ZMAX = 2.5;
const DIV = ['#2166ac', '#4393c3', '#92c5de', '#d1e5f0', '#f7f7f7', '#fddbc7', '#f4a582', '#d6604d', '#b2182b'].map(hexToRgb);

export function divergingRGB(z: number): [number, number, number] {
  const t = ((clamp(z, -ZMAX, ZMAX) + ZMAX) / (2 * ZMAX)) * (DIV.length - 1);
  const a = Math.min(DIV.length - 2, Math.floor(t)), f = t - a;
  return [0, 1, 2].map((c) => Math.round(DIV[a][c] + (DIV[a + 1][c] - DIV[a][c]) * f)) as [number, number, number];
}

export const Heatmap = forwardRef<PlotHandle, HeatmapProps>(function Heatmap({ rowLabels, matrix, columnGroups, ariaLabel, maxHeight = 520 }, ref) {
  const [wrapRef, cw] = useWidth();
  const nrow = matrix.length;
  const ncol = matrix.reduce((m, r) => Math.max(m, r.length), 0);
  const cellH = clamp(maxHeight / Math.max(1, nrow), 2, 18);
  const showRows = cellH >= 9;
  const fsRow = Math.min(11, cellH - 1);
  const labelW = showRows ? Math.min(180, Math.max(30, ...rowLabels.map((l) => tw(l, fsRow))) + 8) : 8;
  const legendW = 64;
  const top = 30;
  const gridW = Math.max(40, Math.max(260, cw) - labelW - legendW - 8);
  const gridH = Math.round(cellH * nrow);
  const cellW = gridW / Math.max(1, ncol);
  const W = labelW + gridW + legendW + 8, H = top + gridH + 6;
  const maxChars = Math.floor((labelW - 8) / (fsRow * 0.58));

  const grid = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, ncol);
    c.height = Math.max(1, nrow);
    const ctx = c.getContext('2d');
    if (!ctx || !ncol || !nrow) return c;
    const img = ctx.createImageData(ncol, nrow);
    for (let r = 0; r < nrow; r++)
      for (let k = 0; k < ncol; k++) {
        const z = matrix[r][k];
        if (z == null || !Number.isFinite(z)) continue;
        const [R, G, B] = divergingRGB(z);
        const o = (r * ncol + k) * 4;
        img.data[o] = R; img.data[o + 1] = G; img.data[o + 2] = B; img.data[o + 3] = 255;
      }
    ctx.putImageData(img, 0, 0);
    return c;
  }, [matrix, nrow, ncol]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const r = dpr();
    c.width = Math.round(gridW * r);
    c.height = Math.round(gridH * r);
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(grid, 0, 0, c.width, c.height);
  }, [grid, gridW, gridH]);

  const [hover, setHover] = useState<{ r: number; c: number; x: number; y: number } | null>(null);
  const onMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - b.left, py = e.clientY - b.top;
    const c = Math.floor(px / cellW), r = Math.floor(py / cellH);
    if (r < 0 || r >= nrow || c < 0 || c >= ncol) return setHover(null);
    setHover({ r, c, x: px + labelW, y: py + top });
  };

  const svgRef = useRef<SVGSVGElement>(null);
  const gid = 'hm' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const buildSVG = () => {
    const k = Math.max(1, Math.min(Math.ceil((2 * gridW) / Math.max(1, ncol)), Math.floor(4096 / Math.max(1, ncol, nrow))));
    return svgDoc(W, H, svgImage(rasterURL(grid, k), labelW, top, gridW, gridH) + (svgRef.current ? svgInner(svgRef.current) : ''));
  };
  useImperativeHandle(ref, () => ({ toSVG: buildSVG, toPNG: () => pngFromSvg(buildSVG()) }));

  const lx = labelW + gridW + 14;
  const lh = Math.min(gridH, 160);
  const grp = hover ? columnGroups.find((g) => hover.c >= g.start && hover.c < g.end) : undefined;
  return (
    <div ref={wrapRef} style={{ width: '100%', minWidth: 0 }}>
      <div style={{ position: 'relative', width: W, height: H }}>
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={ariaLabel ?? `Heatmap, ${nrow} rows by ${ncol} columns`}
          style={{ position: 'absolute', left: labelW, top, width: gridW, height: gridH, imageRendering: 'pixelated', background: 'var(--color-side)' }}
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        />
        <svg ref={svgRef} xmlns="http://www.w3.org/2000/svg" width={W} height={H} style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'visible' }}>
          {columnGroups.map((g, i) => {
            const x = labelW + g.start * cellW, w = (g.end - g.start) * cellW;
            const fits = tw(g.label, 11) < w - 2;
            return (
              <g key={i}>
                <rect x={x} y={top - 12} width={Math.max(0, w - 1)} height={8} fill={catColor(i)} />
                {fits && <text x={x + w / 2} y={top - 17} fontSize={11} textAnchor="middle" fill="var(--color-ink)">{g.label}</text>}
              </g>
            );
          })}
          {showRows &&
            rowLabels.slice(0, nrow).map((l, r) => (
              <text key={r} x={labelW - 6} y={top + (r + 0.5) * cellH + fsRow * 0.35} fontSize={fsRow} textAnchor="end" fill="var(--color-ink-3)">
                {l.length > maxChars ? l.slice(0, Math.max(1, maxChars - 1)) + '…' : l}
              </text>
            ))}
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              {DIV.map((_c, i) => <stop key={i} offset={i / (DIV.length - 1)} stopColor={`rgb(${DIV[DIV.length - 1 - i].join(',')})`} />)}
            </linearGradient>
          </defs>
          <text x={lx} y={top - 6} fontSize={11} fill="var(--color-mute)">z-score</text>
          <rect x={lx} y={top} width={10} height={lh} fill={`url(#${gid})`} />
          {[ZMAX, 0, -ZMAX].map((v, i) => (
            <text key={v} x={lx + 15} y={top + (lh * i) / 2 + 4} fontSize={11} fill="var(--color-ink-3)" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {v > 0 ? `+${v}` : v === 0 ? '0' : `${v}`}
            </text>
          ))}
        </svg>
        {hover && (
          <Tip x={hover.x} y={hover.y} cw={W}>
            <div><b style={{ fontWeight: 600 }}>{rowLabels[hover.r] ?? `row ${hover.r + 1}`}</b></div>
            <div className="mut">{grp ? `${grp.label} · ` : ''}column {hover.c + 1}</div>
            <div>z {sig4(matrix[hover.r]?.[hover.c])}</div>
          </Tip>
        )}
      </div>
    </div>
  );
});
