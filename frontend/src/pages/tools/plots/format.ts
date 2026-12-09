/** Value with 4 significant digits (exponent form for very small/large magnitudes). */
export function sig4(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '–';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e-3 && a < 1e6) return String(Number(v.toPrecision(4)));
  return v.toExponential(3).replace('e+', 'e');
}

/** Compact axis label: 950, 1.2k, 3.4M, 5G. */
export function compact(v: number): string {
  const a = Math.abs(v);
  const f = (x: number, s: string) => `${Number(x.toFixed(1))}${s}`;
  if (a >= 1e12) return f(v / 1e12, 'T');
  if (a >= 1e9) return f(v / 1e9, 'G');
  if (a >= 1e6) return f(v / 1e6, 'M');
  if (a >= 1e3) return f(v / 1e3, 'k');
  return String(Number(v.toPrecision(3)));
}

export function niceStep(span: number, count: number): number {
  if (!(span > 0)) return 1;
  const raw = span / Math.max(1, count);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}

export function niceTicks(lo: number, hi: number, count = 5): number[] {
  const step = niceStep(hi - lo, count);
  const out: number[] = [];
  for (let t = Math.ceil(lo / step - 1e-9) * step; t <= hi + step * 1e-9 && out.length < 200; t += step) out.push(Number(t.toFixed(12)));
  return out;
}

export const decimalsFor = (step: number) => Math.max(0, -Math.floor(Math.log10(step) + 1e-9));

/** Rough text width estimate for laying out exported SVG text. */
export const tw = (s: string, fs: number) => s.length * fs * 0.58;

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Device pixel ratio, at least 1. */
export const dpr = () => Math.max(1, Math.round(window.devicePixelRatio || 1));
