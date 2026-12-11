import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';
import type { Pt } from '../../../api/types';

export interface PaneEvent {
  /** Content coordinates. */
  p: Pt;
  /** Current zoom (screen px per content unit): hit tolerances are px / k. */
  k: number;
  e: React.PointerEvent | React.MouseEvent;
}

/**
 * A zoomable, pannable view of a w × h content (an image plus an SVG overlay in content units).
 * Wheel = zoom at the cursor; drag with the middle button, with Space held, or with `pan` on = pan.
 * Other drags go to onDown / onMove / onUp in content coordinates.
 */
export function ZoomPane({ w, h, height, label, pan, cursor, children, overlay, onDown, onMove, onUp, onDouble, onContext, zoomText }: {
  w: number;
  h: number;
  height: number;
  label: string;
  pan?: boolean;
  cursor?: string;
  children?: ReactNode;
  overlay?: (k: number) => ReactNode;
  onDown?: (ev: PaneEvent) => void;
  onMove?: (ev: PaneEvent) => void;
  onUp?: (ev: PaneEvent) => void;
  onDouble?: (ev: PaneEvent) => void;
  onContext?: (ev: PaneEvent) => void;
  zoomText: { in: string; out: string; fit: string };
}) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ k: 1, tx: 0, ty: 0 });
  const [space, setSpace] = useState(false);
  const drag = useRef<{ mode: 'pan' | 'tool'; x: number; y: number; tx: number; ty: number } | null>(null);

  const fit = useCallback(() => {
    const el = box.current;
    if (!el || !w || !h) return;
    const cw = el.clientWidth, ch = el.clientHeight;
    const k = Math.min(cw / w, ch / h) * 0.96;
    setView({ k, tx: (cw - w * k) / 2, ty: (ch - h * k) / 2 });
  }, [w, h]);
  useEffect(() => {
    fit();
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let last = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (Math.abs(el.clientWidth - last) > 2) {
        last = el.clientWidth;
        fit();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);

  // Wheel must be non-passive to stop the page from scrolling.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      setView((v) => {
        const k = Math.min(400, Math.max(0.02, v.k * Math.exp(-e.deltaY * 0.0015)));
        return { k, tx: mx - ((mx - v.tx) * k) / v.k, ty: my - ((my - v.ty) * k) / v.k };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const toContent = (e: { clientX: number; clientY: number }): Pt => {
    const r = box.current!.getBoundingClientRect();
    return [(e.clientX - r.left - view.tx) / view.k, (e.clientY - r.top - view.ty) / view.k];
  };
  const zoomBy = (f: number) => {
    const el = box.current;
    if (!el) return;
    const mx = el.clientWidth / 2, my = el.clientHeight / 2;
    setView((v) => {
      const k = Math.min(400, Math.max(0.02, v.k * f));
      return { k, tx: mx - ((mx - v.tx) * k) / v.k, ty: my - ((my - v.ty) * k) / v.k };
    });
  };

  return (
    <div
      ref={box}
      className="he-pane"
      role="application"
      aria-label={label}
      tabIndex={0}
      style={{ height, cursor: drag.current?.mode === 'pan' ? 'grabbing' : pan || space ? 'grab' : cursor ?? 'crosshair' }}
      onKeyDown={(e) => { if (e.key === ' ') { setSpace(true); e.preventDefault(); } }}
      onKeyUp={(e) => { if (e.key === ' ') setSpace(false); }}
      onBlur={() => setSpace(false)}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('.he-zoom')) return;
        box.current?.focus({ preventScroll: true });
        const panning = e.button === 1 || (e.button === 0 && (pan || space));
        if (e.button !== 0 && !panning) return;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
        drag.current = { mode: panning ? 'pan' : 'tool', x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty };
        if (!panning) onDown?.({ p: toContent(e), k: view.k, e });
        else e.preventDefault();
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d?.mode === 'pan') {
          setView((v) => ({ ...v, tx: d.tx + e.clientX - d.x, ty: d.ty + e.clientY - d.y }));
          return;
        }
        onMove?.({ p: toContent(e), k: view.k, e });
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        if (d?.mode === 'tool') onUp?.({ p: toContent(e), k: view.k, e });
      }}
      onPointerCancel={() => { drag.current = null; }}
      onDoubleClick={(e) => onDouble?.({ p: toContent(e), k: view.k, e })}
      onContextMenu={(e) => {
        if (!onContext) return;
        e.preventDefault();
        onContext({ p: toContent(e), k: view.k, e });
      }}
    >
      <div className="he-content" style={{ width: w, height: h, transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.k})` }}>
        {children}
        {overlay && (
          <svg className="he-svg" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
            {overlay(view.k)}
          </svg>
        )}
      </div>
      <div className="he-zoom" role="group" aria-label={label}>
        <button type="button" className="ibtn sm" title={zoomText.in} aria-label={zoomText.in} onClick={() => zoomBy(1.5)}><Plus /></button>
        <button type="button" className="ibtn sm" title={zoomText.out} aria-label={zoomText.out} onClick={() => zoomBy(1 / 1.5)}><Minus /></button>
        <button type="button" className="ibtn sm" title={zoomText.fit} aria-label={zoomText.fit} onClick={fit}><Maximize /></button>
      </div>
    </div>
  );
}

/** Draws an MSI image (values 0–1, -1 = no pixel) on a canvas, one canvas pixel per grid cell. */
export function MsiCanvas({ img, colormap, className, style }: { img: { width: number; height: number; values: number[] }; colormap: (v: number) => [number, number, number]; className?: string; style?: React.CSSProperties }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const d = ctx.createImageData(img.width, img.height);
    img.values.forEach((v, i) => {
      if (v < 0) return; // transparent
      const [r, g, b] = colormap(v);
      d.data[i * 4] = r;
      d.data[i * 4 + 1] = g;
      d.data[i * 4 + 2] = b;
      d.data[i * 4 + 3] = 255;
    });
    ctx.putImageData(d, 0, 0);
  }, [img, colormap]);
  return <canvas ref={ref} width={img.width} height={img.height} className={className} style={{ imageRendering: 'pixelated', ...style }} />;
}
