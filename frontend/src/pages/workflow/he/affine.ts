// Affine MSI → H&E, same maths as Go internal/he (FitAffine, Residuals, RMS).
import type { Affine, HELandmark, Pt } from '../../../api/types';

export const apply = (m: Affine, p: Pt): Pt => [m[0][0] * p[0] + m[0][1] * p[1] + m[0][2], m[1][0] * p[0] + m[1][1] * p[1] + m[1][2]];

export function invert(m: Affine): Affine | null {
  const [[a, b, c], [d, e, f]] = m;
  const det = a * e - b * d;
  if (Math.abs(det) < 1e-12) return null;
  return [[e / det, -b / det, (b * f - c * e) / det], [-d / det, a / det, (c * d - a * f) / det]];
}

export const complete = (ls: HELandmark[]) => ls.filter((l): l is HELandmark & { msi: Pt; he: Pt } => !!l.msi && !!l.he);

/** Least-squares affine of the complete pairs (exact for 3); null with < 3 pairs or (nearly) collinear points. */
export function fitAffine(ls: HELandmark[]): Affine | null {
  const ps = complete(ls);
  if (ps.length < 3) return null;
  const n = ps.length;
  const mx = ps.reduce((s, p) => s + p.msi[0], 0) / n;
  const my = ps.reduce((s, p) => s + p.msi[1], 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  const su = [0, 0, 0], sv = [0, 0, 0];
  for (const p of ps) {
    const x = p.msi[0] - mx, y = p.msi[1] - my;
    sxx += x * x; sxy += x * y; syy += y * y;
    su[0] += x * p.he[0]; su[1] += y * p.he[0]; su[2] += p.he[0];
    sv[0] += x * p.he[1]; sv[1] += y * p.he[1]; sv[2] += p.he[1];
  }
  const det = sxx * syy - sxy * sxy;
  if (Math.abs(det) < 1e-9 * Math.max(1, sxx * syy)) return null;
  const solve = (s: number[]): [number, number, number] => {
    const a = (syy * s[0] - sxy * s[1]) / det;
    const b = (sxx * s[1] - sxy * s[0]) / det;
    return [a, b, s[2] / n - a * mx - b * my];
  };
  return [solve(su), solve(sv)];
}

/** Per-pair error in MSI pixels (H&E point mapped back minus the MSI point); null for incomplete pairs. */
export function residuals(m: Affine, ls: HELandmark[]): (number | null)[] {
  const inv = invert(m);
  return ls.map((l) => {
    if (!inv || !l.msi || !l.he) return null;
    const [x, y] = apply(inv, l.he);
    return Math.hypot(x - l.msi[0], y - l.msi[1]);
  });
}

export function rms(rs: (number | null)[]): number | null {
  const v = rs.filter((r): r is number => r != null);
  return v.length ? Math.sqrt(v.reduce((s, r) => s + r * r, 0) / v.length) : null;
}

/** CSS matrix() that draws an MSI canvas (cell i covers [i, i+1)) onto the H&E shown at `scale` display px per original px. */
export function cssMatrix(m: Affine, scale: number): string {
  const [[a, b, c], [d, e, f]] = m;
  const tx = (c - 0.5 * a - 0.5 * b) * scale;
  const ty = (f - 0.5 * d - 0.5 * e) * scale;
  return `matrix(${a * scale}, ${d * scale}, ${b * scale}, ${e * scale}, ${tx}, ${ty})`;
}
