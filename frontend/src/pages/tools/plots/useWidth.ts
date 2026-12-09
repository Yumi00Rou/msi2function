import { useCallback, useRef, useState } from 'react';

/** Callback ref + current content width (CSS px) of the element, tracked with a ResizeObserver. */
export function useWidth(fallback = 600): [(el: HTMLElement | null) => void, number] {
  const [w, setW] = useState(fallback);
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    ro.current?.disconnect();
    ro.current = null;
    if (!el) return;
    const set = (v: number) => {
      const r = Math.floor(v);
      if (r > 0) setW((o) => (o === r ? o : r));
    };
    set(el.getBoundingClientRect().width);
    const o = new ResizeObserver((es) => {
      for (const e of es) set(e.contentRect.width);
    });
    o.observe(el);
    ro.current = o;
  }, []);
  return [ref, w];
}
