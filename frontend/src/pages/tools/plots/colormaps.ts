// Matplotlib-like colormaps as 256-entry LUTs, built by linear interpolation of
// 11 evenly spaced samples of the original maps (t = 0, 0.1, ..., 1).
export type Cmap = 'viridis' | 'magma' | 'inferno' | 'gray';

const STOPS: Record<Exclude<Cmap, 'gray'>, string[]> = {
  viridis: ['#440154', '#482475', '#414487', '#355f8d', '#2a788e', '#21918c', '#22a884', '#44bf70', '#7ad151', '#bddf26', '#fde725'],
  magma: ['#000004', '#140e36', '#3b0f70', '#641a80', '#8c2981', '#b73779', '#de4968', '#f7705c', '#fe9f6d', '#fecf92', '#fcfdbf'],
  inferno: ['#000004', '#160b39', '#420a68', '#6a176e', '#932667', '#bc3754', '#dd513a', '#f37819', '#fca50a', '#f6d746', '#fcffa4'],
};

export function hexToRgb(h: string): [number, number, number] {
  const m = h.replace('#', '');
  const f = m.length === 3 ? m.split('').map((c) => c + c).join('') : m;
  return [parseInt(f.slice(0, 2), 16), parseInt(f.slice(2, 4), 16), parseInt(f.slice(4, 6), 16)];
}

const cache = new Map<Cmap, Uint8ClampedArray>();

/** 256 x RGB lookup table (length 768). */
export function cmapLUT(name: Cmap): Uint8ClampedArray {
  const hit = cache.get(name);
  if (hit) return hit;
  const lut = new Uint8ClampedArray(768);
  if (name === 'gray') {
    for (let i = 0; i < 256; i++) lut[i * 3] = lut[i * 3 + 1] = lut[i * 3 + 2] = i;
  } else {
    const st = STOPS[name].map(hexToRgb);
    const n = st.length - 1;
    for (let i = 0; i < 256; i++) {
      const t = (i / 255) * n;
      const a = Math.min(n - 1, Math.floor(t));
      const f = t - a;
      for (let c = 0; c < 3; c++) lut[i * 3 + c] = Math.round(st[a][c] + (st[a + 1][c] - st[a][c]) * f);
    }
  }
  cache.set(name, lut);
  return lut;
}

const clamp01 = (t: number) => (t > 0 ? (t < 1 ? t : 1) : 0); // NaN -> 0

export function cmapRGB(name: Cmap, t: number): [number, number, number] {
  const l = cmapLUT(name);
  const i = Math.round(clamp01(t) * 255) * 3;
  return [l[i], l[i + 1], l[i + 2]];
}

export function cmapHex(name: Cmap, t: number): string {
  return '#' + cmapRGB(name, t).map((v) => v.toString(16).padStart(2, '0')).join('');
}

/** CSS linear-gradient for colour bars; angle '90deg' = left to right, '0deg' = bottom to top. */
export function cmapCss(name: Cmap, angle = '90deg', n = 16): string {
  const stops = Array.from({ length: n + 1 }, (_, i) => cmapHex(name, i / n));
  return `linear-gradient(${angle}, ${stops.join(', ')})`;
}

/** 12 categorical colours; the first 8 are the Okabe-Ito colour-blind-safe set (black replaced by grey). */
export const CATEGORICAL: string[] = [
  '#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9', '#D55E00', '#F0E442', '#999999',
  '#882255', '#44AA99', '#AA4499', '#117733',
];

export const catColor = (i: number) => CATEGORICAL[((i % CATEGORICAL.length) + CATEGORICAL.length) % CATEGORICAL.length];
